import { advance, Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { DirectionalLight, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import '../src/ui/styles.css';
import './film.css';
import { ARM_Y, CATCH } from '../src/sim/constants';
import { initPhysics } from '../src/sim/world';
import { Effects } from '../src/scene/Effects';
import { Ship } from '../src/scene/Ship';
import { HAZE_DENSITY, Sky, SUN_DIR } from '../src/scene/Sky';
import { World } from '../src/scene/World';
import { useGame } from '../src/state/store';
import Inspector from '../src/ui/inspector/Inspector';
import { Hud } from '../src/ui/Hud';
import { EndCard } from '../src/ui/EndCard';
import { Controls as GameControls } from '../src/ui/Controls';
import { CameraRig } from '../src/scene/CameraRig';
import { view } from '../src/state/view';
import { createFlight, type Slip } from './pilot';

/**
 * The film's render page: the game's own scene and statechart, drawn one frame at a time on request, so a slow
 * (software) renderer still gives smooth video. window.film.frame(spec) steps the flight to spec.t, places the
 * camera, draws the overlays and renders.
 */

// the inspector times its glow with performance.now(): give it the film's clock
const realNow = performance.now.bind(performance);
let vnow: number | null = null;
performance.now = () => vnow ?? realNow();

const EXPOSURE = 0.45;
const SHADOW_HALF = 70, SHADOW_RES = 2048, TEXEL = (2 * SHADOW_HALF) / SHADOW_RES;
const fromLight = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), SUN_DIR);
const toLight = fromLight.clone().invert();
const snapped = new Vector3();
function Sun() {
  const ref = useRef<DirectionalLight>(null);
  useFrame(() => {
    const s = useGame.getState().sim.ship, l = ref.current!;
    snapped.copy(s.pos).applyQuaternion(toLight);
    snapped.x = Math.round(snapped.x / TEXEL) * TEXEL;
    snapped.y = Math.round(snapped.y / TEXEL) * TEXEL;
    snapped.applyQuaternion(fromLight);
    l.position.copy(snapped).addScaledVector(SUN_DIR, 900);
    l.target.position.copy(snapped);
    l.target.updateMatrixWorld();
  });
  return (
    <directionalLight ref={ref} color={0xffa463} intensity={2.4 / EXPOSURE} castShadow shadow-mapSize={[SHADOW_RES, SHADOW_RES]}
      shadow-bias={-0.0003} shadow-normalBias={0.04} shadow-camera-left={-SHADOW_HALF} shadow-camera-right={SHADOW_HALF}
      shadow-camera-top={SHADOW_HALF} shadow-camera-bottom={-SHADOW_HALF} shadow-camera-near={1} shadow-camera-far={2000} />
  );
}

// ---- cameras: where the camera is for a shot, from the Ship's state and the shot's progress u (0..1)
type V3 = [number, number, number];
export type Cam =
  | { kind: 'below'; d0: number; d1: number; side: V3; fov: number }
  | { kind: 'orbit'; yaw0: number; yaw1: number; pitch0: number; pitch1: number; d0: number; d1: number; fov: number; toTower?: number; lift?: number }
  | { kind: 'hull'; pos: V3; look: V3; up: V3; fov: number }
  | { kind: 'fixed'; pos: V3; look?: V3; lookShip?: number; fov0: number; fov1: number; tilt?: number; shake?: number }
  | { kind: 'rel'; up: number; side: number; back?: number; drop: number; toTower: number; fov: number }
  | { kind: 'explicit'; pos: V3; look: V3; fov: number; roll?: number };
const camState = { cam: null as Cam | null, u: 0 };
const TOWER_TOP = new Vector3(CATCH.x, ARM_Y, CATCH.z);
const ease = (u: number) => u * u * (3 - 2 * u);
const tmp = { a: new Vector3(), b: new Vector3(), c: new Vector3(), q: new Quaternion() };

