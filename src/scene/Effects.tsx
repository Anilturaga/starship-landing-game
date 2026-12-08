import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import {
  AdditiveBlending, BoxGeometry, Color, BufferAttribute, BufferGeometry, DynamicDrawUsage, InstancedMesh, MeshStandardMaterial, NormalBlending,
  Object3D, PerspectiveCamera, Points, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { RADIUS as R } from '../sim/constants';
import { windAt } from '../sim/physics';
import type { Simulation } from '../sim/simulation';
import { useGame } from '../state/store';
import { smokeTexture } from './textures';

let smoke: ReturnType<typeof smokeTexture> | undefined;

/**
 * What a returning Ship sheds, as seen in catch footage: tiles and ice breaking off and tumbling away from the
 * flip on, each engine coughing a cloud of pale smoke down its plume as it lights and a faint trail where the
 * plumes end after that, and a burst of fire and dark smoke at the engines when it is caught. Purely visual: nothing here touches the
 * simulation. Runs on the flight's clock, so it follows game speed and slow motion.
 */

const puffVS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float size; attribute float alpha; attribute vec3 color; attribute float seed;
uniform float scale;
varying float vA; varying vec3 vC; varying float vS;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  // fade out as the camera comes within a couple of its sizes: a puff right at the lens would fill the view, then
  // pop out of it as it passes the camera (seen from the onboard cameras as engines light)
  vA = alpha * smoothstep(size * 0.6, size * 2.5, -mv.z); vC = color; vS = seed;
  gl_PointSize = clamp(size * scale / -mv.z, 1.5, 512.);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const puffFS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying float vA; varying vec3 vC; varying float vS;
uniform sampler2D map;
void main(){
  #include <logdepthbuf_fragment>
  vec2 p = gl_PointCoord * 2. - 1.;
  float r = dot(p, p);
  if (r > 1. || vA <= 0.) discard;
  #ifdef ADD
    float a = vA * pow(1. - r, 1.8);
    gl_FragColor = vec4(vC * a * 1.6, a);
  #else
    // a wisp: the smoke texture, turned by the particle's seed, lit from above
    float c = cos(vS), s = sin(vS);
    vec2 uv = vec2(c * p.x - s * p.y, s * p.x + c * p.y) * .5 + .5;
    float a = vA * texture2D(map, uv).a * 2.2;
    gl_FragColor = vec4(vC * (.8 + .25 * (1. - p.y)), min(a, 1.));
  #endif
}`;

/** A pool of soft particles: puffs of smoke, or (additive) flame. */
class Puffs {
  readonly points: Points;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private size: Float32Array; private alpha: Float32Array;
  private age: Float32Array; private life: Float32Array; private s0: Float32Array; private s1: Float32Array; private a0: Float32Array;
  private drag: Float32Array; private lift: Float32Array; private seed: Float32Array;
  private next = 0;
  constructor(private n: number, additive: boolean) {
    const g = new BufferGeometry();
    const attr = (k: number) => { const a = new BufferAttribute(new Float32Array(n * k), k); a.setUsage(DynamicDrawUsage); return a; };
    g.setAttribute('position', attr(3)); g.setAttribute('color', attr(3)); g.setAttribute('size', attr(1)); g.setAttribute('alpha', attr(1)); g.setAttribute('seed', attr(1));
    this.seed = g.attributes.seed.array as Float32Array;
    this.pos = g.attributes.position.array as Float32Array; this.col = g.attributes.color.array as Float32Array;
    this.size = g.attributes.size.array as Float32Array; this.alpha = g.attributes.alpha.array as Float32Array;
    this.vel = new Float32Array(n * 3); this.age = new Float32Array(n).fill(1e9); this.life = new Float32Array(n).fill(1);
    this.s0 = new Float32Array(n); this.s1 = new Float32Array(n); this.a0 = new Float32Array(n); this.drag = new Float32Array(n); this.lift = new Float32Array(n);
    const mat = new ShaderMaterial({
      uniforms: { scale: { value: 800 }, map: { value: additive ? null : (smoke ??= smokeTexture()) } }, vertexShader: puffVS, fragmentShader: puffFS, transparent: true, depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending, defines: additive ? { ADD: '' } : {},
    });
    this.points = new Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }
  spawn(p: Vector3, v: Vector3, life: number, s0: number, s1: number, a0: number, c: [number, number, number], drag: number, lift: number, age = 0) {
    const i = this.next; this.next = (i + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.col.set(c, i * 3);
    this.seed[i] = Math.random() * 6.283;
    this.age[i] = age; this.life[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0; this.drag[i] = drag; this.lift[i] = lift;
  }
  clear() { this.age.fill(1e9); this.alpha.fill(0); }
  /** Lights that never age: full alpha, or off. */
  blink(on: boolean[]) { on.forEach((v, i) => { this.alpha[i] = v ? this.a0[i] : 0; }); this.points.geometry.attributes.alpha.needsUpdate = true; }
  update(dt: number, wind: Vector3, scale: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) { this.alpha[i] = 0; continue; }
      this.age[i] += dt;
      const u = Math.min(1, this.age[i] / this.life[i]), k = 1 - Math.exp(-this.drag[i] * dt), j = i * 3;
      this.vel[j] += (wind.x - this.vel[j]) * k; this.vel[j + 1] += (wind.y - this.vel[j + 1]) * k + this.lift[i] * dt; this.vel[j + 2] += (wind.z - this.vel[j + 2]) * k;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(u);
      this.alpha[i] = this.a0[i] * Math.min(1, u * 12) * (1 - u) ** 1.6;
    }
    const g = this.points.geometry;
    for (const k of ['position', 'color', 'size', 'alpha', 'seed']) g.attributes[k].needsUpdate = true;
    (this.points.material as ShaderMaterial).uniforms.scale.value = scale;
  }
}

/** Tiles and chunks of ice, tumbling as they fall away. */
class Debris {
  readonly mesh: InstancedMesh;
  private p: Vector3[]; private v: Vector3[]; private q: Quaternion[]; private w: Vector3[]; private age: Float32Array; private s: Float32Array; private smoky: boolean[];
  private phase: Float32Array; private shade = new Color();
  private next = 0;
  private o = new Object3D();
  constructor(private n: number) {
    this.mesh = new InstancedMesh(new BoxGeometry(1, 0.06, 0.7), new MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.1 }), n);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    const mk = () => Array.from({ length: n }, () => new Vector3());
    this.p = mk(); this.v = mk(); this.w = mk(); this.q = Array.from({ length: n }, () => new Quaternion());
    this.age = new Float32Array(n).fill(1e9); this.s = new Float32Array(n); this.smoky = Array(n).fill(false); this.phase = new Float32Array(n);
    for (let i = 0; i < n; i++) this.mesh.setColorAt(i, this.shade.set(0x1d1e20));
  }
  spawn(p: Vector3, v: Vector3, size: number, smoky: boolean) {
    const i = this.next; this.next = (i + 1) % this.n;
    this.p[i].copy(p); this.v[i].copy(v); this.age[i] = 0; this.s[i] = size; this.smoky[i] = smoky; this.phase[i] = Math.random() * 6.3;
    // a broken tile, its edge, or a flake of frost
    const k = Math.random();
    this.mesh.setColorAt(i, this.shade.setRGB(...((k < 0.55 ? [0.07, 0.07, 0.08] : k < 0.8 ? [0.3, 0.3, 0.31] : [0.75, 0.78, 0.8]) as [number, number, number])));
    this.mesh.instanceColor!.needsUpdate = true;
    this.w[i].set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14);
    this.q[i].setFromAxisAngle(this.w[i].clone().normalize(), Math.random() * 6);
  }
  clear() { this.age.fill(1e9); }
  update(dt: number, wind: Vector3, smoke: Puffs, ground: number) {
    const dq = new Quaternion();
    for (let i = 0; i < this.n; i++) {
      const alive = this.age[i] < 6 && this.p[i].y > ground;
      if (alive) {
        this.age[i] += dt;
        // flat things flutter: strong drag toward the wind, then falling at a few tens of m/s
        const k = 1 - Math.exp(-0.5 * dt);
        this.v[i].x += (wind.x - this.v[i].x) * k; this.v[i].z += (wind.z - this.v[i].z) * k;
        this.v[i].y += (-9.81 - 0.012 * this.v[i].y * Math.abs(this.v[i].y)) * dt;
        this.p[i].addScaledVector(this.v[i], dt);
        // and they side-slip back and forth as they fall, like a leaf
        const f = Math.sin(this.age[i] * 5 + this.phase[i]) * 2.5 * dt;
        this.p[i].x += f * Math.cos(this.phase[i]); this.p[i].z += f * Math.sin(this.phase[i]);
        dq.setFromAxisAngle(this.w[i].clone().normalize(), this.w[i].length() * dt);
        this.q[i].multiply(dq);
        if (this.smoky[i] && Math.random() < dt * 20) smoke.spawn(this.p[i], ZERO, 1.4, 0.6, 3, 0.25, [0.6, 0.57, 0.54], 2, 0.3);
      }
      this.o.position.copy(this.p[i]);
      this.o.quaternion.copy(this.q[i]);
      this.o.scale.setScalar(alive ? this.s[i] * Math.min(1, (6 - this.age[i]) / 1.5) : 0);
      this.o.updateMatrix();
      this.mesh.setMatrixAt(i, this.o.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const ZERO = new Vector3(), JIT = new Vector3();
/** The spool-up at which each sea-level engine lights: one after another (Ship.tsx draws them the same way). */
export const LIGHT_AT = [0.02, 0.14, 0.26];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function Effects() {
  const fx = useMemo(() => ({
    smoke: new Puffs(1400, false), fire: new Puffs(500, true), debris: new Debris(140),
    sim: null as Simulation | null, last: 0, ignAt: -1, flipAt: -1, caughtAt: -1, after: 0, prev: new Vector3(),
    wind: new Vector3(), a: new Vector3(), b: new Vector3(), c: new Vector3(), d: new Vector3(), litAt: [-1, -1, -1],
  }), []);
  useEffect(() => () => { fx.smoke.points.geometry.dispose(); fx.fire.points.geometry.dispose(); fx.debris.mesh.dispose(); }, [fx]);

  useFrame(({ camera, gl }, frameDt) => {
    const sim = useGame.getState().sim, s = sim.ship;
    if (fx.sim !== sim) { fx.sim = sim; fx.last = s.t; fx.ignAt = fx.flipAt = fx.caughtAt = -1; fx.after = 0; fx.litAt = [-1, -1, -1]; fx.prev.copy(s.pos); fx.smoke.clear(); fx.fire.clear(); fx.debris.clear(); }
    let dt = s.t - fx.last;
    const out = sim.outcome;
    if (dt < 0 || dt > 1.5) { fx.smoke.clear(); fx.fire.clear(); fx.debris.clear(); dt = 0; }  // a cut in time: start clean
    fx.last = s.t;
    // after the flight its clock stops; the smoke and fire keep going on the frame's
    if (out) { dt = Math.min(1 / 20, Math.max(dt, frameDt)); fx.after += dt; }
    windAt(s.t, sim.mode.wind, fx.wind);
    const a = sim.airborne, phase = a ? (typeof a.phase === 'string' ? a.phase : Object.keys(a.phase)[0]) : null;
    if (fx.ignAt < 0 && s.spool > 0.02) fx.ignAt = s.t;
    if (fx.flipAt < 0 && phase === 'flip') fx.flipAt = s.t;
    if (out?.kind === 'caught' && fx.caughtAt < 0) fx.caughtAt = s.t;

    // where on the Ship, in the world, spread along this frame's path so fast time doesn't clump puffs
    const body = (x: number, y: number, z: number, r: number) => fx.a.set(x, y, z).applyQuaternion(s.q).add(fx.b.copy(fx.prev).lerp(s.pos, r));
    const emit = (rate: number, f: (r: number) => void) => { let n = rate * dt; while (n > 0) { if (n >= 1 || Math.random() < n) f(Math.random()); n -= 1; } };
    if (dt > 0 && !out) {
      const burning = s.spool > 0;
      const sinceFlip = fx.flipAt < 0 ? -1 : s.t - fx.flipAt;
      // exhaust: each engine, as it lights (in turn, as the Ship draws them), coughs a cloud of pale smoke down its
      // plume; after that a faint trail where each plume ends, left hanging as the Ship moves on
      if (burning) for (let i = 0; i < Math.min(3, s.engines); i++) {
        const lit = s.spool > LIGHT_AT[i];
        if (!lit) { fx.litAt[i] = -1; continue; }
        if (fx.litAt[i] < 0) fx.litAt[i] = s.t;
        const since = s.t - fx.litAt[i], ang = (60 + i * 120) * (Math.PI / 180);
        const down = fx.d.set(0, -1, 0).applyQuaternion(s.q);
        if (since < 0.7) emit(70, (r) => {
          const p = body(Math.cos(ang) * 1.4, -25.2 - rnd(0.5, 6), Math.sin(ang) * 1.4, r);
          const v = fx.c.copy(down).multiplyScalar(rnd(14, 32)).add(s.vel).add(JIT.set(rnd(-4, 4), rnd(-4, 4), rnd(-4, 4)));
          fx.smoke.spawn(p, v, rnd(2, 3.5), rnd(2, 3), rnd(10, 15), 0.32, [0.82, 0.78, 0.75], 1.4, 0.6);
        });
        else emit(22 * s.spool, (r) => {
          const p = body(Math.cos(ang) * 1.4, -25.2 - rnd(14, 22), Math.sin(ang) * 1.4, r);
          const v = fx.c.copy(down).multiplyScalar(rnd(8, 18)).add(s.vel).add(JIT.set(rnd(-2, 2), rnd(-2, 2), rnd(-2, 2)));
          fx.smoke.spawn(p, v, rnd(3, 4.5), rnd(3, 4), rnd(12, 18), 0.09, [0.88, 0.84, 0.8], 1.0, 0.4, (1 - r) * dt);
        });
      }
      // now and then, a few pieces break off together from one spot round the aft flaps or the skirt, with a
      // wisp of smoke: through the flip and the first seconds of the burn, and then no more
      if (sinceFlip >= 0 && sinceFlip < 6) {
        emit(0.9, (r) => {
          const ang = rnd(0, Math.PI * 2), y = rnd(-25, -14);
          const n = 2 + Math.floor(Math.random() * 5);
          for (let j = 0; j < n; j++) {
            const p = body(Math.cos(ang) * R, y + rnd(-0.8, 0.8), Math.sin(ang) * R, r);
            const v = fx.c.set(Math.cos(ang), rnd(-0.3, 0.3), Math.sin(ang)).applyQuaternion(s.q).multiplyScalar(rnd(2, 5)).add(s.vel).add(JIT.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)));
            fx.debris.spawn(p, v, rnd(0.12, 0.5), j === 0);
          }
          fx.smoke.spawn(body(Math.cos(ang) * (R + 0.5), y, Math.sin(ang) * (R + 0.5), r), ZERO, rnd(1.5, 2.5), 1.5, 6, 0.3, [0.85, 0.8, 0.75], 1.0, 0.3);
        });
      }
    }
    // caught: the engines shut down in a burst of fire and dark smoke round the skirt and the arms
    if (fx.caughtAt >= 0) {
      const since = fx.after;
      if (since < 2.5) {
        emit(260 * (1 - since / 2.5) ** 2, () => {
          const ang = rnd(0, Math.PI * 2), p = fx.a.set(Math.cos(ang) * R, rnd(-27, -19), Math.sin(ang) * R).applyQuaternion(s.q).add(s.pos);
          fx.fire.spawn(p, fx.c.set(Math.cos(ang) * rnd(2, 8), rnd(-2, 6), Math.sin(ang) * rnd(2, 8)), rnd(0.5, 1.3), rnd(3, 5), rnd(7, 12), 1, [1, rnd(0.45, 0.65), 0.15], 1.2, 3);
          fx.smoke.spawn(p, fx.c.set(0, 2, 0), rnd(5, 8), 4, 16, 0.5, [0.2, 0.19, 0.19], 0.6, 1.5);
        });
      }
    }
    fx.prev.copy(s.pos);
    const cam = camera as PerspectiveCamera;
    const scale = gl.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    fx.smoke.update(dt, fx.wind, scale);
    fx.fire.update(dt, fx.wind, scale);
    fx.debris.update(dt, fx.wind, fx.smoke, 0.5);
  });

  return (
    <>
      <primitive object={fx.debris.mesh} />
      <primitive object={fx.smoke.points} />
      <primitive object={fx.fire.points} />
    </>
  );
}

/**
 * Fixed lights seen as glows (the tower's work lights and beacons): additive points that keep a few pixels' size
 * however far away, and blink if asked to (`blink` > 0: on for half of each `blink` seconds).
 */
export function Glows({ lights }: { lights: { p: [number, number, number]; c: [number, number, number]; size: number; blink?: number }[] }) {
  const pts = useMemo(() => {
    const p = new Puffs(lights.length, true);
    lights.forEach((l) => p.spawn(fx0.set(...l.p), ZERO, 1e9, l.size, l.size, 1, l.c, 0, 0));
    return p;
  }, [lights]);
  useEffect(() => () => pts.points.geometry.dispose(), [pts]);
  useFrame(({ camera, gl, clock }) => {
    const cam = camera as PerspectiveCamera;
    pts.update(0, ZERO, gl.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360)));
    pts.blink(lights.map((l) => (l.blink ? (clock.elapsedTime % l.blink) < l.blink / 2 : true)));
  });
  return <primitive object={pts.points} />;
}
const fx0 = new Vector3();
