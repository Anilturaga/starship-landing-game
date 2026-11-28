import ELK, { type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk-api.js';
import type { AnyTransitionDefinition, StateNode } from 'xstate';

/**
 * The statechart's layout, opened where the flight is: the states it is in open with their states inside, every
 * other state folds into one box. A parallel state is drawn as its first region, the main one (the others are
 * instruments beside the chart). ELK places the states and routes the transitions at right angles.
 */

export type SNode = StateNode<any, any>;
/** box: a state shown open, with its states inside. leaf: none inside. fold: closed, with states inside. init: where a state starts. */
export type Kind = 'box' | 'leaf' | 'fold' | 'init';
export interface VNode { id: string; kind: Kind; x: number; y: number; w: number; h: number; state?: SNode }
/** An arrow: every transition between two boxes, with their guards; `live` when it leaves a state the flight is in. */
export interface VEdge { id: string; guards: string[]; live: boolean; points: { x: number; y: number }[]; lx: number; ly: number }
export interface View { nodes: VNode[]; edges: VEdge[]; w: number; h: number }
/** Sizes (px) of what the chart draws, which the inspector decides. */
export interface Sizes {
  state: (n: SNode, live: boolean) => { width: number; height: number };
  label: (guards: string[], live: boolean) => { width: number; height: number };
}

export const pathOf = (n: SNode) => n.path.join('.');
const kidsOf = (n: SNode) => Object.values(n.states) as SNode[];
/** A parallel state shows its main region's states. */
const shown = (n: SNode) => (n.type === 'parallel' ? kidsOf(kidsOf(n)[0]) : kidsOf(n));
/** Where a state comes in the machine's order: its index under each of its ancestors. */
const order = (n: SNode): number[] => (n.parent ? [...order(n.parent), Object.keys(n.parent.states).indexOf(n.key)] : []);
/** A transition back to a state earlier in the machine (descend tipped over into the flip). */
function back(s: SNode, e: SNode) {
  const a = order(s), b = order(e);
  const i = a.findIndex((x, j) => x !== b[j]);
  return i >= 0 && i < b.length && b[i] < a[i];
}
const first = (n: SNode) => (n.type === 'parallel' ? kidsOf(n)[0] : n).initial?.target?.[0] as SNode | undefined;
const transitions = (n: SNode): AnyTransitionDefinition[] =>
  [...n.transitions.values()].flat().concat(kidsOf(n).flatMap(transitions));
export const guardName = (t: AnyTransitionDefinition) => {
  const g = t.guard as unknown;
  return typeof g === 'string' ? g : (g as { type?: string } | undefined)?.type ?? '';
};

const TITLE = 30, PAD = 12;
const OPTS = (dir: 'RIGHT' | 'DOWN') => ({
  'elk.algorithm': 'layered',
  'elk.direction': dir,
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.edgeLabels.placement': 'CENTER',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.spacing.nodeNodeBetweenLayers': '22',
  'elk.layered.spacing.edgeNodeBetweenLayers': '10',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '10',
  'elk.spacing.nodeNode': '18',
  'elk.spacing.edgeNode': '12',
  'elk.spacing.edgeEdge': '10',
  'elk.spacing.edgeLabel': '4',
});

/** The zoom that fits a view in a panel of this size (px), with a margin. */
export const fitZoom = (v: View, w: number, h: number) => Math.min(1.25, (w - 24) / v.w, (h - 24) / v.h);

/**
 * ELK runs in a Web Worker, off the thread the game renders on. Where a worker cannot start, or outside a
 * browser, it runs in place.
 */
let engine: Promise<{ layout: (g: ElkNode) => Promise<ElkNode> }> | null = null;
function elk() {
  return (engine ??= (async () => {
    if (typeof Worker !== 'undefined') {
      try {
        const { default: src } = await import('elkjs/lib/elk-worker.min.js?raw');
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const inWorker = new ELK({ workerFactory: () => new Worker(url) });
        const probe = inWorker.layout({ id: 'probe', children: [{ id: 'a', width: 1, height: 1 }] });
        if (await Promise.race([probe.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))])) return inWorker;
      } catch { /* no worker here: lay out in place */ }
    }
    const { default: Bundled } = await import('elkjs/lib/elk.bundled.js');
    return new Bundled();
  })());
}

/**
 * The chart of `root` with the states in `active` (dotted paths) open: down a tall panel, across a wide one. The
 * direction depends only on the panel, so the chart keeps its shape as the flight moves through it.
 */
export function view(root: SNode, active: Set<string>, sizes: Sizes, w: number, h: number): Promise<View> {
  return layout(root, active, sizes, h >= w * 0.75 ? 'DOWN' : 'RIGHT');
}

