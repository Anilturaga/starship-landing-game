import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { BoxGeometry, Color, Group, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, Vector3, type Material } from 'three';
import { ARM_REACH, ARM_Y, ARMS, CATCH, TOWER } from '../sim/constants';
import { useGame } from '../state/store';
import { Glows } from './Effects';

/**
 * Starbase Pad A launch and catch tower, modelled from photos (Wikimedia Commons):
 * a galvanised-steel square tower in ~9 m modules (heavy corner columns, an X brace and a mid column
 * on every face, a dense stair/elevator core), on a concrete base, with a platform and lightning mast
 * on top. The black "chopsticks" are deep trusses on a carriage that rides the tower face; the
 * Ship quick-disconnect arm sits higher up, swung back along the tower.
 */
const steel = new MeshStandardMaterial({ color: 0x6d7379, metalness: 0.7, roughness: 0.62 }); // weathered, dulled by exhaust
const black = new MeshStandardMaterial({ color: 0x26282b, metalness: 0.5, roughness: 0.55 });
const core = new MeshStandardMaterial({ color: 0x4a4e53, metalness: 0.4, roughness: 0.7 });
const rail = new MeshStandardMaterial({ color: 0x7f8388, metalness: 0.85, roughness: 0.42 });
const deck = new MeshStandardMaterial({ color: 0x34373b, metalness: 0.5, roughness: 0.6 });
const housing = new MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.6, roughness: 0.5 });
const lens = new MeshBasicMaterial({ color: new Color(1, 0.9, 0.74).multiplyScalar(2.2), toneMapped: false });
const redLens = new MeshBasicMaterial({ color: new Color(1, 0.1, 0.05).multiplyScalar(2), toneMapped: false });
const concrete = new MeshStandardMaterial({ color: 0xa29f98, roughness: 0.92 });

/** [ax, ay, az, bx, by, bz, thickness] */
export type Beam = [number, number, number, number, number, number, number];

/** All beams of one material as a single instanced mesh. */
export function Beams({ beams, material }: { beams: Beam[]; material: Material }) {
  const ref = useRef<InstancedMesh>(null);
  const box = useMemo(() => new BoxGeometry(1, 1, 1), []);
  useLayoutEffect(() => {
    const o = new Object3D(), a = new Vector3(), b = new Vector3();
    beams.forEach(([ax, ay, az, bx, by, bz, t], i) => {
      a.set(ax, ay, az); b.set(bx, by, bz);
      o.position.copy(a).add(b).multiplyScalar(0.5);
      o.lookAt(b);
      o.scale.set(t, t, a.distanceTo(b) + t * 0.5);
      o.updateMatrix();
      ref.current!.setMatrixAt(i, o.matrix);
    });
    ref.current!.instanceMatrix.needsUpdate = true;
    ref.current!.computeBoundingSphere();
  }, [beams]);
  return <instancedMesh ref={ref} args={[box, material, beams.length]} castShadow receiveShadow />;
}

const BASE = 10; // concrete base height
const MOD = (TOWER.height - BASE) / 15;

function towerBeams(): Beam[] {
  const { x: cx, width: w, height: H } = TOWER;
  const h = w / 2;
  const out: Beam[] = [];
  const corners = [[-h, -h], [h, -h], [h, h], [-h, h]];
  for (const [x, z] of corners) out.push([cx + x, BASE, z, cx + x, H, z, 1.5]);
  for (let k = 0; k <= 15; k++) {
    const y = BASE + k * MOD, ym = y + MOD / 2, y1 = y + MOD;
    for (let f = 0; f < 4; f++) {
      const [ax, az] = corners[f], [bx, bz] = corners[(f + 1) % 4];
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      out.push([cx + ax, y, az, cx + bx, y, bz, 0.75]); // girder
      if (k === 15) continue;
      out.push([cx + ax, ym, az, cx + bx, ym, bz, 0.35]); // secondary
      out.push([cx + mx, y, mz, cx + mx, y1, mz, 0.5]); // mid column
      out.push([cx + ax, y, az, cx + mx, ym, mz, 0.45], [cx + mx, ym, mz, cx + bx, y1, bz, 0.45]); // X brace halves
      out.push([cx + bx, y, bz, cx + mx, ym, mz, 0.45], [cx + mx, ym, mz, cx + ax, y1, az, 0.45]);
    }
  }
  // top platform railing and the lightning mast
  for (let f = 0; f < 4; f++) {
    const [ax, az] = corners[f], [bx, bz] = corners[(f + 1) % 4];
    out.push([cx + ax * 1.15, H + 2.2, az * 1.15, cx + bx * 1.15, H + 2.2, bz * 1.15, 0.15]);
  }
  out.push([cx + 2, H + 1, 2, cx + 2, H + 22, 2, 0.35]);
  return out;
}

