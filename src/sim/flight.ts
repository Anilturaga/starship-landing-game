import { and, assign, not, or, setup, stateIn } from 'xstate';
import { BREAKUP_Q, BREAKUP_Q_BROADSIDE, ENGINE_OUT_PROP, SPUN, THROTTLE_OFF } from './constants';
import type { Reference } from './control';
import type { Abort } from './guidance';
import type { CatchLimits } from './modes';
import type { Hit } from './world';

/**
 * A flight, as one XState statechart: the physics measures, the machine decides. Simulation sends it what the
 * physics measured and reads back what it decided.
 *
 *   airborne ──▶ caught | ground | ocean ▸ | crash ▸   (any contact or breakup ends the flight)
 *   ├ phase:   belly ▸ (glide ─▶ light) ─▶ flip ⇄ descend ▸ (approach ─▶ closing ⇄ holding: the arms)
 *   ├ engines: ignition (off, spinning, lit) beside the propellant feed (nominal, engine out, starved)
 *   └ target:  where the flight computer is taking the Ship: the tower, or an abort to the ocean or clear ground
 *
 * The phase is both which attitude the fly-by-wire flies the stick against and what the flight computer cues.
 * Three events, each at its own point of a physics step: ATTITUDE mid-step (the fly-by-wire needs the answer
 * there), STEP after it, GUIDE ten times a second from the flight computer (Cadet and Pilot).
 */

/** What the computer sees on one of its ticks, beyond what the machine already knows. */
export interface GuideTick {
  /** Low enough to light the engines for the flip. */
  low: boolean;
  /** The catch is no longer possible, and where to go instead (null: still possible). */
  lost: Abort | null;
}

/** What the physics measured in a step, for the decisions taken after it. */
export interface Measured {
  hits: ReadonlySet<Hit>;
  prop: number; // kg
  /** Dynamic pressure on the whole vehicle, and on its side (the crossflow the belly-flop is built for), Pa. */
  q: number;
  qSide: number;
  speed: number; // m/s
  /** Pins' distance from the catch axis (m), descent rate and sideways speed (m/s), tilt from vertical (deg). */
  offset: number;
  descent: number;
  sideways: number;
  tilt: number;
  inOcean: boolean;
  /** The arms' view of the Ship: its pins are over the arms, this far (m) above their top. */
  overArms: boolean;
  aboveArms: number;
}

export type FlightEvent =
  /** Mid-step: the Ship's tilt from vertical (deg), throttle (0..1) and how far its engines have spun up (0..1). */
  | { type: 'ATTITUDE'; tilt: number; thr: number; spool: number }
  | { type: 'STEP'; m: Measured }
  | { type: 'GUIDE'; tick: GuideTick };

export type Phase = 'glide' | 'light' | 'flip' | 'descend';
/** The attitude the fly-by-wire flies the stick against in each phase. */
export const REFERENCE: Record<Phase, Reference> = { glide: 'belly', light: 'belly', flip: 'flip', descend: 'upright' };

export const within = (m: Measured, l: CatchLimits) => m.offset < l.off && m.descent < l.vs && m.sideways < l.hs && m.tilt < l.tilt;
type Args = { context: { limits: CatchLimits }; event: FlightEvent };
/** A guard on what the physics measured this step. */
const measured = (f: (m: Measured, l: CatchLimits) => boolean) => ({ context, event }: Args) => event.type === 'STEP' && f(event.m, context.limits);
/**
 * A guard on a step with no contact. Every contact ends the flight, in airborne's transitions, and XState only
 * looks at those when no state inside it takes the step.
 */
const sensed = (f: (m: Measured) => boolean) => measured((m) => m.hits.size === 0 && f(m));
const hit = (h: Hit) => measured((m) => m.hits.has(h));
const touchedDown = (f: (m: Measured) => boolean) => measured((m) => m.hits.has('surface') && f(m));
const att = (f: (tilt: number, thr: number, spool: number) => boolean) => ({ event }: Args) => event.type === 'ATTITUDE' && f(event.tilt, event.thr, event.spool);
const tick = (f: (t: GuideTick) => boolean) => ({ event }: Args) => event.type === 'GUIDE' && f(event.tick);
const starved = stateIn('#flight.airborne.engines.feed.starved');