function FilmCamera() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  useFrame(() => {
    const c = camState.cam, u = camState.u, s = useGame.getState().sim.ship;
    if (!c) return;
    let fov = 50;
    camera.up.set(0, 1, 0);
    if (c.kind === 'below') {
      // under the falling Ship, looking up at its belly; its long axis across the screen
      const d = c.d0 + (c.d1 - c.d0) * u * u;
      camera.position.copy(s.pos).add(tmp.a.set(c.side[0], -d, c.side[2]));
      const axis = tmp.b.set(0, 1, 0).applyQuaternion(s.q);
      camera.up.copy(tmp.c.crossVectors(axis, new Vector3(0, 1, 0)).normalize());
      camera.lookAt(s.pos);
      fov = c.fov;
    } else if (c.kind === 'orbit') {
      const e = ease(u), yaw = c.yaw0 + (c.yaw1 - c.yaw0) * e, pitch = c.pitch0 + (c.pitch1 - c.pitch0) * e, d = c.d0 + (c.d1 - c.d0) * e;
      camera.position.set(s.pos.x + Math.sin(yaw) * Math.cos(pitch) * d, s.pos.y + Math.sin(pitch) * d, s.pos.z + Math.cos(yaw) * Math.cos(pitch) * d);
      const look = tmp.a.copy(s.pos).add(tmp.c.set(0, c.lift ?? 0, 0));
      if (c.toTower) look.lerp(TOWER_TOP, c.toTower);
      camera.lookAt(look);
      fov = c.fov;
    } else if (c.kind === 'hull') {
      camera.position.set(...c.pos).applyQuaternion(s.q).add(s.pos);
      camera.up.set(...c.up).applyQuaternion(s.q);
      camera.lookAt(tmp.a.set(...c.look).applyQuaternion(s.q).add(s.pos));
      fov = c.fov;
    } else if (c.kind === 'explicit') {
      camera.position.set(...c.pos);
      camera.lookAt(tmp.a.set(...c.look));
      if (c.roll) camera.rotateZ(c.roll);
      fov = c.fov;
    } else if (c.kind === 'rel') {
      // riding beside the Ship on the tower's side, looking down past it toward the tower
      const dir = tmp.b.set(TOWER_TOP.x - s.pos.x, 0, TOWER_TOP.z - s.pos.z).normalize();
      camera.position.copy(s.pos).addScaledVector(dir, c.side).add(tmp.c.set(0, c.up, 0)).addScaledVector(dir, -(c.back ?? 0));
      camera.lookAt(tmp.a.copy(s.pos).add(tmp.c.set(0, -c.drop, 0)).lerp(TOWER_TOP, c.toTower));
      fov = c.fov;
    } else {
      camera.position.set(...c.pos);
      const look = c.look ? tmp.a.set(...c.look) : tmp.a.copy(s.pos);
      if (c.look && c.lookShip) look.lerp(s.pos, c.lookShip);
      camera.lookAt(look);
      if (c.tilt) camera.rotateX(c.tilt * ease(u));
      fov = c.fov0 + (c.fov1 - c.fov0) * u;
    }
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  });
  return null;
}

/** Shares the camera with the HUD, as the game's ViewProbe does (without the sound). */
function ViewProbe() {
  useFrame(({ camera, scene }) => {
    Object.assign(window, { scene, camera });
    const c = view.cam, e = camera.matrixWorld.elements;
    c.right.set(e[0], e[1], e[2]).normalize();
    c.up.set(e[4], e[5], e[6]).normalize();
    c.fwd.set(-e[8], 0, -e[10]);
    if (c.fwd.lengthSq() < 1e-6) c.fwd.set(c.up.x, 0, c.up.z);
    c.fwd.normalize();
  });
  return null;
}

