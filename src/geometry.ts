import { NODE_H, NODE_W } from './catalog';
import type { Design, SimNode } from './types';

/** Cubic Bezier between two nodes, plus an approximate length. */
export interface Curve {
  x0: number; y0: number;
  x1: number; y1: number;
  x2: number; y2: number;
  x3: number; y3: number;
  len: number;
}

const GAP = 4;
const LANE = 16;

function curveBetween(a: SimNode, b: SimNode, lane: number): Curve {
  const acx = a.x + NODE_W / 2;
  const acy = a.y + NODE_H / 2;
  const bcx = b.x + NODE_W / 2;
  const bcy = b.y + NODE_H / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  let c: Omit<Curve, 'len'>;
  if (Math.abs(dx) >= Math.abs(dy) * 1.15) {
    const s = dx >= 0 ? 1 : -1;
    const x0 = acx + s * (NODE_W / 2 + GAP);
    const x3 = bcx - s * (NODE_W / 2 + GAP);
    const d = Math.max(28, Math.abs(x3 - x0) * 0.45);
    c = { x0, y0: acy + lane, x1: x0 + s * d, y1: acy + lane, x2: x3 - s * d, y2: bcy + lane, x3, y3: bcy + lane };
  } else {
    const s = dy >= 0 ? 1 : -1;
    const y0 = acy + s * (NODE_H / 2 + GAP);
    const y3 = bcy - s * (NODE_H / 2 + GAP);
    const d = Math.max(24, Math.abs(y3 - y0) * 0.45);
    c = { x0: acx + lane, y0, x1: acx + lane, y1: y0 + s * d, x2: bcx + lane, y2: y3 - s * d, x3: bcx + lane, y3 };
  }
  let len = 0;
  let px = c.x0;
  let py = c.y0;
  for (let i = 1; i <= 8; i += 1) {
    const [x, y] = pointAt(c as Curve, i / 8);
    len += Math.hypot(x - px, y - py);
    px = x;
    py = y;
  }
  return { ...c, len };
}

export function pointAt(c: Curve, t: number): [number, number] {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return [a * c.x0 + b * c.x1 + d * c.x2 + e * c.x3, a * c.y0 + b * c.y1 + d * c.y2 + e * c.y3];
}

export const pathD = (c: Curve) => `M${c.x0},${c.y0} C${c.x1},${c.y1} ${c.x2},${c.y2} ${c.x3},${c.y3}`;

/** Triangle at the end of the curve, pointing along its final direction. */
export function arrowPoints(c: Curve, size = 7): string {
  let tx = c.x3 - c.x2;
  let ty = c.y3 - c.y2;
  const l = Math.hypot(tx, ty) || 1;
  tx /= l;
  ty /= l;
  const bx = c.x3 - tx * size * 1.5;
  const by = c.y3 - ty * size * 1.5;
  return `${c.x3 + tx * 2},${c.y3 + ty * 2} ${bx - ty * size * 0.62},${by + tx * size * 0.62} ${bx + ty * size * 0.62},${by - tx * size * 0.62}`;
}

const geometryCache = new WeakMap<Design, Map<string, Curve>>();

/** Curves for every connection. Connections between the same two nodes are spread into lanes. */
export function buildGeometry(design: Design): Map<string, Curve> {
  const cached = geometryCache.get(design);
  if (cached) return cached;
  const byId = new Map(design.nodes.map((n) => [n.id, n]));
  const groups = new Map<string, string[]>();
  for (const e of design.edges) {
    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const g = groups.get(key);
    if (g) g.push(e.id);
    else groups.set(key, [e.id]);
  }
  const out = new Map<string, Curve>();
  for (const e of design.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const g = groups.get(key) as string[];
    const lane = (g.indexOf(e.id) - (g.length - 1) / 2) * LANE;
    out.set(e.id, curveBetween(a, b, lane));
  }
  geometryCache.set(design, out);
  return out;
}

export function boundsOf(nodes: SimNode[]) {
  if (!nodes.length) return { x: 0, y: 0, w: 800, h: 500 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    x0 = Math.min(x0, n.x);
    y0 = Math.min(y0, n.y);
    x1 = Math.max(x1, n.x + NODE_W);
    y1 = Math.max(y1, n.y + NODE_H);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function nodeAt(nodes: SimNode[], x: number, y: number, pad = 6): SimNode | undefined {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const n = nodes[i];
    if (x >= n.x - pad && x <= n.x + NODE_W + pad && y >= n.y - pad && y <= n.y + NODE_H + pad) return n;
  }
  return undefined;
}