export const flightMachine = setup({
  types: {
    context: {} as { limits: CatchLimits; why: string | null },
    events: {} as FlightEvent,
    input: {} as { limits: CatchLimits },
  },
  guards: {
    // phase: the flip starts once the engines have spun up; upright below 20°, tipped back into the flip above 60°
    // (each ending's guard is named after the state it leads to)
    low: tick((t) => t.low),
    nearlyUpright: att((tilt) => tilt < 20),
    tippedOver: att((tilt) => tilt > 60),
    // the arms: close once the pins are over them and just above; hold (never close onto the hull) once level
    closeArms: sensed((m) => m.overArms && m.aboveArms > 0.2 && m.aboveArms < 30),
    holdArms: sensed((m) => m.overArms && m.aboveArms <= 0.2),
    leftArms: sensed((m) => !m.overArms || m.aboveArms >= 30),
    // engines: asked for by the throttle, steering once spun up; a starved feed shuts them down whatever the throttle
    throttleUp: and([not(starved), att((_, thr) => thr > THROTTLE_OFF)]),
    shutDown: or([starved, att((_, thr) => thr <= THROTTLE_OFF)]),
    spun: and([not(starved), att((_, thr, spool) => thr > THROTTLE_OFF && spool > SPUN)]),
    spinningDown: att((_, thr, spool) => thr > THROTTLE_OFF && spool <= SPUN),
    // near empty the header tanks feed only two engines; dry stops them all
    fuelLow: sensed((m) => m.prop < ENGINE_OUT_PROP),
    dry: sensed((m) => m.prop <= 0),
    // the flight computer gives up on the catch: once given up, never taken back
    lostToOcean: tick((t) => t.lost?.mode === 'ocean'),
    lostToClear: tick((t) => t.lost?.mode === 'clear'),
    // the end, in order of precedence
    mast: hit('mast'),
    carriage: hit('carriage'),
    qdArm: hit('qd-arm'),
    hullArm: hit('hull-arm'),
    armOpen: measured((m, l) => m.hits.has('arm-open') && within(m, l)), // only when nothing else was wrong
    caught: measured((m, l) => m.hits.has('arms') && within(m, l)),
    armsOverLimit: measured((m) => m.hits.has('arms') || m.hits.has('arm-open')),
    mount: hit('mount'),
    splashdown: touchedDown((m) => m.inOcean && m.descent < 6),
    impact: touchedDown((m) => m.inOcean),
    ground: touchedDown((m) => m.tilt < 10 && m.speed < 4), // set down upright, short of the arms
    surface: hit('surface'),
    overspeed: measured((m) => m.q > BREAKUP_Q),
    broadside: measured((m) => m.qSide > BREAKUP_Q_BROADSIDE),
  },
  actions: {
    latch: assign({ why: ({ event }) => (event.type === 'GUIDE' ? event.tick.lost?.why ?? null : null) }),
  },
}).createMachine({
  id: 'flight',
  initial: 'airborne',
  context: ({ input }) => ({ ...input, why: null }),
  // (each state lists only the transitions out of it: re-entering a state every step costs a quarter of the sim's speed)
  states: {
    airborne: {
      type: 'parallel',
      on: {
        STEP: [
          { guard: 'mast', target: 'crash.tower.mast' },
          { guard: 'carriage', target: 'crash.tower.carriage' },
          { guard: 'qdArm', target: 'crash.tower.qdArm' },
          { guard: 'hullArm', target: 'crash.hullArm' },
          { guard: 'armOpen', target: 'crash.armOpen' },
          { guard: 'caught', target: 'caught' },
          { guard: 'armsOverLimit', target: 'crash.armsOverLimit' },
          { guard: 'mount', target: 'crash.mount' },
          { guard: 'splashdown', target: 'ocean.splashdown' },
          { guard: 'impact', target: 'ocean.impact' },
          { guard: 'ground', target: 'ground' },
          { guard: 'surface', target: 'crash.surface' },
          { guard: 'overspeed', target: 'crash.breakup.overspeed' },
          { guard: 'broadside', target: 'crash.breakup.broadside' },
        ],
      },
      states: {
        phase: {
          initial: 'belly',
          states: {
            // belly-flop: gliding, then the flight computer calls for the engines; they spin up and start the flip
            belly: {
              initial: 'glide',
              on: { ATTITUDE: { guard: 'spun', target: 'flip' } },
              states: { glide: { on: { GUIDE: { guard: 'low', target: 'light' } } }, light: {} },
            },
            // the engines swing the Ship upright
            flip: { on: { ATTITUDE: { guard: 'nearlyUpright', target: 'descend' } } },
            // upright, down onto the arms
            descend: {
              initial: 'approach',
              on: { ATTITUDE: { guard: 'tippedOver', target: 'flip' } },
              states: {
                approach: { on: { STEP: [{ guard: 'closeArms', target: 'closing' }, { guard: 'holdArms', target: 'holding' }] } },
                closing: { on: { STEP: [{ guard: 'holdArms', target: 'holding' }, { guard: 'leftArms', target: 'approach' }] } },
                holding: { on: { STEP: [{ guard: 'closeArms', target: 'closing' }, { guard: 'leftArms', target: 'approach' }] } },
              },
            },
          },
        },
        engines: {
          type: 'parallel',
          states: {
            ignition: {
              initial: 'off',
              states: {
                off: { on: { ATTITUDE: [{ guard: 'spun', target: 'lit' }, { guard: 'throttleUp', target: 'spinning' }] } },
                spinning: { on: { ATTITUDE: [{ guard: 'shutDown', target: 'off' }, { guard: 'spun', target: 'lit' }] } },
                lit: { on: { ATTITUDE: [{ guard: 'shutDown', target: 'off' }, { guard: 'spinningDown', target: 'spinning' }] } },
              },
            },
            feed: {
              initial: 'nominal',
              states: {
                nominal: { on: { STEP: [{ guard: 'dry', target: 'starved' }, { guard: 'fuelLow', target: 'engineOut' }] } },
                engineOut: { on: { STEP: { guard: 'dry', target: 'starved' } } },
                starved: {},
              },
            },
          },
        },
        target: {
          initial: 'tower',
          states: {
            tower: {
              on: {
                GUIDE: [
                  { guard: 'lostToOcean', target: 'ocean', actions: 'latch' },
                  { guard: 'lostToClear', target: 'clear', actions: 'latch' },
                ],
              },
            },
            ocean: {},
            clear: {},
          },
        },
      },
    },
    caught: { type: 'final' },
    ground: { type: 'final' },
    ocean: { initial: 'splashdown', states: { splashdown: { type: 'final' }, impact: { type: 'final' } } },
    crash: {
      initial: 'surface',
      states: {
        tower: { initial: 'mast', states: { mast: { type: 'final' }, carriage: { type: 'final' }, qdArm: { type: 'final' } } },
        hullArm: { type: 'final' }, armOpen: { type: 'final' }, armsOverLimit: { type: 'final' }, mount: { type: 'final' }, surface: { type: 'final' },
        breakup: { initial: 'overspeed', states: { overspeed: { type: 'final' }, broadside: { type: 'final' } } },
      },
    },
  },
});