// ---- the page: the game's own scene, HUD, controls and inspector, in a phone-shaped box
export interface Spec {
  t: number; clock: number;
  /** Height of the phone's screen (CSS px): 768 fills the video; 600 keeps the UI above the platforms' captions. */
  phone: number;
  /** The game's HUD and controls on screen; the inspector open at this height (fraction of the screen). */
  ui?: boolean; insp?: number | null;
  /** The game's own chase camera instead of a film camera. */
  rig?: boolean; cam?: Cam; u?: number;
  thumbs?: Hands | null;
  /** The game's end card over the scene, as the flight ends. */
  end?: boolean;
}
/** Thumbs on the controls; the right one can travel to the statechart button (chip 0..1) and press it. */
interface Hands { stick: boolean; thr: boolean; chip?: number; press?: number }
let flight: ReturnType<typeof createFlight> | null = null;
let slipUsed: Slip;
let setSpec: (s: Spec) => void = () => {};

function Thumbs({ on }: { on: Hands }) {
  // soft fingertips where the thumbs are: on the stick's knob, and on the throttle at the level it is set to
  const k = document.querySelector('.game .knob')?.getBoundingClientRect();
  const th = document.querySelector('.game .thr')?.getBoundingClientRect();
  const chip = document.querySelector('.game [aria-label="State machines"]')?.getBoundingClientRect();
  const s = useGame.getState().sim.ship;
  const c = on.chip ?? 0, ease = c * c * (3 - 2 * c);
  let tx = th ? th.left + th.width / 2 : 0, ty = th ? th.bottom - 3 - (th.height - 6) * s.thr + 10 : 0;
  if (chip && c > 0) { tx += (chip.left + chip.width / 2 + 4 - tx) * ease; ty += (chip.top + chip.height / 2 + 6 - ty) * ease; }
  return (
    <>
      {on.stick && k && <i className="thumb" style={{ left: k.left + k.width / 2 + 5, top: k.top + k.height / 2 + 8 }} />}
      {on.thr && th && <i className="thumb" style={{ left: tx, top: ty, transform: `scale(${1 - 0.2 * (on.press ?? 0)})` }} />}
    </>
  );
}

function Page() {
  const [spec, set] = useState<Spec | null>(null);
  useEffect(() => { setSpec = set; }, []);
  const insp = spec?.insp ?? null;
  return (
    <div className="phone" style={{ height: spec?.phone ?? 768, ['--insp-h' as string]: insp ? `${insp * 100}%` : undefined }}>
      <div className={`game${insp ? ' split' : ''}`} style={insp ? undefined : ({ ['--inset-b' as string]: '150px' } as React.CSSProperties)}>
        <div className="stage">
          <Canvas frameloop="never" shadows dpr={window.devicePixelRatio} gl={{ antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: true, toneMappingExposure: EXPOSURE }}
            camera={{ fov: 50, near: 0.05, far: 80000, position: [600, 2600, -100] }}>
            <fogExp2 attach="fog" args={[0xffffff, HAZE_DENSITY]} />
            <Sky />
            <Sun />
            <hemisphereLight args={[0x9796a6, 0x4a3a2c, 0.26 / EXPOSURE]} />
            <Suspense fallback={null}><World /></Suspense>
            <Ship />
            <Effects />
            {spec?.rig ? <CameraRig /> : <FilmCamera />}
            <ViewProbe />
          </Canvas>
        </div>
        {spec?.ui && <Hud />}
        {spec?.ui && <GameControls />}
        {spec?.end && <EndCard />}
      </div>
      {insp && <Inspector />}
      {spec?.thumbs && <Thumbs on={spec.thumbs} />}
    </div>
  );
}

