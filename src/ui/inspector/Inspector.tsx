import { X } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnyActorRef } from 'xstate';
import { flightMachine } from '../../sim/flight';
import type { Simulation } from '../../sim/simulation';
import { useGame } from '../../state/store';
import { useTicker } from '../useTicker';
import { arrowOf, fitZoom, pathOf, view as layout, type SNode, type View, type VEdge, type VNode } from './graph';
import { Alerts, Glyph, GUARDS, Meter, METER, says, Trace, words } from './parts';

/**
 * The flight's statechart, live, for a player who is busy flying: it follows the flight by itself. The states the
 * flight is in are open and everything else is folded; the chart is framed on where the flight is. Arrows out of
 * the current state show how close their condition is, an arrow glows as its transition is taken, and the
 * machine's other regions show above the chart only when they need attention. Below it, the flight computer's cue
 * against what you did, the last 12 seconds, marked where it switched rules. Listens to the actor through XState's inspection API
 * only while open, so a closed inspector costs the simulation nothing.
 */

const ROOT = flightMachine.root as SNode;
/** Below this zoom the text is too small to read: the chart is framed on the current state instead. */
const MIN_ZOOM = 0.8;
const GLOW_MS = 1500;

/** Transitions taken, newest first, to light their arrows. */
const taken = new WeakMap<AnyActorRef, { at: number; source: SNode; target: SNode }[]>();
function watch(actor: AnyActorRef) {
  const log = taken.get(actor) ?? [];
  taken.set(actor, log);
  return actor.system.inspect((ev) => {
    if (ev.actorRef !== actor || ev.type !== '@xstate.microstep') return;
    for (const t of ev._transitions) for (const target of t.target ?? []) log.unshift({ at: performance.now(), source: t.source, target });
    log.length = Math.min(log.length, 12);
  });
}

/** Every active state's path ('airborne', 'airborne.phase', …). */
function activeSet(value: unknown, at = '', out = new Set<string>()) {
  if (typeof value === 'string') out.add(at + value);
  else for (const [k, v] of Object.entries(value as object)) { out.add(at + k); activeSet(v, `${at}${k}.`, out); }
  return out;
}

/** The way the flight ended a state belongs to ('crash' for crash.tower.mast), for its colour and glyph. */
const endOf = (n: SNode) => (n.path.length && n.path[0] !== 'airborne' ? n.path[0] : undefined);
/** Whether a state is on the chart rather than in an instrument: not inside a parallel state's other regions. */
const charted = (path: string) => path.split('.').every((k, i, ks) => {
  const parent = ks.slice(0, i).reduce((n, j) => n.states[j] as SNode, ROOT);
  return parent.type !== 'parallel' || Object.keys(parent.states)[0] === k;
});

