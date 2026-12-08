import { useTexture } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, MirroredRepeatWrapping, DataTexture, FloatType, RedFormat, Color, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace,
  Vector2, type Texture,
} from 'three';
import farUrl from '../assets/terrain-far.jpg';
import farRoughUrl from '../assets/terrain-far-rough.png';
import heightUrl from '../assets/terrain-height.png';
import midUrl from '../assets/terrain-mid.jpg';
import midRoughUrl from '../assets/terrain-mid-rough.png';
import nearUrl from '../assets/terrain-near.jpg';
import nearRoughUrl from '../assets/terrain-near-rough.png';
import padUrl from '../assets/terrain-pad.jpg';
import meta from '../assets/terrain.json';
import { skyGLSL, skyUniforms } from './Sky';
import { detailNoise } from './textures';

/**
 * The Gulf beach (game x) at a game z, traced from the imagery (scripts/terrain.py), held at its ends beyond.
 * Across the border, where there is no imagery, it continues the trend of the coast at the river mouth.
 */
export function coastX(z: number) {
  const c = meta.coast, f = Math.min(c.x.length - 1, Math.max(0, (z - c.z0) / c.dz));
  const i = Math.min(c.x.length - 2, Math.floor(f));
  return c.x[i] + (c.x[i + 1] - c.x[i]) * (f - i);
}
const COAST = new DataTexture(new Float32Array(meta.coast.x), meta.coast.x.length, 1, RedFormat, FloatType);
COAST.needsUpdate = true;

/**
 * Real ground from USGS data (public domain, see scripts/terrain.py):
 * - centre 2 km: lidar heights (dunes), 1 m imagery with 0.3 m imagery over the pad, plus fine detail
 *   near the camera so it still reads as ground from a few metres up;
 * - rings out to 6 km, 35 km and a fog-hidden apron, flat. Rings never overlap, so nothing z-fights.
 * The Gulf is one water surface over all of it (see Ocean).
 */
const [CX, CZ] = meta.centre;
const DETAIL = 7; // m per detail-texture repeat
/** NAIP's pale flats read lilac under the dusk sky; a touch of warmth corrects it. */
const WARM = new Color(1.14, 0.9, 0.64);

/**
 * Square ring in ground coordinates (x east, y north) with UVs spanning `uvSize` metres around the site, as a grid of
 * tiles a kilometre or less across: a few triangles tens of kilometres long lose precision when clipped, and whole
 * ones dropped out of some frames, seen from a camera right up against the hull.
 */
function ring(outer: number, inner: number, uvSize: number) {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(Math.round(outer / 2), Math.round(inner / 2));
  const cell = g / Math.ceil(g / 1000), n = Math.round(outer / cell), h = outer / 2, hole = inner / 2;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = -h + i * cell, y = -h + j * cell;
    pos.push(CX + x, -CZ + y, 0);
    uv.push(x / uvSize + 0.5, y / uvSize + 0.5);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -h + (i + 0.5) * cell, y = -h + (j + 0.5) * cell;
    if (Math.abs(x) < hole && Math.abs(y) < hole) continue;
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** The centre: a grid displaced by the lidar heights. */
function heightGrid(img: HTMLImageElement) {
  const n = meta.height.size;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, n, n).data;
  const g = new PlaneGeometry(meta.mid, meta.mid, n - 1, n - 1);
  const pos = g.attributes.position;
  // PlaneGeometry rows run north to south, as the image does
  for (let i = 0; i < pos.count; i++) pos.setZ(i, px[i * 4] * meta.height.scale);
  g.computeVertexNormals();
  return g;
}

