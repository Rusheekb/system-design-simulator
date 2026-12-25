import { create } from 'zustand';
import { KINDS, NODE_H, NODE_W, makeNode, uid } from './catalog';
import { boundsOf } from './geometry';
import { BLANK_ID, SAMPLES, blankDesign, sampleById, type Action } from './samples';
import { EMPTY_METRICS, Simulation } from './sim/runner';
import type { Design, Metrics, NodeKind, SimEdge, SimNode, Snapshot } from './types';

export type Selection = { type: 'node'; id: string } | { type: 'edge'; id: string } | null;
export type Tab = 'guide' | 'inspect' | 'insights';
export type Theme = 'system' | 'light' | 'dark';
export interface View {
  x: number;
  y: number;
  k: number;
}

/** The simulation lives outside React: it is stepped by the animation loop, not by renders. */
export const sim = new Simulation();

const STORAGE_KEY = 'system-design-simulator:v1';

interface Saved {
  sampleId: string;
  design: Design;
  theme: Theme;
}

function loadSaved(): Partial<Saved> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw) as Partial<Saved>;
    if (data.design && !isDesign(data.design)) delete data.design;
    return data;
  } catch {
    return {};
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function save(state: Saved) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable: the app works without it */
    }
  }, 400);
}

export function isDesign(v: unknown): v is Design {
  if (!v || typeof v !== 'object') return false;
  const d = v as Design;
  if (!Array.isArray(d.nodes) || !Array.isArray(d.edges)) return false;
  return (
    d.nodes.every((n) => n && typeof n.id === 'string' && n.kind in KINDS && Number.isFinite(n.x) && Number.isFinite(n.y)) &&
    d.edges.every((e) => e && typeof e.id === 'string' && typeof e.from === 'string' && typeof e.to === 'string')
  );
}

/** Fill in anything a hand-edited or older file left out. */
function normalize(d: Design): Design {
  return {
    nodes: d.nodes.map((n) => ({ ...makeNode(n.kind, n.x, n.y), ...n, label: String(n.label ?? KINDS[n.kind].name) })),
    edges: d.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      traffic: e.traffic === 'read' || e.traffic === 'write' ? e.traffic : 'all',
      ratio: Number.isFinite(e.ratio) && e.ratio > 0 ? e.ratio : 1,
      async: !!e.async,
    })),
  };
}

interface State {
  design: Design;
  sampleId: string;
  selection: Selection;
  focus: string[];
  tab: Tab;
  theme: Theme;
  running: boolean;
  speed: number;
  trafficMult: number;
  view: View;
  viewport: { w: number; h: number };
  snap: Snapshot | null;
  metrics: Metrics;
  tickId: number;
  past: Design[];
  future: Design[];
  activeExperiment: string | null;
  experimentVersion: number;
  goalReached: boolean;
  sheet: 'cheatsheet' | 'samples' | 'io' | null;
  panelOpen: boolean;

  loadSample: (id: string) => void;
  resetSample: () => void;
  importDesign: (d: Design) => void;
  addNode: (kind: NodeKind, x?: number, y?: number) => void;
  updateNode: (id: string, patch: Partial<SimNode>, record?: boolean) => void;
  moveNode: (id: string, x: number, y: number) => void;
  addEdge: (from: string, to: string) => void;
  updateEdge: (id: string, patch: Partial<SimEdge>) => void;
  removeSelection: () => void;
  duplicateSelection: () => void;
  select: (s: Selection) => void;
  setFocus: (ids: string[]) => void;
  setTab: (t: Tab) => void;
  setTheme: (t: Theme) => void;
  setRunning: (r: boolean) => void;
  setSpeed: (s: number) => void;
  setTraffic: (m: number) => void;
  setView: (v: View) => void;
  setViewport: (w: number, h: number) => void;
  fitView: () => void;
  publish: () => void;
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  runExperiment: (id: string, actions: Action[]) => void;
  setGoalReached: (v: boolean) => void;
  setSheet: (s: State['sheet']) => void;
  setPanelOpen: (open: boolean) => void;
}

const saved = typeof localStorage === 'undefined' ? {} : loadSaved();
const initialSample = saved.sampleId && (saved.sampleId === BLANK_ID || sampleById(saved.sampleId)) ? saved.sampleId : SAMPLES[1].id;
const initialDesign = saved.design ? normalize(saved.design) : (sampleById(initialSample)?.design() ?? blankDesign());

