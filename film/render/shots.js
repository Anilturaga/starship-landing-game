// The film, nothing sped up: one camera from the wide opening down to the tower, a match dissolve into the game
// (the Ship held where it was in the frame), and out of the game's own camera into the landing without a cut.
// Each shot is a function of video time v, so the cinematic ones can be rendered at sub-frame times for blur.
const fs = require('fs');
const FPS = 30;
const SLIP = { after: 27, dur: 1.2, x: -1, y: 0 };
const tl = JSON.parse(fs.readFileSync(__dirname + '/tl-b.json', 'utf8'));

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, u) => a + (b - a) * u;
const ease = (u) => { u = clamp01(u); return u * u * (3 - 2 * u); };
const V = {
  add: (a, b) => a.map((x, i) => x + b[i]), sub: (a, b) => a.map((x, i) => x - b[i]), mul: (a, k) => a.map((x) => x * k),
  lerp: (a, b, u) => a.map((x, i) => x + (b[i] - x) * u), len: (a) => Math.hypot(...a), norm: (a) => V.mul(a, 1 / (Math.hypot(...a) || 1)),
};
const TOWER_TOP = [14, 72, 0];
function shipAt(t) {
  const f = Math.min(tl.length - 1.001, Math.max(0, t / 0.1 - 1)), i = Math.floor(f), u = f - i;
  return V.lerp(tl[i].pos, tl[Math.min(tl.length - 1, i + 1)].pos, u);
}
/** The Ship's aft direction (body -y) at flight time t: where its engines point. */
function aftAt(t) {
  const r = tl[Math.min(tl.length - 1, Math.max(0, Math.round(t / 0.1) - 1))].q, [x, y, z, w] = r;
  // rotate (0, -1, 0) by the quaternion
  return [-(2 * (x * y - w * z)), -(1 - 2 * (x * x + z * z)), -(2 * (y * z + w * x))];
}
/** Slow, small, uneven drift, like a camera held by someone. */
const drift = (v, seed, amp) => amp * (Math.sin(0.71 * v * 6.283 + seed) * 0.6 + Math.sin(1.37 * v * 6.283 + seed * 2.1) * 0.3 + Math.sin(2.9 * v * 6.283 + seed * 3.7) * 0.1);
const hand = (v, s, a) => [drift(v, s, a), drift(v, s + 1, a * 0.8), drift(v, s + 2, a)];
const sph = (yaw, elev, dist) => [Math.sin(yaw) * Math.cos(elev) * dist, Math.sin(elev) * dist, Math.cos(yaw) * Math.cos(elev) * dist];

// broadside to the Ship's path, on the side away from the sunset (the Ship lit, the evening sky behind it)
const P0 = shipAt(3), toTower = V.norm([TOWER_TOP[0] - P0[0], 0, TOWER_TOP[2] - P0[2]]);
const side = [-toTower[2], 0, toTower[0]];
const sideYaw = Math.atan2(side[0], side[2]);

const TOWER_BASE = [14, 40, 0];
// the game's chase camera through the game shot, recorded by rig.js (rig.json: per frame, pos/fwd/up/fov)
let RIG = null;
try { RIG = JSON.parse(fs.readFileSync(__dirname + '/rig.json', 'utf8')); } catch { /* not probed yet */ }
const G0 = 19.5, G1 = 26.0, TG0 = 46.5; // the game shot: video G0..G1, flight time from TG0
/** The rig's camera at flight time t (clamped to what was recorded), relative to the Ship. */
function rigAt(t) {
  if (!RIG) return null;
  const k = Math.min(RIG.length - 1, Math.max(0, Math.round((t - TG0) * FPS)));
  const r = RIG[k], P = shipAt(t);
  const rel = V.sub(r.pos, P), d = V.len(rel);
  return { pos: r.pos, rel, lookRel: V.add(rel, V.mul(r.fwd, d)), look: V.add(r.pos, V.mul(r.fwd, d)), fov: r.fov };
}
const along = (p, q, u) => {
  const dp = V.sub(p.pos, p.look), dq = V.sub(q.pos, q.look);
  const dir = V.norm(V.lerp(V.norm(dp), V.norm(dq), u)), dist = Math.exp(lerp(Math.log(V.len(dp)), Math.log(V.len(dq)), u));
  const look = V.lerp(p.look, q.look, u);
  return { pos: V.add(look, V.mul(dir, dist)), look, fov: Math.exp(lerp(Math.log(p.fov), Math.log(q.fov), u)) };
};

