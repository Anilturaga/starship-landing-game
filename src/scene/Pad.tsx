import { useMemo } from 'react';
import { LatheGeometry, MeshStandardMaterial, TorusGeometry, Vector2 } from 'three';
import { CATCH, MOUNT } from '../sim/constants';
import { PAD_LIGHTS, PAD_MASTS } from '../sim/world';
import { Glows } from './Effects';
import { Beams, type Beam } from './Tower';

/**
 * Pad A around the tower, from photos of Starbase: the orbital launch mount (a heavy steel ring table on six
 * steel-clad legs, its rim lined with hold-down clamps and a deluge ring), the water-cooled steel plate under it,
 * propellant lines run in from the tank farm on low supports, floodlight poles at the corners of the apron and
 * lightning-protection masts between the pad and the tanks.
 */
const olm = new MeshStandardMaterial({ color: 0x3e4246, metalness: 0.65, roughness: 0.5 });
const clad = new MeshStandardMaterial({ color: 0x5b5f64, metalness: 0.55, roughness: 0.6 });
const clamp = new MeshStandardMaterial({ color: 0x2a2c2f, metalness: 0.6, roughness: 0.45 });
const plate = new MeshStandardMaterial({ color: 0x24221f, metalness: 0.7, roughness: 0.75 });
const pipe = new MeshStandardMaterial({ color: 0xc9cbcc, metalness: 0.7, roughness: 0.35 });
const galv = new MeshStandardMaterial({ color: 0x8a8f94, metalness: 0.7, roughness: 0.5 });
const lamp = new MeshStandardMaterial({ color: 0x1c1d1f, metalness: 0.4, roughness: 0.6 });

const WORK: [number, number, number] = [1, 0.9, 0.72], BEACON: [number, number, number] = [1, 0.12, 0.06];

/** A tapering square lattice mast: four legs, a ring and X braces every module. */
function mastBeams(x: number, z: number, h: number): Beam[] {
  const out: Beam[] = [];
  const half = (y: number) => 1.6 - (1.25 * y) / h;
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  for (let y = 0; y < h; y += 6) {
    const y1 = Math.min(h, y + 6), a = half(y), b = half(y1);
    corners.forEach(([sx, sz], k) => {
      const [nx, nz] = corners[(k + 1) % 4];
      out.push([x + sx * a, y, z + sz * a, x + sx * b, y1, z + sz * b, 0.22]);
      out.push([x + sx * b, y1, z + sz * b, x + nx * b, y1, z + nz * b, 0.12]);
      out.push([x + sx * a, y, z + sz * a, x + nx * b, y1, z + nz * b, 0.08]);
    });
  }
  return out;
}

export function Pad() {
  const ring = useMemo(() => {
    const r0 = 6.5, r1 = MOUNT.radius - 1, y0 = MOUNT.top - 5, y1 = MOUNT.top;
    return new LatheGeometry([new Vector2(r0, y0), new Vector2(r1, y0), new Vector2(r1, y1), new Vector2(r1 - 0.6, y1 + 0.4), new Vector2(r0 + 0.6, y1 + 0.4), new Vector2(r0, y1), new Vector2(r0, y0)], 64);
  }, []);
  const deluge = useMemo(() => new TorusGeometry(MOUNT.radius - 0.4, 0.28, 8, 64), []);
  const masts = useMemo(() => PAD_MASTS.flatMap(([x, z, h]) => mastBeams(x, z, h)), []);
  const lines = useMemo(() => {
    const out: Beam[] = [];
    for (let z = -94; z < -12; z += 8) for (const x of [2, 4.5, 7]) out.push([x, 0, z, x, 1.0, z, 0.25]);
    return out;
  }, []);
  const lights = useMemo(() => [
    ...PAD_LIGHTS.flatMap(([x, z, h]) => [-1.2, 0, 1.2].map((d) => ({ p: [x + d * 0.7, h + 0.6, z + d * 0.7] as [number, number, number], c: WORK, size: 1.7 }))),
    ...PAD_MASTS.flatMap(([x, z, h]) => [{ p: [x, h + 0.6, z] as [number, number, number], c: BEACON, size: 1.8, blink: 1.6 }, { p: [x + 1, h * 0.5, z] as [number, number, number], c: BEACON, size: 1.3 }]),
  ], []);
  const legH = MOUNT.top - 5;
  return (
    <group>
      {/* launch mount: the ring table, its clamps and deluge ring, on six clad legs with concrete plinths */}
      <group position={[CATCH.x, 0, CATCH.z]}>
        <mesh geometry={ring} material={olm} castShadow receiveShadow />
        <mesh geometry={deluge} material={pipe} rotation={[Math.PI / 2, 0, 0]} position={[0, MOUNT.top + 0.5, 0]} />
        {Array.from({ length: 20 }, (_, i) => {
          const a = (i / 20) * Math.PI * 2;
          return (
            <mesh key={`c${i}`} material={clamp} position={[Math.cos(a) * 7.6, MOUNT.top + 1, Math.sin(a) * 7.6]} rotation={[0, -a, 0]} castShadow>
              <boxGeometry args={[1.4, 1.3, 0.9]} />
            </mesh>
          );
        })}
        {Array.from({ length: 6 }, (_, i) => {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6, r = MOUNT.radius - 2.5;
          return (
            <group key={`l${i}`} position={[Math.cos(a) * r, 0, Math.sin(a) * r]} rotation={[0, -a, 0]}>
              <mesh material={clad} position={[0, legH / 2, 0]} castShadow receiveShadow><boxGeometry args={[3.2, legH, 2.2]} /></mesh>
              <mesh material={clad} position={[0, legH - 1, 0]} castShadow><boxGeometry args={[3.8, 2, 2.8]} /></mesh>
              <mesh material={galv} position={[0, 1.2, 0]} receiveShadow><boxGeometry args={[4.6, 2.4, 3.6]} /></mesh>
            </group>
          );
        })}
        {/* the water-cooled steel plate the engines fire onto */}
        <mesh material={plate} position={[0, 0.32, 0]} receiveShadow><cylinderGeometry args={[8.6, 8.8, 0.25, 48]} /></mesh>
      </group>
      {/* propellant and water lines in from the tank farm */}
      <Beams beams={lines} material={galv} />
      {[2, 4.5, 7].map((x, i) => (
        <mesh key={`p${i}`} material={pipe} position={[x, 1.35, -53]} rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[i === 1 ? 0.7 : 0.5, i === 1 ? 0.7 : 0.5, 82, 16]} />
        </mesh>
      ))}
      {/* floodlight poles at the corners of the apron, and the lightning masts */}
      {PAD_LIGHTS.map(([x, z, h], i) => (
        <group key={`f${i}`} position={[x, 0, z]}>
          <mesh material={galv} position={[0, h / 2, 0]} castShadow><cylinderGeometry args={[0.22, 0.38, h, 10]} /></mesh>
          <mesh material={lamp} position={[0, h + 0.6, 0]} rotation={[0, Math.atan2(CATCH.x - x, CATCH.z - z) + Math.PI / 4, 0]} castShadow><boxGeometry args={[3.2, 1.1, 0.6]} /></mesh>
        </group>
      ))}
      <Beams beams={masts} material={galv} />
      <Glows lights={lights} />
    </group>
  );
}
