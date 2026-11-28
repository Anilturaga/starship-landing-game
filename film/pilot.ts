import { inGate } from '../src/sim/control';
import { CATCH, RADIUS, STEP, TOWER } from '../src/sim/constants';
import { MODES } from '../src/sim/modes';
import { Simulation } from '../src/sim/simulation';

/** The film's flight: a Pilot-mode player following the cues, with one planned slip during the approach. */
export interface Slip { after: number; dur: number; x: number; y: number }
export interface Frame { t: number; x: number; y: number; thr: number; cx: number; cy: number; cthr: number; value: unknown; danger: number; px: number; pz: number }

/** Clearance between hull and mast at the catch; 'danger' is how much of it the drift has eaten (0 safe, 1 contact). */
const MAST_FACE = TOWER.x + TOWER.width / 2;
const CLEAR = CATCH.x - RADIUS - MAST_FACE;
/** Where the drift is taking it: the mast clearance eaten by where the Ship will be in HORIZON s at its present drift. */
const HORIZON = 5;
export const danger = (sim: Simulation) => Math.min(1, Math.max(0, (CATCH.x - sim.ship.pos.x - sim.ship.vel.x * HORIZON) / CLEAR));

export function createFlight(slip: Slip, delay = 0.3, lag = 0.22) {
  const sim = new Simulation(MODES.pilot);
  sim.running = true;
  sim.runGuide();
  const seen: { t: number; x: number; y: number; thr: number }[] = [];
  let sx = 0, sy = 0, thr = 0, approachAt = -1;
  const a = Math.min(1, STEP / lag);
  const step = () => {
    const g = sim.guide, t = sim.ship.t;
    seen.push({ t, x: g.stick?.x ?? 0, y: g.stick?.y ?? 0, thr: g.throttle ?? thr });
    while (seen.length > 1 && seen[1].t <= t - delay) seen.shift();
    const c = seen[0];
    const ph = sim.airborne?.phase as Record<string, string> | string | undefined;
    if (approachAt < 0 && typeof ph === 'object' && ph.descend === 'approach') approachAt = t;
    const slipping = approachAt >= 0 && t > approachAt + slip.after && t < approachAt + slip.after + slip.dur;
    // during the slip the thumb drifts off toward the slip; after it, back to following the cue
    const tx = slipping ? slip.x : c.x, ty = slipping ? slip.y : c.y;
    const k = slipping ? a * 0.5 : a;
    sx += (tx - sx) * k; sy += (ty - sy) * k; thr += (c.thr - thr) * a;
    const p = inGate(sx, sy);
    sim.setStick(p.x, p.y);
    sim.setThrottle(thr);
    sim.step();
  };
  const frame = (): Frame => ({
    t: sim.ship.t, x: sim.ship.inp.x, y: sim.ship.inp.y, thr: sim.ship.thr,
    cx: sim.guide.stick?.x ?? 0, cy: sim.guide.stick?.y ?? 0, cthr: sim.guide.throttle ?? 0,
    value: sim.flight.getSnapshot().value, danger: danger(sim), px: sim.ship.pos.x, pz: sim.ship.pos.z,
  });
  return { sim, step, frame };
}