/** One chopstick in its own frame (inner face at z = 0): a deep box truss, flat on top, its bottom chord rising toward the tip. */
function armBeams(side: number): Beam[] {
  const { x0, x1 } = ARM_REACH;
  const out: Beam[] = [];
  const zc = side * (ARMS.depth / 2);
  const top = ARM_Y - 0.5;
  const bottomAt = (x: number) => ARM_Y - 6.5 + ((x - x0) / (x1 - x0)) * 4.5;
  for (const dz of [-0.7, 0.7]) {
    const z = zc + dz;
    out.push([x0, top, z, x1, top, z, 0.9], [x0, bottomAt(x0), z, x1 - 2, bottomAt(x1 - 2), z, 0.7]);
    for (let x = x0; x < x1 - 2.5; x += 3.2) {
      const xn = Math.min(x + 3.2, x1 - 2);
      out.push([x, top, z, x, bottomAt(x), z, 0.32], [x, top, z, xn, bottomAt(xn), z, 0.28]);
    }
  }
  for (let x = x0; x < x1 - 2.5; x += 3.2) {
    const xn = Math.min(x + 3.2, x1 - 2), b = bottomAt(x), bn = bottomAt(xn);
    out.push([x, top, zc - 0.7, x, top, zc + 0.7, 0.3], [x, b, zc - 0.7, x, b, zc + 0.7, 0.26]); // top and bottom cross members
    out.push([x, b, zc - 0.7, xn, bn, zc + 0.7, 0.2], [x, top, zc + 0.7, xn, top, zc - 0.7, 0.2]); // plan bracing
    for (const dz of [-0.7, 0.7]) out.push([x, bottomAt(x), zc + dz, xn, top, zc + dz, 0.22]); // the other diagonal: a Warren web
  }
  out.push([x1, top, zc - 0.7, x1 - 2, bottomAt(x1 - 2), zc, 0.6]); // tip
  return out;
}

function carriageBeams(): Beam[] {
  const { x: cx, width: w } = TOWER;
  const h = w / 2 + 1.4, y0 = ARM_Y - 9, y1 = ARM_Y + 1;
  const out: Beam[] = [];
  const c = [[-h, -h], [h, -h], [h, h], [-h, h]];
  for (const [x, z] of c) out.push([cx + x, y0, z, cx + x, y1, z, 0.9]);
  for (const y of [y0, y1 - 0.5, (y0 + y1) / 2]) {
    for (let f = 0; f < 4; f++) out.push([cx + c[f][0], y, c[f][1], cx + c[(f + 1) % 4][0], y, c[(f + 1) % 4][1], 0.8]);
  }
  for (const s of [-1, 1]) out.push([cx + h, y0, s * h, cx + h, y1, s * (h - 4), 0.6]);
  // tracks the arms slide along as they open and close
  for (const s of [-1, 1]) for (const y of [ARM_Y - 1.2, ARM_Y - 5]) out.push([cx + h + 0.6, y, s * 3, cx + h + 0.6, y, s * (ARMS.open + ARMS.depth + 0.5), 0.7]);
  return out;
}

/** Ship quick-disconnect arm, swung back along the tower's side for the catch. */
function qdBeams(): Beam[] {
  const { x: cx, width: w } = TOWER;
  const y = 116, z0 = -w / 2 - 0.5, z1 = z0 - 14, x = cx + 2.5;
  const out: Beam[] = [];
  for (const dy of [0, -3]) for (const dx of [-1, 1]) out.push([x + dx, y + dy, z0, x + dx, y + dy, z1, 0.5]);
  for (let z = z0; z > z1; z -= 2.8) out.push([x - 1, y, z, x + 1, y - 3, z, 0.25], [x - 1, y, z, x - 1, y - 3, z, 0.25], [x + 1, y, z, x + 1, y - 3, z, 0.25]);
  return out;
}

/**
 * One chopstick. Like the real arms it swings on a hinge at the carriage; it is turned so that its inner face, at
 * the catch point, is where the simulation's arm face is.
 */
