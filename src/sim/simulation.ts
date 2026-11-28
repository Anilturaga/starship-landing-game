import { Vector3 } from 'three';
import { createActor } from 'xstate';
import { ARM_Y, CATCH, PIN_HALF, SL_ENGINES, STEP } from './constants';
import { flightMachine, REFERENCE, type Phase } from './flight';
import { createGuide, observe, steer, type Guide } from './guidance';
import type { Mode } from './modes';
import { measure, outcomeOf, pinPos, type Outcome } from './outcome';
import { createShip, physStep, type Env, type ShipState } from './physics';
import { ARM_TOP, SiteWorld } from './world';

type PhaseValue = NonNullable<Simulation['airborne']>['phase'];
/** The flight machine's phase: belly-flop's glide or light, the flip, or descend (without the arms inside it). */
const phaseOf = (v: PhaseValue): Phase => (typeof v === 'string' ? v : 'belly' in v ? v.belly : 'descend');

/** The deepest active state, as a dotted path (e.g. 'crash.tower.mast'). */
function leaf(v: unknown): string {
  if (typeof v === 'string') return v;
  const [k, sub] = Object.entries(v as Record<string, unknown>)[0];
  return `${k}.${leaf(sub)}`;
}

const GUIDE_EVERY = Math.round(0.1 / STEP); // steps between flight-computer updates
export const SPEEDS = [1, 0.5, 0.25] as const;

/**
 * Owns one flight: fixed-step physics, the machines that take every discrete decision (flight.ts),
 * the flight computer's cues and game speed. Rendering and UI read from it; they never change the physics directly.
 */
export class Simulation {
  readonly mode: Mode;
  ship: ShipState;
  /** Rapier world: integrates the Ship and detects contacts. Needs initPhysics() first. */
  readonly world = new SiteWorld();
  guide: Guide = createGuide();
  outcome: Outcome | null = null;
  running = false;

  /** Manual speed choice index into SPEEDS. */
  speedIndex = 0;
  /** The player touched the speed control this flight, so auto slow-mo stays off. */
  speedTouched = false;
  autoSlow = false;
  timeScale = 1;

  /** The statechart that takes every discrete decision of this flight (flight.ts). */
  readonly flight;
  /** Whether this flight has a flight computer (Cadet and Pilot). */
  readonly guided: boolean;
  private env: Env;
  private acc = 0;
  private guideSteps = 0;
  private pin = new Vector3();

  constructor(mode: Mode) {
    this.mode = mode;
    this.ship = createShip(mode.propellant);
    this.flight = createActor(flightMachine, { input: { limits: mode.limits } }).start();
    this.guided = mode.guides || mode.autoThrottle;
    this.env = {
      law: mode.law,
      wind: mode.wind,
      attitude: (tilt) => {
        this.flight.send({ type: 'ATTITUDE', tilt, thr: this.ship.thr, spool: this.ship.spool });
        return REFERENCE[phaseOf(this.airborne!.phase)];
      },
    };
  }

  /** Throttle the player asks for; ignored when the flight computer owns the throttle. */
  setThrottle(v: number) {
    if (!this.mode.autoThrottle) this.ship.thr = Math.min(1, Math.max(0, v));
  }
  setStick(x: number, y: number) {
    this.ship.inp.x = Math.max(-1, Math.min(1, x));
    this.ship.inp.y = Math.max(-1, Math.min(1, y));
  }
  cycleSpeed() {
    this.speedIndex = (this.speedIndex + 1) % SPEEDS.length;
    this.speedTouched = true;
  }

  /** One fixed physics step; the flight machine then decides on what it measured. */
  step() {
    if (this.outcome) return;
    const s = this.ship;
    const p = this.airborne!.phase;
    this.world.moveArms(s, typeof p === 'object' && 'descend' in p && p.descend !== 'approach' ? p.descend : 'open');
    const m = measure(s, physStep(s, STEP, this.env, this.world));
    this.flight.send({ type: 'STEP', m });
    const a = this.airborne;
    if (!a) {
      const cause = leaf(this.flight.getSnapshot().value);
      this.outcome = outcomeOf(cause, m, this.mode.limits, s.t, m.prop <= 0);
      s.thr = 0;
      if (cause === 'caught') s.pos.y += ARM_TOP + PIN_HALF - pinPos(s, this.pin).y; // rest the pins on the arms
      s.vel.set(0, 0, 0);
      s.w.set(0, 0, 0);
      return;
    }
    // guidance still sizes its throttle for three engines: with one out, the most it gets is two thirds
    const { feed } = a.engines;
    s.available = feed === 'nominal' ? SL_ENGINES : SL_ENGINES - 1;
    if (feed === 'starved') s.thr = 0;
    if (++this.guideSteps === GUIDE_EVERY) {
      this.guideSteps = 0;
      this.runGuide();
    }
  }

  /** What the flight machine has decided while the Ship is in the air (null once the flight has ended). */
  get airborne() {
    const v = this.flight.getSnapshot().value;
    return typeof v === 'object' && 'airborne' in v ? v.airborne : null;
  }

  /** Runs the flight computer now: its machine decides the phase and any abort, then it works out the cues. */
  runGuide() {
    if (!this.guided || this.outcome) return; // Expert: no flight computer
    const { tick, view } = observe(this.ship);
    this.flight.send({ type: 'GUIDE', tick });
    const { context } = this.flight.getSnapshot();
    const { phase, target } = this.airborne!;
    const g = this.guide;
    g.phase = phaseOf(phase);
    g.abort = target === 'tower' ? null : { mode: target, why: context.why! };
    steer(view, g);
    if (this.mode.autoThrottle) this.ship.thr = g.throttle ?? 0;
  }

  /** Stop the machine and release the Rapier world (WebAssembly memory). */
  dispose() {
    this.flight.stop();
    this.world.free();
  }

  /** Advance by real elapsed time (seconds), honouring slow motion. */
  update(realDt: number) {
    const dt = Math.min(0.1, realDt);
    this.updateTimeScale(dt);
    if (!this.running || this.outcome) { this.acc = 0; return; }
    this.acc += dt * this.timeScale;
    while (this.acc >= STEP && !this.outcome) {
      this.step();
      this.acc -= STEP;
    }
  }

  private updateTimeScale(dt: number) {
    const s = this.ship;
    const pin = pinPos(s, this.pin);
    const dTower = Math.hypot(pin.x - CATCH.x, pin.z - CATCH.z);
    this.autoSlow = this.mode.autoSlowMo && !this.speedTouched && this.ship.ref === 'upright' && !this.guide.abort
      && pin.y - ARM_Y < 220 && dTower < 90 && !this.outcome;
    const want = this.autoSlow ? 0.5 : SPEEDS[this.speedIndex];
    this.timeScale += (want - this.timeScale) * Math.min(1, dt * 3);
  }
}