async function layout(root: SNode, active: Set<string>, sizes: Sizes, dir: 'RIGHT' | 'DOWN'): Promise<View> {
  const idOf = (n: SNode) => pathOf(n) || 'flight';
  const isOn = (n: SNode) => n === root || active.has(pathOf(n));
  const open = (n: SNode) => isOn(n) && shown(n).length > 0;
  const kinds = new Map<string, { kind: Kind; state?: SNode }>();
  const drawn = new Set<SNode>();

  const place = (n: SNode): ElkNode => {
    const id = idOf(n);
    drawn.add(n);
    if (!open(n)) {
      kinds.set(id, { kind: kidsOf(n).length ? 'fold' : 'leaf', state: n });
      return { id, ...sizes.state(n, isOn(n)) };
    }
    kinds.set(id, { kind: 'box', state: n });
    const children: ElkNode[] = [];
    if (first(n)) { kinds.set(`${id}@init`, { kind: 'init' }); children.push({ id: `${id}@init`, width: 12, height: 12 }); }
    children.push(...shown(n).map(place));
    const top = n === root ? PAD : TITLE;
    return { id, children, layoutOptions: { 'elk.padding': `[top=${top},left=${PAD},bottom=${PAD},right=${PAD}]`, 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': '(90,40)' } };
  };
  const graph = place(root);

  // arrows between the boxes drawn: transitions inside a folded state, or inside an instrument, are not
  const around = (x: SNode) => { for (let m: SNode | undefined = x; m; m = m.parent) if (drawn.has(m)) return m; return null; };
  const arrows = new Map<string, { from: string; to: string; guards: string[]; live: boolean; back: boolean }>();
  const add = (from: string, to: string, guard: string, live: boolean, isBack = false) => {
    const k = `${from}>${to}`;
    const a = arrows.get(k) ?? arrows.set(k, { from, to, guards: [], live: false, back: isBack }).get(k)!;
    if (guard && !a.guards.includes(guard)) a.guards.push(guard);
    a.live ||= live;
  };
  for (const n of drawn) {
    const f = open(n) ? first(n) : undefined;
    if (f) add(`${idOf(n)}@init`, idOf(f), '', false);
  }
  for (const t of transitions(root)) {
    for (const dst of t.target ?? []) {
      const s = around(t.source), e = around(dst);
      if (!s || !e || s === e) continue;
      // a guard named after the state it leads to says nothing the box does not
      const g = guardName(t);
      add(idOf(s), idOf(e), g === dst.key ? '' : g, isOn(t.source), back(s, e));
    }
  }
  graph.layoutOptions = { ...OPTS(dir), ...graph.layoutOptions };
  // ELK lays out the machine's order start to finish only if every arrow runs that way: one that goes back is
  // given to it reversed, and turned round again below
  graph.edges = [...arrows.values()].map((a) => ({
    id: `${a.from}>${a.to}`, sources: [a.back ? a.to : a.from], targets: [a.back ? a.from : a.to],
    labels: a.guards.length ? [{ text: a.guards.join('\n'), ...sizes.label(a.guards, a.live) }] : [],
  }));
  const out = await (await elk()).layout(graph);

  // ELK gives positions relative to the parent, and edges relative to the state they were placed in
  const nodes: VNode[] = [];
  const abs = new Map<string, { x: number; y: number }>();
  const walk = (m: ElkNode, ox: number, oy: number) => {
    const x = ox + (m.x ?? 0), y = oy + (m.y ?? 0);
    abs.set(m.id, { x, y });
    nodes.push({ id: m.id, ...kinds.get(m.id)!, x, y, w: m.width ?? 0, h: m.height ?? 0 });
    for (const c of m.children ?? []) walk(c, x, y);
  };
  walk({ ...out, x: 0, y: 0 }, 0, 0);
  const edges: VEdge[] = ((out.edges ?? []) as (ElkExtendedEdge & { container?: string })[]).map((e) => {
    const o = abs.get(e.container ?? out.id)!;
    const sec = e.sections![0], l = e.labels?.[0], a = arrows.get(e.id)!;
    const points = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p) => ({ x: p.x + o.x, y: p.y + o.y }));
    return {
      id: e.id, guards: a.guards, live: a.live, points: a.back ? points.reverse() : points,
      lx: (l?.x ?? 0) + o.x, ly: (l?.y ?? 0) + o.y,
    };
  });
  return { w: out.width ?? 0, h: out.height ?? 0, nodes, edges };
}

/** Which arrow of this view a transition from `source` to `target` is drawn as. */
export function arrowOf(v: View, source: SNode, target: SNode) {
  const ids = new Set(v.nodes.map((n) => n.id));
  const shownIn = (x: SNode) => { for (let n: SNode | undefined = x; n; n = n.parent) { const id = pathOf(n) || 'flight'; if (ids.has(id)) return id; } return null; };
  const s = shownIn(source), e = shownIn(target);
  return s && e && s !== e ? `${s}>${e}` : null;
}