/** Imagery material for the centre: the pad imagery over the mid imagery, and detail that fades with distance. */
function centreMaterial(mid: Texture, pad: Texture, rough: Texture, detail: Texture) {
  const m = new MeshStandardMaterial({ color: WARM, map: mid, roughnessMap: rough, roughness: 1, metalness: 0, envMapIntensity: 0.2 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPad = { value: pad };
    sh.uniforms.uDetail = { value: detail };
    sh.uniforms.uPadScale = { value: meta.mid / meta.pad };
    sh.uniforms.uDetailRepeat = { value: meta.mid / DETAIL };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uPad, uDetail; uniform float uPadScale, uDetailRepeat;')
      .replace('#include <map_fragment>', /* glsl */ `
        vec4 sampledDiffuseColor = texture2D(map, vMapUv);
        vec2 puv = (vMapUv - 0.5) * uPadScale + 0.5;
        vec2 e = smoothstep(0.0, 0.08, puv) * smoothstep(0.0, 0.08, 1.0 - puv);
        sampledDiffuseColor = mix(sampledDiffuseColor, texture2D(uPad, clamp(puv, 0.0, 1.0)), e.x * e.y);
        float near = 1.0 - smoothstep(40.0, 400.0, length(vViewPosition));
        float d = texture2D(uDetail, vMapUv * uDetailRepeat).r * 0.65 + texture2D(uDetail, vMapUv * uDetailRepeat * 0.13).r * 0.35;
        sampledDiffuseColor.rgb *= mix(1.0, 0.8 + 0.4 * d, near * 0.5); // grain finer than the imagery, near the camera
        diffuseColor *= sampledDiffuseColor;`);
  };
  return m;
}

function Ring({ outer, inner, uvSize, map, rough }: { outer: number; inner: number; uvSize: number; map: Texture; rough: Texture }) {
  const geo = useMemo(() => ring(outer, inner, uvSize), [outer, inner, uvSize]);
  return (
    <mesh geometry={geo} rotation={[-Math.PI / 2, 0, 0]}>
      <meshStandardMaterial color={WARM} map={map} roughnessMap={rough} roughness={1} metalness={0} envMapIntensity={0.2} />
    </mesh>
  );
}

/**
 * Beyond the imagery, out to the horizon: the far imagery again, mirrored at its edges, a little below the rings so
 * they cover it. Mirrored, it reads as more of the same coastal plain without seams or streaks (stretching the edge
 * pixels showed as streaks; a plain colour, as a hard edge where the land seemed to stop). The sea over it is the
 * Ocean's, whose shoreline follows the traced coast.
 */
function Apron({ far }: { far: Texture }) {
  const SIZE = 400_000;
  const map = useMemo(() => {
    const t = far.clone();
    t.wrapS = t.wrapT = MirroredRepeatWrapping;
    const rep = SIZE / meta.far;
    t.repeat.setScalar(rep);
    t.offset.set(0.5 - 0.5 * rep + CX / meta.far, 0.5 - 0.5 * rep - CZ / meta.far);
    return t;
  }, [far]);
  return (
    <mesh position={[0, -3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[SIZE, SIZE, 64, 64]} />
      <meshStandardMaterial color={WARM} map={map} roughness={1} metalness={0} envMapIntensity={0.2} />
    </mesh>
  );
}

/**
 * The Gulf: one water surface over all the imagery rings, so the sea has one colour and one sheen everywhere
 * (each ring's photographed water differed, which showed as patches). It shows where the rings' sea masks say
 * there is water and fades out over the surf near the beach so the imagery's breakers show through.
 *
 * Shading: a wind sea of eighteen wave trains, their crests bent so they never line up,, from 90 m swell down to ripples, each dropped once it is shorter
 * than a few pixels (its slope goes into the roughness instead, so the far sea neither shimmers nor turns into a
 * mirror); calmer slicks in places; the sky reflected by Fresnel, murky green Gulf water under it, the sun's
 * glitter, and lines of surf rolling in to the beach.
 */
const OCEAN_GLSL = /* glsl */ `
  uniform float uTime;
  vec3 oceanShade(vec3 wp, float shoreD, float alongZ) {
    vec3 toP = wp - cameraPosition;
    vec3 V = normalize(toP);
    vec2 p = wp.xz;
    vec2 fw = fwidth(p);
    float fp = max(max(fw.x, fw.y), 1e-3); // metres per pixel here
    // slicks: broad, slowly wandering patches where the small waves are damped
    float slick = 0.55 + 0.45 * sin(p.x * 0.0021 + sin(p.y * 0.0013 + 1.7) * 2.4) * sin(p.y * 0.0017 + sin(p.x * 0.0011) * 2.0);
    vec2 q = p + vec2(sin(p.y * 0.011 + 1.3), sin(p.x * 0.013 + 0.4)) * 18.0;
    vec2 slope = vec2(0.0);
    float lost = 0.0, lam = 90.0;
    for (int i = 0; i < 18; i++) {
      float fi = float(i);
      float a = 3.3 + 0.9 * sin(fi * 2.39996);         // around the onshore wind, from the east-south-east
      vec2 dir = vec2(cos(a), sin(a));
      float k = 6.2832 / lam;
      float steep = mix(0.012, 0.06, smoothstep(40.0, 4.0, lam)) * mix(1.0, slick, smoothstep(8.0, 1.0, lam));
      float vis = smoothstep(3.0, 8.0, lam / fp);
      float ph = dot(dir, q + dir.yx * sin(dot(dir.yx, q) * k * 0.21 + fi) * lam * 0.25) * k - uTime * sqrt(9.81 * k) + fi * 1.7;
      slope += dir * cos(ph) * steep * vis;
      lost += steep * steep * 0.5 * (1.0 - vis);
      lam *= 0.78;
    }
    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
    float NV = max(dot(N, -V), 0.02);
    vec3 R = reflect(V, N);
    R.y = abs(R.y) + 0.004;
    float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0);
    vec3 sky = skyColor(normalize(R));
    // the sun's glitter: a Beckmann lobe, widened by the waves too small to draw
    float m2 = 0.0025 + 2.0 * lost;
    vec3 H = normalize(sunDir - V);
    float nh = max(dot(N, H), 1e-3), nh2 = nh * nh;
    float D = exp(-(1.0 - nh2) / (nh2 * m2)) / (3.14159 * m2 * nh2 * nh2);
    vec3 glint = vec3(3.0, 1.6, 0.55) * 5.0 * D * F / (4.0 * NV) * smoothstep(0.0, 0.05, sunDir.y);
    // murky, sediment-green water seen into, lit by the sky
    vec3 body = vec3(0.022, 0.05, 0.045) * (0.6 + 0.4 * slick);
    vec3 col = mix(body, sky, F) + glint;
    // surf: lines of foam rolling in over the last 150 m, broken along their length
    float brk = 0.5 + 0.5 * sin(alongZ * 0.031 + sin(alongZ * 0.0047) * 3.0);
    float roll = sin(shoreD * 0.085 + uTime * 0.9 + sin(alongZ * 0.013) * 1.5);
    float foam = 0.6 * smoothstep(0.7, 0.98, roll) * brk * exp(-shoreD / 60.0) + 0.6 * exp(-shoreD / 12.0);
    foam *= smoothstep(1.5, 6.0, 30.0 / fp);          // too fine to see from far away
    col = mix(col, vec3(0.62, 0.6, 0.6) * (0.5 + 0.5 * sky), clamp(foam, 0.0, 0.85));
    return col;
  }`;

function Ocean({ mask }: { mask: Texture }) {
  const SIZE = 400_000; // as far as the apron: no edge between them at the horizon
  const uTime = useMemo(() => ({ value: 0 }), []);
  useFrame(({ clock }) => { uTime.value = clock.elapsedTime; });
  const mat = useMemo(() => {
    const m = new MeshStandardMaterial({ color: new Color(0.012, 0.04, 0.05), roughness: 0.2, metalness: 0, transparent: true });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, skyUniforms(), {
        uTime, uMid: { value: mask }, uCoast: { value: COAST }, uCoastZ: { value: new Vector2(meta.coast.z0, meta.coast.dz) },
        uSite: { value: new Vector2(CX, CZ) }, uMidSize: { value: meta.mid },
        uShore: { value: new Vector2(meta.shore.x, meta.shore.slope) },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWorld; uniform sampler2D uMid, uCoast; uniform vec2 uSite, uShore, uCoastZ; uniform float uMidSize;
          float seaIn(sampler2D t, vec2 d, float size) {
            return clamp((1.0 - texture2D(t, vec2(d.x, -d.y) / size + 0.5).g) / 0.62, 0.0, 1.0);
          }
          float coastX(float z) {
            int n = textureSize(uCoast, 0).x;
            float f = clamp((z - uCoastZ.x) / uCoastZ.y, 0.0, float(n - 1));
            int i = min(int(f), n - 2);
            return mix(texelFetch(uCoast, ivec2(i, 0), 0).r, texelFetch(uCoast, ivec2(i + 1, 0), 0).r, f - float(i));
          }
          ${skyGLSL(true)}
          ${OCEAN_GLSL}`)
        // the ground imagery lies 0.3 m below: far away that is too little depth to keep it from showing through
        .replace('#include <logdepthbuf_fragment>', '#include <logdepthbuf_fragment>\n#ifdef USE_LOGARITHMIC_DEPTH_BUFFER\n gl_FragDepth -= 4e-5;\n#endif')
        .replace('#include <alphamap_fragment>', /* glsl */ `
          vec2 d = vWorld.xz - uSite;
          float a = max(abs(d.x), abs(d.y));
          // the Gulf: east of the traced beach; in the centre, the lidar shoreline and the water the imagery shows
          float shoreD = vWorld.x - coastX(vWorld.z);
          float sea = smoothstep(0.0, 18.0, shoreD);
          if (a < uMidSize * 0.5) {
            float past = vWorld.x - (uShore.x + uShore.y * vWorld.z);
            float inside = smoothstep(uMidSize * 0.5, uMidSize * 0.5 - 150.0, a);
            sea = mix(sea, seaIn(uMid, d, uMidSize) * smoothstep(0.0, 18.0, past), inside);
            shoreD = mix(shoreD, past, inside);
          }
          if (sea < 0.02) discard;
          diffuseColor.a = smoothstep(0.2, 0.95, sea);`)
        .replace('#include <opaque_fragment>', 'outgoingLight = oceanShade(vWorld, max(shoreD, 0.0), vWorld.z);\n#include <opaque_fragment>');
    };
    return m;
  }, [mask, uTime]);
  return (
    <mesh material={mat} position={[0, 0.3, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
      <planeGeometry args={[SIZE, SIZE, 64, 64]} />
    </mesh>
  );
}

export function Terrain() {
  const tex = useTexture([padUrl, midUrl, nearUrl, farUrl, midRoughUrl, nearRoughUrl, farRoughUrl, heightUrl]);
  const [pad, mid, near, far, midRough, nearRough, farRough, height] = tex;
  useMemo(() => {
    for (const t of [pad, mid, near, far]) t.colorSpace = SRGBColorSpace;
    for (const t of tex) { t.wrapS = t.wrapT = ClampToEdgeWrapping; t.anisotropy = 8; }
  }, [tex]); // eslint-disable-line react-hooks/exhaustive-deps
  const detail = useMemo(detailNoise, []);
  const grid = useMemo(() => heightGrid(height.image as HTMLImageElement), [height]);
  const material = useMemo(() => centreMaterial(mid, pad, midRough, detail), [mid, pad, midRough, detail]);
  return (
    <group>
      {/* the centre receives shadows: the Ship's and the tower's fall on it near the pad */}
      <mesh geometry={grid} material={material} position={[CX, 0, CZ]} rotation={[-Math.PI / 2, 0, 0]} />
      <Ring outer={meta.near} inner={meta.mid} uvSize={meta.near} map={near} rough={nearRough} />
      <Ring outer={meta.far} inner={meta.near} uvSize={meta.far} map={far} rough={farRough} />
      <Apron far={far} />
      <Ocean mask={midRough} />
    </group>
  );
}