const HINGE_Z = 7;
function Arm({ side }: { side: number }) {
  const ref = useRef<Group>(null);
  const beams = useMemo(() => armBeams(side), [side]);
  const lights = useMemo(() => armLights(side), [side]);
  const { x0, x1 } = ARM_REACH, len = x1 - x0, zc = side * (ARMS.depth / 2);
  useFrame(() => {
    const face = Math.abs(useGame.getState().sim.world.arms.face[side > 0 ? 1 : 0]);
    ref.current!.rotation.y = -side * Math.atan((face - HINGE_Z) / (CATCH.x - x0));
  });
  return (
    <group ref={ref} position={[x0, 0, side * HINGE_Z]}>
      <group position={[-x0, 0, 0]}>
        <Beams beams={beams} material={black} />
        <Fixtures lights={lights} />
        {/* the deck, the catch rail the pins land on (worn bright where they slide), and the damper carriage */}
        <mesh material={deck} position={[x0 + len / 2, ARM_Y - 0.15, zc]} castShadow receiveShadow><boxGeometry args={[len, 0.25, 1.9]} /></mesh>
        <mesh material={rail} position={[x0 + len * 0.55, ARM_Y + 0.1, side * 0.35]} castShadow><boxGeometry args={[len * 0.7, 0.3, 0.55]} /></mesh>
        <mesh material={deck} position={[CATCH.x, ARM_Y + 0.35, side * 1.2]} castShadow><boxGeometry args={[3.2, 0.6, 1.2]} /></mesh>
        {[-1, 1].map((k) => (
          <mesh key={k} material={rail} position={[CATCH.x + k * 1.1, ARM_Y + 0.45, side * 0.55]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.14, 0.14, 0.6, 12]} /></mesh>
        ))}
      </group>
    </group>
  );
}

type Light = { p: [number, number, number]; c: [number, number, number]; size: number; blink?: number };
/** Each light as a fixture (a small housing with its lit lens) and a tight glow round the lens. */
function Fixtures({ lights }: { lights: Light[] }) {
  return (
    <>
      {lights.map((l, i) => (
        <group key={i} position={l.p}>
          <mesh material={housing}><boxGeometry args={[0.55, 0.4, 0.4]} /></mesh>
          {!l.blink && <mesh material={lens} position={[0, -0.2, 0]}><boxGeometry args={[0.46, 0.06, 0.32]} /></mesh>}
          {l.blink && <mesh material={redLens} position={[0, 0.3, 0]}><sphereGeometry args={[0.16, 10, 8]} /></mesh>}
        </group>
      ))}
      <Glows lights={lights} />
    </>
  );
}

const WORK: [number, number, number] = [1, 0.88, 0.7], BEACON: [number, number, number] = [1, 0.12, 0.06];
/** Work lights up the tower's corners, beacons on the top and the lightning mast. */
function towerLights() {
  const { x: cx, width: w, height: H } = TOWER, h = w / 2 + 0.3;
  const out: Light[] = [];
  for (let y = 12; y < H; y += 13.5) for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if ((y / 13.5 + sx + sz) % 2 < 1.5) out.push({ p: [cx + sx * h, y, sz * h], c: WORK, size: 0.75 });
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) out.push({ p: [cx + sx * (w * 0.6), H + 1.4, sz * (w * 0.6)], c: BEACON, size: 0.9, blink: 1.6 });
  out.push({ p: [cx - 2, H + 5.4, -2], c: BEACON, size: 1.0, blink: 1.6 });
  return out;
}
/** Floodlights along a chopstick, looking down the catch. */
const armLights = (side: number) => [6, 12, 18, 23].map((x) => ({ p: [x, ARM_Y + 1.6, side * (ARMS.depth + 0.4)] as [number, number, number], c: WORK, size: 0.85 }));

export function CatchTower() {
  const t = useMemo(towerBeams, []);
  const arms = useMemo(() => [...carriageBeams(), ...qdBeams()], []);
  const lights = useMemo(towerLights, []);
  const { x: cx, width: w, height: H } = TOWER;
  return (
    <group>
      <Beams beams={t} material={steel} />
      <Fixtures lights={lights} />
      <Beams beams={arms} material={black} />
      <mesh material={core} position={[cx, H / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[w * 0.32, H - 2, w * 0.32]} />
      </mesh>
      <mesh material={concrete} position={[cx, BASE / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[w + 5, BASE, w + 5]} />
      </mesh>
      <mesh material={steel} position={[cx, H + 0.6, 0]} castShadow>
        <boxGeometry args={[w * 1.2, 1.2, w * 1.2]} />
      </mesh>
      <mesh material={core} position={[cx - 2, H + 3, -2]} castShadow>
        <boxGeometry args={[5, 4, 5]} />
      </mesh>
      <Arm side={-1} />
      <Arm side={1} />
    </group>
  );
}