/** The opening as before: far off and wide, flying in to meet the Ship as the engines light, round it as it flips. */
function opening(v) {
  const t = 9.5 + v, P = shipAt(t);
  const centre = V.lerp(TOWER_BASE, shipAt(9.5), 0.48);
  const E = V.add(V.add(centre, V.mul(side, 3400)), [0, -420, 0]);
  const uf = ease((t - 16.6) / 4.4);
  const aft = aftAt(t), aftFlat = V.norm([aft[0], 0, aft[2]]);
  const round = sph(sideYaw + 1.7 * uf, lerp(0.16, 0.06, uf), 1);
  const near = V.mul(V.norm(V.lerp(round, aftFlat, 0.3 * (1 - uf))), lerp(165, 125, uf));
  const w = ease((v - 1.6) / 3.6);
  const rel = V.sub(V.add(E, [0, -12 * v, 0]), P);
  const dir = V.norm(V.lerp(V.norm(rel), V.norm(near), w)), dist = Math.exp(lerp(Math.log(V.len(rel)), Math.log(V.len(near)), w));
  const look = V.lerp(centre, V.add(V.add(shipAt(t - 0.12), V.mul(aft, lerp(13, 0, uf))), [0, lerp(0, 4, uf), 0]), ease((v - 1.3) / 3.3));
  return { pos: V.add(P, V.mul(dir, dist)), look, fov: lerp(40, 46, w), k: lerp(0.4, 1, w) };
}

const shots = [
  {
    // 1. One camera, from the wide opening down with the Ship as it descends on its engines toward the tower, easing
    // into the game camera's place beside it, so the game takes over with the Ship where it was on the screen.
    name: 'descent', from: 0, to: G0 + 1.0, blur: (v) => v < 12.5, // blurred while the camera sweeps
    at: (v) => {
      const t = 9.5 + v, P = shipAt(t);
      let c = opening(Math.min(v, 11.6));
      if (v > 11.6) {
        // after the flip: keep the same place relative to the Ship as it falls ...
        const o = opening(11.6), P0 = shipAt(21.1);
        c = { pos: V.add(P, V.sub(o.pos, P0)), look: V.add(P, V.sub(o.look, P0)), fov: o.fov, k: 1 };
        // ... and drift into where the game's camera sits relative to it as the game shot opens
        const tg = TG0 + Math.max(0, v - G0), r = rigAt(tg);
        if (r) {
          const g = { pos: V.add(P, r.rel), look: V.add(P, r.lookRel), fov: r.fov };
          c = { ...along(c, g, ease((v - 12.2) / (G0 - 12.4))), k: lerp(1, 0, ease((v - 15) / 4)) };
        }
      }
      return { t, cam: { kind: 'explicit', pos: V.add(c.pos, hand(v, 1, 1.2 * c.k)), look: V.add(c.look, hand(v, 4, 1.2 * c.k)), fov: c.fov, roll: drift(v, 7, 0.008 * c.k) } };
    },
  },
  {
    // 2. The game: hovering beside the tower the thumb slips, the cue swings, the thumb brings it back.
    name: 'slip', from: G0, to: G1, ui: true,
    at: (v) => ({ t: TG0 + (v - G0), rig: true, ui: true, insp: null, thumbs: { stick: true, thr: true } }),
  },
  {
    // 3. The landing, one shot, starting in the game camera's place as the controls fade: it rises and swings out to
    // the wide view of the tower as the Ship slides in over the mount and the arms swing in; closes in as it sinks
    // between them, slows to a third as the pins come down, then pulls back to dusk.
    name: 'landing', from: G1 - 0.8, to: G1 - 0.8 + 28.4, pre: 3, blur: (v) => v >= G1 - 0.8 + 22.2, // blurred from the slowed catch on
    at: (v) => {
      const T0 = TG0 + (G1 - 0.8 - G0), vs = G1 - 0.8 + (74.9 - T0);
      const t = v < vs ? T0 + (v - G1 + 0.8) : v < vs + 2 ? 74.9 + 0.3 * (v - vs) : 75.5 + (v - vs - 2);
      const W = { pos: [175, 130, 135], look: [22, 76, 0], fov: 38 }, S = { pos: [118, 100, 66], look: [16, 74, 0], fov: 40 };
      const A = { pos: [46, 79, 21], look: [14, 70, 0], fov: 38 }, B = { pos: [14 + 0.933 * 650, 6, 0.339 * 650], look: [14, 63, 0], fov: 13 };
      const vW = G1 - 0.8 + (61 - T0); // where the old landing began: wide on the tower at flight time 61
      let c, k;
      if (v < vW) {
        const r = rigAt(Math.min(t, TG0 + (G1 - G0))), P = shipAt(t);
        const g = v < G1 ? { pos: r.pos, look: r.look, fov: r.fov } : { pos: V.add(P, r.rel), look: V.add(P, r.lookRel), fov: r.fov };
        c = along(g, W, ease((v - G1) / (vW - G1)));
        k = lerp(0, 0.8, ease((v - G1) / 3));
      } else {
        const ov = v - vW + 15.1; // the old landing's video time
        c = ov < 24 ? along(W, S, ease((ov - 15.1) / 8.9)) : ov < 31.1 ? along(S, A, ease((ov - 24) / 6.3)) : along(A, B, ease((ov - 31.1) / 3.6));
        k = ov < 31.1 ? 0.8 : lerp(1, 0.25, ease((ov - 31.1) / 3.6));
      }
      return { t, cam: { kind: 'explicit', pos: V.add(c.pos, hand(v, 20, 0.5 * k)), look: V.add(c.look, hand(v, 23, 0.35 * k)), fov: c.fov, roll: drift(v, 26, 0.01 * k) } };
    },
  },
];
const TOTAL = shots[2].to;
module.exports = { shots, SLIP, FPS, TOTAL, G0, G1, TG0 };