/** A right-angled arrow along ELK's route, with rounded corners. */
function route(p: { x: number; y: number }[], r = 7) {
  let d = `M${p[0].x},${p[0].y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1], b = p[i], c = p[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y) || 1, l2 = Math.hypot(c.x - b.x, c.y - b.y) || 1;
    const k = Math.min(r, l1 / 2, l2 / 2);
    d += ` L${b.x - ((b.x - a.x) / l1) * k},${b.y - ((b.y - a.y) / l1) * k} Q${b.x},${b.y} ${b.x + ((c.x - b.x) / l2) * k},${b.y + ((c.y - b.y) / l2) * k}`;
  }
  return `${d} L${p[p.length - 1].x},${p[p.length - 1].y}`;
}

function State({ n, on }: { n: VNode; on: boolean }) {
  const style = { left: n.x, top: n.y, width: n.w, height: n.h };
  if (n.kind === 'init') return <div className="sx init" style={style} />;
  const k = n.state!.key, end = endOf(n.state!);
  if (n.kind === 'box') return <div className={`sx box${on ? ' on' : ''}${n.state!.parent ? '' : ' root'}`} style={style}>{n.state!.parent && <span className="ttl">{words(k)}</span>}</div>;
  return (
    <div className={`sx ${n.kind}${on ? ' on' : ''}${end ? ` end ${end}` : ''}`} style={style}>
      <Glyph k={k} end={end} /><span className="nm">{words(k)}</span>
    </div>
  );
}

function Label({ e, sim, hot }: { e: VEdge; sim: Simulation; hot: boolean }) {
  return (
    <div className={`elab${e.live ? ' live' : ''}${hot ? ' hot' : ''}`} style={{ left: e.lx, top: e.ly }}>
      {e.guards.map((g) => {
        const read = e.live && GUARDS[g]?.read;
        return read ? <Meter key={g} r={read(sim)} /> : <div key={g}>{says(g)}</div>;
      })}
    </div>
  );
}

function Chart({ sim, active }: { sim: Simulation; active: Set<string> }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  // lay out again when the flight moves to another state of the chart, or the panel really changes size
  const sw = Math.round(size.w / 40) * 40, sh = Math.round(size.h / 40) * 40;
  const key = [...active].filter(charted).join();
  const [v, setV] = useState<View | null>(null);
  useEffect(() => {
    if (!sw || !sh) return;
    let current = true;
    const sizes = {
      state: (n: SNode) => {
        const w = 50 + words(n.key).length * 7.4;
        return n.type === 'compound' ? { width: w + 8, height: 44 } : { width: w, height: 40 };
      },
      label: (guards: string[], live: boolean) => {
        const meters = live ? guards.filter((g) => GUARDS[g]?.read).length : 0;
        const text = guards.length - meters;
        return { width: Math.max(meters ? METER.width : 0, ...guards.map((g) => says(g).length * 6.4 + 12)), height: meters * (METER.height + 2) + text * 16 };
      },
    };
    layout(ROOT, active, sizes, sw, sh).then((x) => current && setV(x));
    return () => { current = false; };
  }, [key, sw, sh]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!v) return <div className="chart" ref={box}><span className="wait">laying out…</span></div>;
  // framed whole when it reads; else at the smallest readable zoom, on the current state, what its arrows wait for
  // as much of them as fits, the current state always
  const fit = fitZoom(v, size.w, size.h);
  let z = fit, cx = v.w / 2, cy = v.h / 2;
  const cur = v.nodes.find((n) => n.state && n.kind !== 'box' && active.has(pathOf(n.state)));
  if (fit < MIN_ZOOM && cur) {
    z = MIN_ZOOM;
    const hw = size.w / 2 / z, hh = size.h / 2 / z, m = 12;
    const near = [cur, ...v.edges.filter((e) => e.live && e.guards.length).map((e) => ({ x: e.lx, y: e.ly, w: METER.width, h: METER.height }))];
    const x0 = Math.min(...near.map((r) => r.x)), x1 = Math.max(...near.map((r) => r.x + r.w));
    const y0 = Math.min(...near.map((r) => r.y)), y1 = Math.max(...near.map((r) => r.y + r.h));
    const keep = (c: number, lo: number, hi: number, half: number) => Math.min(Math.max(c, hi - half + m), lo + half - m);
    cx = keep((x0 + x1) / 2, cur.x, cur.x + cur.w, hw);
    cy = keep((y0 + y1) / 2, cur.y, cur.y + cur.h, hh);
    cx = Math.min(Math.max(cx, hw - m), v.w - hw + m);
    cy = Math.min(Math.max(cy, hh - m), v.h - hh + m);
  }
  const now = performance.now(), hot = new Set<string>();
  for (const t of taken.get(sim.flight) ?? []) {
    if (now - t.at > GLOW_MS) break;
    const id = arrowOf(v, t.source, t.target);
    if (id) hot.add(id);
  }
  const on = (n: VNode) => !n.state || !n.state.parent || active.has(pathOf(n.state));
  return (
    <div className="chart" ref={box}>
      <div className="cam" style={{ width: v.w, height: v.h, transform: `translate(${size.w / 2 - cx * z}px,${size.h / 2 - cy * z}px) scale(${z})` }}>
        {v.nodes.filter((n) => n.kind === 'box').map((n) => <State key={n.id} n={n} on={on(n)} />)}
        <svg className="arrows" width={v.w} height={v.h} key={key}>
          <defs>
            {['a', 'live', 'hot'].map((c) => (
              <marker key={c} id={`ah-${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" className={c} />
              </marker>
            ))}
          </defs>
          {v.edges.map((e) => {
            const c = hot.has(e.id) ? 'hot' : e.live ? 'live' : 'a';
            return <path key={e.id} d={route(e.points)} className={c} markerEnd={`url(#ah-${c})`} />;
          })}
        </svg>
        {v.nodes.filter((n) => n.kind !== 'box').map((n) => <State key={n.id} n={n} on={on(n)} />)}
        {v.edges.filter((e) => e.guards.length).map((e) => <Label key={e.id} e={e} sim={sim} hot={hot.has(e.id)} />)}
      </div>
    </div>
  );
}

/** Drag the panel's inner edge to resize it. */
function Grip() {
  const drag = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const portrait = innerHeight > innerWidth;
      const f = portrait ? 1 - m.clientY / innerHeight : 1 - m.clientX / innerWidth;
      const c = Math.min(0.75, Math.max(portrait ? 0.18 : 0.25, f));
      document.documentElement.style.setProperty(portrait ? '--insp-h' : '--insp-w', `${(c * 100).toFixed(1)}%`);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return <div className="grip" onPointerDown={drag} aria-hidden="true" />;
}

export default function Inspector() {
  const sim = useGame((s) => s.sim);
  const close = useGame((s) => s.toggleInspect);
  useTicker(useCallback(() => ({}), []), 10); // live: redraw ten times a second
  useEffect(() => { const sub = watch(sim.flight); return () => sub.unsubscribe(); }, [sim]);
  const active = activeSet(sim.flight.getSnapshot().value);
  const a = sim.airborne;
  return (
    <aside className="insp" aria-label="Flight statechart">
      <Grip />
      <header>
        <h2>flight statechart</h2>
        <span className="clock">T+<b>{sim.ship.t.toFixed(1)}</b>s</span>
        <button className="ib" onClick={close} aria-label="Close the statechart"><X size={16} weight="bold" /></button>
      </header>
      {a && <Alerts sim={sim} feed={a.engines.feed} target={a.target} />}
      <Chart sim={sim} active={active} />
      {a && <Trace sim={sim} />}
    </aside>
  );
}
