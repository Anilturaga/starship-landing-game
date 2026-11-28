import { useEffect, useRef } from 'react';
import { FLIP_ALT, SPUN, START } from '../../sim/constants';
import type { Rule } from '../../sim/guidance';
import { basePos, pinPos, tiltDeg } from '../../sim/outcome';
import type { Simulation } from '../../sim/simulation';
import { ARM_TOP } from '../../sim/world';

/**
 * The pictures the statechart is drawn with: a glyph for each state, a meter for what a transition waits for,
 * the catch window, and the instruments the machine's other regions are shown as.
 */

/** 'armsOverLimit' → 'arms over limit'. */
export const words = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** How close the flight is to a guard's threshold: `now` moving from `from` toward `at`. */
interface Reading { name: string; now: number; at: number; from: number; unit: string; warn?: boolean }
const alt = (s: Simulation) => basePos(s.ship).y;
const aboveArms = (s: Simulation) => pinPos(s.ship).y - ARM_TOP;
/** What each guard waits for: a reading where there is one, else in words. */
export const GUARDS: Record<string, { says: string; read?: (s: Simulation) => Reading }> = {
  low: { says: 'low enough', read: (s) => ({ name: 'alt', now: alt(s), at: FLIP_ALT + 60, from: START.pos[1], unit: 'm' }) },
  spun: { says: 'spun up', read: (s) => ({ name: 'spin-up', now: s.ship.spool * 100, at: SPUN * 100, from: 0, unit: '%' }) },
  nearlyUpright: { says: 'upright', read: (s) => ({ name: 'tilt', now: tiltDeg(s.ship), at: 20, from: 90, unit: '°' }) },
  tippedOver: { says: 'tipped over', read: (s) => ({ name: 'tilt', now: tiltDeg(s.ship), at: 60, from: 0, unit: '°', warn: true }) },
  closeArms: { says: 'arms in reach', read: (s) => ({ name: 'to arms', now: aboveArms(s), at: 30, from: 300, unit: 'm' }) },
  holdArms: { says: 'level with arms', read: (s) => ({ name: 'to arms', now: aboveArms(s), at: 0.2, from: 30, unit: 'm' }) },
  leftArms: { says: 'left the arms' },
};
export const says = (g: string) => GUARDS[g]?.says ?? words(g);
export const METER = { width: 132, height: 34 };

