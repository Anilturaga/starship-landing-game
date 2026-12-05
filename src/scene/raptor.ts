import {
  BackSide, BoxGeometry, CanvasTexture, CatmullRomCurve3, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial,
  Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3, type BufferGeometry, type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { nozzleTexture, sootTexture } from './textures';

/**
 * Procedural Raptors with the clutter of the real engine: turbopumps and their volutes, preburners, hot-gas
 * manifolds, feed lines with bellows, coolant manifolds round the bell, gimbal actuators, and dozens of small lines,
 * valves, brackets and harnesses wandering over the powerhead. Seeded, so each engine is a little different. Parts
 * are merged per material: one draw call per material per engine.
 */

const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const Y = new Vector3(0, 1, 0);

let mats: Record<'steel' | 'tint' | 'dark' | 'foil' | 'black', MeshStandardMaterial> | undefined;
const parts = () => (mats ??= (() => {
  const soot = sootTexture();
  return {
    steel: new MeshStandardMaterial({ color: 0xa9adb2, map: soot, metalness: 0.9, roughness: 0.32 }),   // Inconel, steel
    tint: new MeshStandardMaterial({ color: 0x8e7f86, map: soot, metalness: 0.85, roughness: 0.38 }),    // heat-tinted hot side
    dark: new MeshStandardMaterial({ color: 0x3a3b3e, metalness: 0.4, roughness: 0.6 }),                 // insulated lines
    foil: new MeshStandardMaterial({ color: 0xc9a253, metalness: 0.95, roughness: 0.28 }),               // foil wrap
    black: new MeshStandardMaterial({ color: 0x151517, metalness: 0.3, roughness: 0.7 }),                // boxes, connectors
  };
})());

let throat: CanvasTexture | undefined;
/** Glow along the inside of a bell: brightest at the throat (the texture's bottom), gone well before the exit. */
const throatGlow = () => (throat ??= (() => {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 64;
  const x = c.getContext('2d')!, g = x.createLinearGradient(0, 64, 0, 0);
  g.addColorStop(0, '#fff'); g.addColorStop(0.15, '#c8c8c8'); g.addColorStop(0.5, '#303030'); g.addColorStop(1, '#000');
  x.fillStyle = g; x.fillRect(0, 0, 4, 64);
  return new CanvasTexture(c);
})());

/** Bell materials: the cooled outside, and the sooty inside, which glows from the throat down while it burns. */
export function nozzleMaterials(vacuum: boolean) {
  const map: Texture = nozzleTexture(vacuum ? 0.3 : 1);
  return {
    out: new MeshStandardMaterial({ map, metalness: 0.7, roughness: 0.5 }),
    in: new MeshStandardMaterial({ color: 0x1a1716, roughness: 0.9, side: BackSide, emissive: 0xff7a3a, emissiveIntensity: 0, emissiveMap: throatGlow() }),
  };
}

/** A geometry placed: centred at p, its +Y along dir, turned by spin about that axis. */
function put(g: BufferGeometry, p: Vector3, dir = Y, spin = 0) {
  const q = new Quaternion().setFromUnitVectors(Y, dir.clone().normalize()).multiply(new Quaternion().setFromAxisAngle(Y, spin));
  return g.applyQuaternion(q).translate(p.x, p.y, p.z);
}
const tube = (pts: Vector3[], r: number, seg = 24) => new TubeGeometry(new CatmullRomCurve3(pts), seg, r, 8);

/**
 * A Raptor from the gimbal block down; origin at the chamber's base, the exit at -len. `top`: how far above the
 * origin the feed lines reach (the bay's ceiling).
 */
export function raptor(exit: number, len: number, bell: ReturnType<typeof nozzleMaterials>, top: number, seed: number) {
  const r = rng(seed), M = parts(), g = new Group();
  const by: Record<keyof typeof M, BufferGeometry[]> = { steel: [], tint: [], dark: [], foil: [], black: [] };
  const add = (m: keyof typeof M, geo: BufferGeometry) => by[m].push(geo);
  const rt = 0.21, rc = 0.34;
  const at = (a: number, rad: number, y: number) => new Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);

  // chamber, throat and bell (a Rao-like contour), its exit lip
  const p: Vector2[] = [new Vector2(rc, 0.55), new Vector2(rc, 0.12), new Vector2(rt + 0.02, -0.02)];
  for (let i = 0; i <= 24; i++) { const s = i / 24; p.push(new Vector2(rt + (exit - rt) * Math.sin((s * Math.PI) / 2) ** 0.75, -0.06 - s * (len - 0.06))); }
  const outer = new Mesh(new LatheGeometry(p, 64), bell.out), inner = new Mesh(new LatheGeometry(p.map((v) => new Vector2(v.x * 0.985, v.y)), 64), bell.in);
  outer.castShadow = outer.receiveShadow = true;
  g.add(outer, inner);
  const rAt = (y: number) => { for (let i = 1; i < p.length; i++) if (p[i].y <= y) return p[i - 1].x + ((p[i].x - p[i - 1].x) * (y - p[i - 1].y)) / (p[i].y - p[i - 1].y); return exit; };
  add('steel', put(new TorusGeometry(exit, 0.02 + exit * 0.02, 6, 64), new Vector3(0, -len, 0), new Vector3(0, 0, 1)));
  // coolant manifolds round the bell, with jumper lines between them
  const m1 = -0.35, m2 = -Math.min(len * 0.55, 1.1);
  for (const y of [m1, m2]) add('tint', put(new TorusGeometry(rAt(y) + 0.05, 0.045, 8, 48), new Vector3(0, y, 0), new Vector3(0, 0, 1)));
  for (let i = 0; i < 7; i++) {
    const a = r() * 6.28, a2 = a + (r() - 0.5) * 0.6;
    add(r() < 0.5 ? 'steel' : 'dark', tube([at(a, rAt(m2) + 0.07, m2), at((a + a2) / 2, rAt((m1 + m2) / 2) + 0.12 + r() * 0.08, (m1 + m2) / 2), at(a2, rAt(m1) + 0.07, m1), at(a2 + 0.2, rc + 0.12, 0.2 + r() * 0.3)], 0.018 + r() * 0.012, 16));
  }

  // the powerhead: injector dome, the main manifold ring, the gimbal block and thrust takeout
  add('steel', put(new SphereGeometry(rc, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2), new Vector3(0, 0.55, 0)));
  add('tint', put(new TorusGeometry(rc + 0.03, 0.07, 10, 36), new Vector3(0, 0.48, 0), new Vector3(0, 0, 1)));
  add('steel', put(new CylinderGeometry(0.15, 0.24, 0.45, 16), new Vector3(0, 1.08, 0)));
  add('black', put(new BoxGeometry(0.42, 0.12, 0.42), new Vector3(0, 1.34, 0), Y, r()));
  // two gimbal actuators from the thrust structure down to the powerhead, at right angles
  const ga = r() * 6.28;
  for (const ang of [ga, ga + Math.PI / 2]) {
    const lo = at(ang, 0.42, 0.75), hi = at(ang + 0.15, 0.62, Math.min(top, 1.9));
    const d = hi.clone().sub(lo), mid = lo.clone().add(hi).multiplyScalar(0.5);
    add('steel', put(new CylinderGeometry(0.035, 0.035, d.length(), 10), mid, d));
    add('black', put(new CylinderGeometry(0.075, 0.075, d.length() * 0.45, 12), mid.clone().addScaledVector(d, 0.18), d));
  }

  // turbopumps opposite each other: body, volute, preburner beside it, the hot-gas duct over to the dome, and the
  // propellant feed from the tanks above, with bellows
  const pa = r() * 6.28;
  for (const [k, side] of [[0, 0], [1, Math.PI]] as const) {
    const a = pa + side + (r() - 0.5) * 0.3, c = at(a, 0.56, 0.5);
    add(k ? 'tint' : 'steel', put(new CylinderGeometry(0.19, 0.22, 0.55, 20), c));
    add('steel', put(new TorusGeometry(0.22, 0.07, 10, 28), c.clone().setY(0.36), new Vector3(0, 0, 1)));
    add('steel', put(new CylinderGeometry(0.09, 0.09, 0.32, 12), c.clone().add(at(a + 1.57, 0.26, -0.14)), at(a + 1.57, 1, 0)));
    const pb = at(a + 0.75, 0.55, 0.62);
    add('tint', put(new CylinderGeometry(0.11, 0.13, 0.48, 16), pb));
    add('tint', tube([pb.clone().setY(0.86), at(a + 0.6, 0.5, 0.98), at(a + 0.3, 0.32, 0.86), at(a + 0.1, 0.2, 0.7)], 0.085));
    const f = [c.clone().setY(0.78), at(a + (r() - 0.5) * 0.3, 0.62, 1.15), at(a + (r() - 0.5) * 0.5, 0.7 + r() * 0.1, 1.7), at(a + (r() - 0.5) * 0.5, 0.75, top)];
    add(k ? 'foil' : 'steel', tube(f, 0.12, 20));
    const curve = new CatmullRomCurve3(f);
    for (const u of [0.28, 0.34, 0.4, 0.62]) add('steel', put(new TorusGeometry(0.135, 0.025, 6, 20), curve.getPoint(u), new Vector3(0, 0, 1).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), curve.getTangent(u)))));
  }

  // the clutter: small lines wandering round the powerhead and down the chamber, valves and their actuators,
  // sensor boxes, brackets, and harnesses of thin wires that run together
  const shell = (y: number) => (y > 0.55 ? 0.42 : y > 0 ? rc + 0.08 : rAt(y) + 0.06);
  for (let i = 0; i < 34; i++) {
    let a = r() * 6.28, y = -0.3 + r() * 1.5;
    const pts: Vector3[] = [];
    const n = 3 + Math.floor(r() * 4);
    for (let j = 0; j < n; j++) {
      pts.push(at(a, shell(y) + 0.04 + r() * 0.2, y));
      a += (r() - 0.5) * 1.4; y = Math.max(-0.5, Math.min(1.5, y + (r() - 0.45) * 0.5));
    }
    const m = r();
    add(m < 0.45 ? 'steel' : m < 0.7 ? 'dark' : m < 0.85 ? 'tint' : 'foil', tube(pts, 0.012 + r() * r() * 0.05, 8 * n));
    if (r() < 0.5) add('steel', put(new CylinderGeometry(0.03 + r() * 0.02, 0.03, 0.05, 10), pts[pts.length - 1])); // a flange where it ends
  }
  for (let i = 0; i < 26; i++) {
    const a = r() * 6.28, y = -0.2 + r() * 1.4, pos = at(a, shell(y) + 0.06 + r() * 0.1, y), out = at(a, 1, (r() - 0.5) * 0.6);
    const kind = r();
    if (kind < 0.4) add(r() < 0.6 ? 'black' : 'steel', put(new BoxGeometry(0.06 + r() * 0.14, 0.05 + r() * 0.12, 0.05 + r() * 0.1), pos, out, r() * 6));
    else if (kind < 0.75) { // a valve: body and its actuator can
      add('steel', put(new CylinderGeometry(0.05, 0.05, 0.12, 12), pos, out));
      add('black', put(new CylinderGeometry(0.045, 0.045, 0.1, 12), pos.clone().add(new Vector3(0, 0.09, 0)), Y));
    } else add('steel', put(new BoxGeometry(0.16 + r() * 0.12, 0.015, 0.05), pos, out, r() * 6)); // bracket
  }
  for (let h = 0; h < 3; h++) {
    const a0 = r() * 6.28, n = 3 + Math.floor(r() * 3);
    for (let w = 0; w < n; w++) {
      const pts = [0, 1, 2, 3, 4].map((j) => at(a0 + j * 0.25 + w * 0.025, shell(1.3 - j * 0.35) + 0.05 + w * 0.012, 1.3 - j * 0.35 + w * 0.01));
      add(w % 2 ? 'black' : 'dark', tube(pts, 0.008, 24));
    }
  }

  for (const k of Object.keys(by) as (keyof typeof M)[]) {
    if (!by[k].length) continue;
    const merged = mergeGeometries(by[k].map((x) => (x.index ? x.toNonIndexed() : x)));
    const m = new Mesh(merged, M[k]);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    by[k].forEach((x) => x.dispose());
  }
  g.userData.glow = bell.in;
  return g;
}