let lastCheckpoint = 0;

export const useStore = create<State>((set, get) => {
  /** Apply a design change, remembering the previous design for undo. */
  const commit = (design: Design, extra: Partial<State> = {}, record = true) => {
    const s = get();
    const now = Date.now();
    // Dragging a slider fires many changes: fold a burst into one undo step.
    const fold = now - lastCheckpoint < 500;
    lastCheckpoint = now;
    set({
      design,
      past: record && !fold ? [...s.past.slice(-49), s.design] : s.past,
      future: record ? [] : s.future,
      ...extra,
    });
    save({ sampleId: get().sampleId, design, theme: get().theme });
  };

  return {
    design: initialDesign,
    sampleId: initialSample,
    selection: null,
    focus: [],
    tab: 'guide',
    theme: saved.theme ?? 'system',
    running: true,
    speed: 1,
    trafficMult: 1,
    view: { x: 0, y: 0, k: 1 },
    viewport: { w: 0, h: 0 },
    snap: null,
    metrics: EMPTY_METRICS,
    tickId: 0,
    past: [],
    future: [],
    activeExperiment: null,
    experimentVersion: 0,
    goalReached: false,
    sheet: null,
    // On narrow screens the panel overlays the canvas, so start with it closed.
    panelOpen: typeof window === 'undefined' || window.innerWidth > 1040,

    loadSample: (id) => {
      const design = id === BLANK_ID ? blankDesign() : (sampleById(id)?.design() ?? blankDesign());
      sim.reset();
      lastCheckpoint = 0;
      set({
        design, sampleId: id, selection: null, focus: [], trafficMult: 1, past: [], future: [],
        activeExperiment: null, goalReached: false, snap: null, metrics: EMPTY_METRICS, tab: 'guide', sheet: null, running: true,
      });
      save({ sampleId: id, design, theme: get().theme });
      get().fitView();
    },
    resetSample: () => get().loadSample(get().sampleId),
    importDesign: (d) => {
      const design = normalize(d);
      sim.reset();
      set({
        design, sampleId: BLANK_ID, selection: null, focus: [], trafficMult: 1, past: [], future: [],
        activeExperiment: null, goalReached: false, snap: null, metrics: EMPTY_METRICS,
      });
      save({ sampleId: BLANK_ID, design, theme: get().theme });
      get().fitView();
    },

    addNode: (kind, x, y) => {
      const s = get();
      let px = x;
      let py = y;
      if (px == null || py == null) {
        // Drop it in the middle of what is currently visible, nudged so repeats do not stack.
        const n = s.design.nodes.length;
        px = (s.viewport.w / 2 - s.view.x) / s.view.k - NODE_W / 2 + ((n * 28) % 140) - 70;
        py = (s.viewport.h / 2 - s.view.y) / s.view.k - NODE_H / 2 + ((n * 22) % 110) - 55;
      }
      const same = s.design.nodes.filter((n) => n.kind === kind).length;
      const node = makeNode(kind, Math.round(px), Math.round(py));
      if (same > 0) node.label = `${KINDS[kind].name} ${same + 1}`;
      lastCheckpoint = 0;
      commit({ ...s.design, nodes: [...s.design.nodes, node] }, { selection: { type: 'node', id: node.id }, tab: 'inspect' });
    },
    updateNode: (id, patch, record = true) => {
      const s = get();
      commit({ ...s.design, nodes: s.design.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }, {}, record);
    },
    moveNode: (id, x, y) => {
      const s = get();
      const design = { ...s.design, nodes: s.design.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) };
      set({ design });
      save({ sampleId: s.sampleId, design, theme: s.theme });
    },
    addEdge: (from, to) => {
      const s = get();
      if (from === to) return;
      if (s.design.edges.some((e) => e.from === from && e.to === to && e.traffic === 'all')) return;
      const edge: SimEdge = { id: uid('edge'), from, to, traffic: 'all', ratio: 1, async: false };
      lastCheckpoint = 0;
      commit({ ...s.design, edges: [...s.design.edges, edge] }, { selection: { type: 'edge', id: edge.id }, tab: 'inspect' });
    },
    updateEdge: (id, patch) => {
      const s = get();
      commit({ ...s.design, edges: s.design.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
    },
    removeSelection: () => {
      const s = get();
      if (!s.selection) return;
      lastCheckpoint = 0;
      if (s.selection.type === 'node') {
        const id = s.selection.id;
        commit(
          { nodes: s.design.nodes.filter((n) => n.id !== id), edges: s.design.edges.filter((e) => e.from !== id && e.to !== id) },
          { selection: null },
        );
      } else {
        const id = s.selection.id;
        commit({ ...s.design, edges: s.design.edges.filter((e) => e.id !== id) }, { selection: null });
      }
    },
    duplicateSelection: () => {
      const s = get();
      if (s.selection?.type !== 'node') return;
      const src = s.design.nodes.find((n) => n.id === s.selection?.id);
      if (!src) return;
      const copy: SimNode = { ...src, id: uid(src.kind), x: src.x + 24, y: src.y + NODE_H + 22, label: `${src.label} copy` };
      const edges = s.design.edges
        .filter((e) => e.from === src.id || e.to === src.id)
        .map((e) => ({ ...e, id: uid('edge'), from: e.from === src.id ? copy.id : e.from, to: e.to === src.id ? copy.id : e.to }));
      lastCheckpoint = 0;
      commit({ nodes: [...s.design.nodes, copy], edges: [...s.design.edges, ...edges] }, { selection: { type: 'node', id: copy.id } });
    },

    select: (selection) =>
      set((s) => ({
        selection,
        tab: selection ? 'inspect' : s.tab === 'inspect' ? 'guide' : s.tab,
        // Selecting opens the inspector, except where the panel would cover the canvas.
        panelOpen: selection && window.innerWidth > 1040 ? true : s.panelOpen,
      })),
    setFocus: (focus) => set({ focus }),
    setTab: (tab) => set({ tab }),
    setTheme: (theme) => {
      set({ theme });
      save({ sampleId: get().sampleId, design: get().design, theme });
    },
    setRunning: (running) => set({ running }),
    setSpeed: (speed) => set({ speed }),
    setTraffic: (trafficMult) => set({ trafficMult }),
    setView: (view) => set({ view }),
    setViewport: (w, h) => {
      const first = get().viewport.w === 0;
      set({ viewport: { w, h } });
      if (first && w > 0) get().fitView();
    },
    fitView: () => {
      const s = get();
      const { w, h } = s.viewport;
      if (!w || !h) return;
      const b = boundsOf(s.design.nodes);
      const padX = 34;
      const padTop = 48;
      const padBottom = 64;
      const k = Math.min(1.15, Math.max(0.3, Math.min((w - padX * 2) / b.w, (h - padTop - padBottom) / b.h)));
      set({
        view: {
          k,
          x: (w - b.w * k) / 2 - b.x * k,
          y: padTop + (h - padTop - padBottom - b.h * k) / 2 - b.y * k,
        },
      });
    },

    publish: () => set((s) => ({ snap: sim.snap, metrics: sim.metrics, tickId: s.tickId + 1 })),
    checkpoint: () => {
      const s = get();
      lastCheckpoint = Date.now();
      set({ past: [...s.past.slice(-49), s.design], future: [] });
    },
    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      lastCheckpoint = 0;
      set({ design: prev, past: s.past.slice(0, -1), future: [s.design, ...s.future], selection: null });
      save({ sampleId: s.sampleId, design: prev, theme: s.theme });
    },
    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      lastCheckpoint = 0;
      set({ design: next, past: [...s.past, s.design], future: s.future.slice(1), selection: null });
      save({ sampleId: s.sampleId, design: next, theme: s.theme });
    },

    runExperiment: (id, actions) => {
      const s = get();
      let design = s.design;
      let trafficMult = s.trafficMult;
      for (const a of actions) {
        if (a.t === 'traffic') trafficMult = a.mult;
        else design = { ...design, nodes: design.nodes.map((n) => (n.id === a.id ? { ...n, ...a.patch } : n)) };
      }
      lastCheckpoint = 0;
      commit(design, { trafficMult, activeExperiment: id, goalReached: false, running: true, selection: null, experimentVersion: s.experimentVersion + 1 });
    },
    setGoalReached: (goalReached) => {
      if (get().goalReached !== goalReached) set({ goalReached });
    },
    setSheet: (sheet) => set({ sheet }),
    setPanelOpen: (panelOpen) => set({ panelOpen }),
  };
});
