import { pointAt, type Curve } from '../geometry';
import type { Cls, Design, Snapshot, Step, TraceColor } from '../types';
import { asyncTrace, indexDesign, sampleRequest } from './engine';

interface Particle {
  steps: Step[];
  i: number;
  /** Progress through the current step, 0..1. */
  t: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  color: TraceColor;
  visible: boolean;
}

/** Pixels per millisecond along a connection. */
const SPEED = 0.4;
const MAX_PARTICLES = 650;

export type ParticleColors = Record<TraceColor, string>;

/**
 * Each particle replays the path of one sampled request, so what you see on screen
 * (cache hits turning back early, a load balancer splitting traffic, failures returning
 * red from the component that caused them) is the same model the metrics are computed from.
 */
export class Particles {
  list: Particle[] = [];
  private acc = new Map<string, number>();

  clear() {
    this.list = [];
    this.acc.clear();
  }

  update(dtMs: number, design: Design, snap: Snapshot | null, geo: Map<string, Curve>) {
    if (!snap) return;
    this.spawn(dtMs, design, snap);
    const next: Particle[] = [];
    for (const p of this.list) {
      if (this.advance(p, dtMs, design, snap, geo, next)) next.push(p);
    }
    this.list = next;
  }

  private spawn(dtMs: number, design: Design, snap: Snapshot) {
    if (snap.offeredR + snap.offeredW <= 0) return;
    const idx = indexDesign(design);

    for (const n of design.nodes) {
      if (n.kind === 'client') {
        const load = snap.nodes[n.id]?.load ?? 0;
        if (load <= 0) continue;
        // Log scale per client: ten times the traffic looks busier without flooding the
        // screen, and a small client next to a huge one still shows its path.
        const rate = 4 + 4.5 * Math.log10(1 + load / 20);
        let a = (this.acc.get(n.id) ?? Math.random()) + (rate * dtMs) / 1000;
        while (a >= 1) {
          a -= 1;
          if (this.list.length >= MAX_PARTICLES) continue;
          const res = sampleRequest(design, snap, Math.random, true, n.id);
          if (res?.trace?.length) this.add(res.trace);
        }
        this.acc.set(n.id, a);
      } else if (n.kind === 'queue') {
        for (const e of idx.outs.get(n.id) ?? []) {
          const es = snap.edges[e.id];
          const flow = es ? es.r + es.w : 0;
          if (flow <= 0) continue;
          const rate = Math.min(9, 1.5 + 2.6 * Math.log10(1 + flow / 5));
          let a = (this.acc.get(e.id) ?? Math.random()) + (rate * dtMs) / 1000;
          while (a >= 1) {
            a -= 1;
            if (this.list.length >= MAX_PARTICLES) continue;
            const cls: Cls = Math.random() < es.r / flow ? 'r' : 'w';
            const trace = asyncTrace(design, snap, e.id, cls);
            if (trace) this.add(trace);
          }
          this.acc.set(e.id, a);
        }
      }
    }
  }

  private add(steps: Step[]) {
    this.list.push({ steps, i: 0, t: 0, x: 0, y: 0, tx: 0, ty: 0, color: 'r', visible: false });
  }

  /** Returns false when the particle has finished its journey. */
  private advance(p: Particle, dtMs: number, design: Design, snap: Snapshot, geo: Map<string, Curve>, out: Particle[]): boolean {
    let left = dtMs;
    while (left > 0) {
      const s = p.steps[p.i];
      if (!s) return false;
      if (s.k === 'spawn') {
        const trace = asyncTrace(design, snap, s.e, s.cls);
        if (trace && this.list.length + out.length < MAX_PARTICLES) {
          out.push({ steps: trace, i: 0, t: 0, x: p.x, y: p.y, tx: p.x, ty: p.y, color: 'async', visible: false });
        }
        p.i += 1;
        continue;
      }
      if (s.k === 'wait') {
        const dur = s.ms;
        const need = (1 - p.t) * dur;
        p.visible = false;
        if (left >= need) {
          left -= need;
          p.i += 1;
          p.t = 0;
          continue;
        }
        p.t += left / dur;
        return true;
      }
      const c = geo.get(s.e);
      if (!c) return false;
      const dur = Math.max(60, c.len / SPEED);
      const need = (1 - p.t) * dur;
      if (left >= need) {
        left -= need;
        p.i += 1;
        p.t = 0;
        continue;
      }
      p.t += left / dur;
      const at = s.d === 1 ? p.t : 1 - p.t;
      const tail = Math.max(0, Math.min(1, at - s.d * Math.min(0.09, 26 / c.len)));
      [p.x, p.y] = pointAt(c, at);
      [p.tx, p.ty] = pointAt(c, tail);
      p.color = s.c;
      p.visible = true;
      return true;
    }
    return true;
  }

  draw(ctx: CanvasRenderingContext2D, colors: ParticleColors) {
    ctx.lineCap = 'round';
    for (const p of this.list) {
      if (!p.visible) continue;
      const color = colors[p.color];
      const request = p.color === 'r' || p.color === 'w';
      const quiet = p.color === 'ok';
      const r = request ? 3.6 : quiet ? 2.3 : 3.1;
      if (!quiet) {
        ctx.globalAlpha = 0.4;
        ctx.strokeStyle = color;
        ctx.lineWidth = r * 1.5;
        ctx.beginPath();
        ctx.moveTo(p.tx, p.ty);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
      ctx.globalAlpha = quiet ? 0.7 : 1;
      ctx.fillStyle = color;
      ctx.beginPath();
      if (p.color === 'async') ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
      else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