const num = (v: number, unit: string) => (unit === 'm' && Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(2)} km` : `${v.toFixed(Math.abs(v) < 10 && unit === 'm' ? 1 : 0)}${unit === '°' || unit === '%' ? unit : ` ${unit}`}`);

/** A guard's reading: where it is, its threshold, and a bar filling as it nears it. */
export function Meter({ r }: { r: Reading }) {
  const f = clamp01((r.from - r.now) / (r.from - r.at));
  return (
    <div className={`meter${r.warn ? ' warn' : ''}${f >= 1 ? ' met' : ''}`}>
      <div><span>{r.name}</span> <b>{num(r.now, r.unit)}</b> <i>→ {num(r.at, r.unit)}</i></div>
      <div className="bar"><div style={{ width: `${(f * 100).toFixed(1)}%` }} /></div>
    </div>
  );
}

// glyphs, 24×24: the Ship (nose up at 0°), the arms, the ground, the sea
const Ship = ({ deg = 0, flame = false, y = 0 }) => (
  <g transform={`translate(0 ${y}) rotate(${deg} 12 12)`}>
    <rect className="hull" x="9.6" y="3" width="4.8" height="15" rx="2.4" />
    {flame && <path className="fl" d="M10.4 18.5 L12 23 L13.6 18.5Z" />}
  </g>
);
const Arms = ({ gap, y = 15 }: { gap: number; y?: number }) => (
  <path className="arm" d={`M1 ${y}H${12 - gap}M${12 + gap} ${y}H23`} />
);
const Waves = () => <path className="sea" d="M1 17q2.75-3 5.5 0t5.5 0 5.5 0 5.5 0M1 21q2.75-3 5.5 0t5.5 0 5.5 0 5.5 0" />;
const GLYPHS: Record<string, React.ReactNode> = {
  belly: <Ship deg={90} />, glide: <Ship deg={90} />, light: <Ship deg={90} flame />, flip: <Ship deg={40} flame />,
  descend: <Ship flame />, approach: <><Ship flame y={-3} /><Arms gap={8} y={20} /></>,
  closing: <><Ship /><Arms gap={5} /></>, holding: <><Ship /><Arms gap={2.4} /></>, caught: <><Ship /><Arms gap={2.4} /></>,
  ground: <><Ship y={-2} /><path className="arm" d="M1 21.5H23" /></>,
  ocean: <Waves />, splashdown: <Waves />, impact: <Waves />,
  crash: <path className="burst" d="M12 2l2.2 6.3 6.6-1.8-4.2 5.3 4.2 5.4-6.6-1.9L12 21.6l-2.2-6.3-6.6 1.9 4.2-5.4-4.2-5.3 6.6 1.8z" />,
  tower: <path className="arm" d="M7 22V2M7 9H20M7 14H20" />,
  clear: <><path className="arm" d="M1 20H23" /><path className="burst" d="M9 8l6 6M15 8l-6 6" /></>,
};
/** The glyph of a state, or of the way the flight ended it belongs to (crash ▸ tower ▸ mast is a crash). */
export function Glyph({ k, end }: { k: string; end?: string }) {
  const g = GLYPHS[k] ?? (end ? GLYPHS[end] : undefined);
  return g ? <svg className="gl" viewBox="0 0 24 24" aria-hidden="true">{g}</svg> : null;
}

/**
 * Dark cockpit: the machine's other regions show only when they need attention. The engines and their feed,
 * when an engine is out or the tanks are dry; the flight computer's target, when it has given up on the catch.
 */
export function Alerts({ sim, feed, target }: { sim: Simulation; feed: string; target: string }) {
  const items: { cls: string; glyph: React.ReactNode; title: string; why: string }[] = [];
  if (feed !== 'nominal') {
    const out = feed === 'starved' ? 3 : 1;
    items.push({
      cls: feed === 'starved' ? 'bad' : 'warn', title: feed === 'starved' ? 'tanks dry' : 'engine out',
      why: feed === 'starved' ? 'No propellant: every engine has shut down.' : 'Tanks nearly empty: the header tanks feed two engines.',
      glyph: (
        <svg className="gl" viewBox="-12 -12 24 24" aria-hidden="true">
          {[0, 1, 2].map((i) => { const a = ((i * 120 + 90) * Math.PI) / 180; return <circle key={i} cx={Math.cos(a) * 6} cy={Math.sin(a) * 6} r="4" className={i >= 3 - out ? 'dead' : 'live'} />; })}
        </svg>
      ),
    });
  }
  if (target !== 'tower') items.push({ cls: 'bad', glyph: <Glyph k={target} />, title: `abort: ${target}`, why: sim.guide.abort?.why ?? '' });
  if (!items.length) return null;
  return (
    <div className="alerts" role="status">
      {items.map((a) => <span key={a.title} className={a.cls} title={a.why}>{a.glyph}{a.title}</span>)}
    </div>
  );
}

/** The computer's rules, as the strip marks them when it switches to one. */
const RULE: Record<Rule, string> = {
  turn: 'turn', stretch: 'stretch', shorten: 'shorten', climbing: 'cut', waiting: 'wait', brake: 'brake', min: 'min thrust',
  profile: 'profile', creep: 'creep', hover: 'hover', corridor: 'stay above', ocean: 'to the sea',
};
/** One reading of the strip: sim time (s), the throttle cue and yours (0..1), how far the stick is from its cue, the rule. */
interface Sample { t: number; cue: number; thr: number; off: number; rule: Rule | null }
const SPAN = 12; // s shown
const traces = new WeakMap<Simulation, Sample[]>();

/**
 * You against the cue, the last 12 seconds rolling left: the computer's throttle cue dashed green, your throttle
 * white, the gap amber; below, how far your stick is from its cue (the green band is on it). A tick marks each
 * time the computer switched rules. The computer reads the Ship, not your controls, so this is where you see it
 * answer what you did. Cadet's computer flies the throttle itself, so there it shows the stick only.
 */
export function Trace({ sim }: { sim: Simulation }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const g = sim.guide, s = sim.ship, own = !sim.mode.autoThrottle;
  const log = traces.get(sim) ?? traces.set(sim, []).get(sim)!;
  if (sim.guided && g.stick && (!log.length || s.t > log[log.length - 1].t)) {
    log.push({ t: s.t, cue: g.throttle ?? 0, thr: s.thr, off: Math.hypot(g.stick.x - s.inp.x, g.stick.y - s.inp.y), rule: g.rule });
    while (log[0].t < s.t - SPAN - 1) log.shift();
  }
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
    if (cv.width !== Math.round(r.width * d) || cv.height !== Math.round(r.height * d)) { cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); }
    const c = cv.getContext('2d')!;
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, r.width, r.height);
    const L = 40, R = r.width - 8, x = (t: number) => L + ((t - (s.t - SPAN)) / SPAN) * (R - L);
    const lh = (r.height - 14) / (own ? 2 : 1) - 8; // lanes share the strip's height
    const lanes = own ? [{ y: 12, h: lh, name: 'THR' }, { y: 20 + lh, h: lh, name: 'STICK' }] : [{ y: 12, h: lh, name: 'STICK' }];
    const [thr, stick] = own ? lanes : [null, lanes[0]];
    const yT = (v: number) => thr!.y + thr!.h * (1 - v), yS = (v: number) => stick.y + stick.h * (1 - Math.min(1, v / 1.2));
    c.font = '600 10px "Barlow Condensed", sans-serif'; c.textBaseline = 'middle';
    for (const l of lanes) {
      c.fillStyle = 'rgba(243,245,247,0.55)'; c.textAlign = 'left'; c.fillText(l.name, 8, l.y + l.h / 2);
      c.strokeStyle = 'rgba(243,245,247,0.14)'; c.lineWidth = 1; c.beginPath(); c.moveTo(L, l.y + l.h + 0.5); c.lineTo(R, l.y + l.h + 0.5); c.stroke();
    }
    const pts = log.filter((p) => p.t >= s.t - SPAN);
    if (pts.length < 2) return;
    // the computer switching rules: a tick across the lanes, named
    c.font = '500 10.5px Barlow, sans-serif';
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].rule === pts[i - 1].rule || !pts[i].rule) continue;
      const xx = x(pts[i].t);
      c.strokeStyle = 'rgba(159,228,255,0.5)'; c.beginPath(); c.moveTo(xx, 4); c.lineTo(xx, lanes[lanes.length - 1].y + lh); c.stroke();
      c.fillStyle = '#9fe4ff'; c.textAlign = 'left'; c.fillText(RULE[pts[i].rule!], xx + 3, 5);
    }
    const path = (f: (p: Sample) => number, y: (v: number) => number) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(x(p.t), y(f(p))) : c.moveTo(x(p.t), y(f(p))))); };
    const gap = (top: (p: Sample) => number, bottom: (p: Sample) => number) => {
      c.fillStyle = 'rgba(255,178,74,0.35)'; c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(x(p.t), top(p)) : c.moveTo(x(p.t), top(p))));
      for (let i = pts.length - 1; i >= 0; i--) c.lineTo(x(pts[i].t), bottom(pts[i]));
      c.fill();
    };
    if (thr) {
      gap((p) => yT(p.cue), (p) => yT(p.thr));
      path((p) => p.cue, yT); c.strokeStyle = '#86e3a8'; c.lineWidth = 1.6; c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]);
      path((p) => p.thr, yT); c.strokeStyle = '#f3f5f7'; c.lineWidth = 1.4; c.stroke();
    }
    c.fillStyle = 'rgba(134,227,168,0.12)'; c.fillRect(L, yS(0.18), R - L, yS(0) - yS(0.18));
    gap((p) => yS(p.off), () => yS(0));
    path((p) => p.off, yS); c.strokeStyle = '#f3f5f7'; c.lineWidth = 1.4; c.stroke();
  });
  if (!sim.guided) return null;
  return <canvas ref={ref} className={`trace${own ? '' : ' one'}`} aria-label="Your controls against the flight computer's cue, the last 12 seconds" role="img" />;
}