// the Ship's pose one physics step back, so a frame between two steps can show the Ship where it was at that time
const before = { t: -1, pos: new Vector3(), q: new Quaternion() };
function seek(t: number) {
  if (!flight || t < flight.sim.ship.t - 0.02) {
    flight?.sim.dispose();
    flight = createFlight(slipUsed);
    useGame.setState({ sim: flight.sim, screen: 'flying' });
    before.t = -1;
  }
  while (!flight.sim.outcome && flight.sim.ship.t < t - 1e-6) {
    const s = flight.sim.ship;
    before.t = s.t; before.pos.copy(s.pos); before.q.copy(s.q);
    flight.step();
  }
}

/**
 * Draw with the Ship's pose at exactly t: between the step before and the step after, not snapped to the step after.
 * The physics steps at 120 Hz; frames at other times (motion-blur sub-frames, slow motion) otherwise jitter.
 */
function atTime(t: number, draw: () => void) {
  const s = flight!.sim.ship;
  const span = s.t - before.t, a = (t - before.t) / span;
  if (before.t < 0 || flight!.sim.outcome || !(span > 0) || a >= 1 - 1e-6 || a < 0) return draw();
  const pos = s.pos.clone(), q = s.q.clone();
  s.pos.lerpVectors(before.pos, pos, a);
  s.q.slerpQuaternions(before.q, q, a);
  try { draw(); } finally { s.pos.copy(pos); s.q.copy(q); }
}

const film = {
  async init(slip: Slip) {
    await initPhysics();
    slipUsed = slip;
    flight = null;
    seek(0);
  },
  /** The flight's timeline, sampled every `dt` s: for planning the shots. */
  probe(dt = 0.25, until = 90) {
    seek(0);
    const out = [];
    const f = flight!;
    while (!f.sim.outcome && f.sim.ship.t < until) {
      const next = f.sim.ship.t + dt;
      while (!f.sim.outcome && f.sim.ship.t < next - 1e-6) f.step();
      const s = f.sim.ship;
      out.push({ ...f.frame(), y: s.pos.y, pos: s.pos.toArray(), q: s.q.toArray(), vel: s.vel.toArray(), spool: s.spool, arms: [...f.sim.world.arms.face], outcome: f.sim.outcome?.cause ?? null, sx: s.inp.x, sy: s.inp.y });
    }
    seek(0);
    return out;
  },
  frame(spec: Spec) {
    vnow = spec.clock * 1000;
    seek(spec.t);
    camState.cam = spec.cam ?? null;
    camState.u = spec.u ?? 0;
    useGame.setState({ outcome: spec.end ? flight!.sim.outcome : null });
    atTime(spec.t, () => {
      flushSync(() => setSpec(spec));
      advance(spec.clock);
    });
    return { t: flight!.sim.ship.t, outcome: flight!.sim.outcome?.cause ?? null };
  },
};
/** CSS transitions and animations, run on the film's clock: each new one starts at 0, then moves on `dt` ms a frame. */
const played = new WeakMap<Animation, number>();
Object.assign(film, {
  tick(dt: number) {
    for (const a of document.getAnimations()) {
      const at = played.has(a) ? played.get(a)! + dt : 0;
      played.set(a, at);
      a.pause();
      a.currentTime = at;
    }
  },
  /** The camera as drawn: position, forward and up (world), vertical fov. */
  cam() {
    const c = (window as unknown as { camera: PerspectiveCamera }).camera, e = c.matrixWorld.elements;
    return { pos: c.position.toArray(), fwd: [-e[8], -e[9], -e[10]], up: [e[4], e[5], e[6]], fov: c.fov };
  },
  /** Where the stick's knob should be pressed for the Ship's stick input (CSS px), for a real pointer. */
  stickAt() {
    const r = document.querySelector('.game .stick')?.getBoundingClientRect();
    if (!r) return null;
    const s = useGame.getState().sim.ship;
    return { x: r.left + r.width / 2 + (s.inp.x * r.width) / 2.4, y: r.top + r.height / 2 - (s.inp.y * r.height) / 2.4 };
  },
});
Object.assign(window, { film, game: useGame });

createRoot(document.getElementById('root')!).render(<Page />);
