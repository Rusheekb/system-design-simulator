import { makeNode } from '../catalog';
import type { Design, Metrics, NodeKind, SimEdge, SimNode, Snapshot } from '../types';

export type Action =
  | { t: 'node'; id: string; patch: Partial<SimNode> }
  | { t: 'traffic'; mult: number };

export interface GoalContext {
  design: Design;
  snap: Snapshot;
  metrics: Metrics;
  trafficMult: number;
}

export interface Experiment {
  id: string;
  title: string;
  /** What pressing Run changes. */
  setup: string;
  actions: Action[];
  /** What to look at once it is running. */
  watch: string;
  /** The lesson. */
  why: string;
  /** A task for the learner, checked live against the simulation. */
  challenge?: string;
  goal?: { label: string; check: (ctx: GoalContext) => boolean };
}

export interface Sample {
  id: string;
  name: string;
  tagline: string;
  level: 'Start here' | 'Classic' | 'Advanced';
  prompt: string;
  requirements: string[];
  estimates: [string, string][];
  design: () => Design;
  walkthrough: { title: string; body: string; focus: string[] }[];
  experiments: Experiment[];
  questions: { q: string; a: string }[];
}

const COL = 222;
const ROW = 112;

/** Place a node on a loose grid: columns flow left to right in request order. */
export function n(
  id: string,
  kind: NodeKind,
  label: string,
  col: number,
  row: number,
  overrides: Partial<SimNode> = {},
): SimNode {
  return { ...makeNode(kind, Math.round(40 + col * COL), Math.round(40 + row * ROW), overrides), id, label };
}

export function e(from: string, to: string, overrides: Partial<SimEdge> = {}): SimEdge {
  return { id: `${from}>${to}`, from, to, traffic: 'all', ratio: 1, async: false, ...overrides };
}

export const nodeOf = (ctx: GoalContext, id: string) => ctx.design.nodes.find((x) => x.id === id);
export const anyDown = (ctx: GoalContext, kinds: NodeKind[]) =>
  ctx.design.nodes.some((x) => kinds.includes(x.kind) && x.down);
