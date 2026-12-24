import type { Cls, Design, Metrics, Snapshot } from '../types';
import { createRuntime, percentile, sampleRequest, step, type Runtime } from './engine';

export const TICK = 0.1;
const SAMPLES_PER_TICK = 40;
const WINDOW_TICKS = 25;

interface TickSamples {
  ok: number;
  n: number;
  okR: number;
  nR: number;
  okW: number;
  nW: number;
  lats: number[];
}

export interface HistoryPoint {
  t: number;
  offered: number;
  okRps: number;
  errRps: number;
  success: number;
  p50: number | null;
  p99: number | null;
  lag: number;
}

export const EMPTY_METRICS: Metrics = {
  offered: 0, okRps: 0, errRps: 0, success: 1, successR: null, successW: null,
  p50: null, p95: null, p99: null, cost: 0, maxLag: 0,
};

/** Owns the mutable simulation state for one design and turns ticks into metrics. */
export class Simulation {
  rt: Runtime = createRuntime();
  snap: Snapshot | null = null;
  metrics: Metrics = EMPTY_METRICS;
  history: HistoryPoint[] = [];
  private window: TickSamples[] = [];
  private sinceHistory = 0;

  constructor(private rnd: () => number = Math.random) {}

  reset() {
    this.rt = createRuntime();
    this.snap = null;
    this.metrics = EMPTY_METRICS;
    this.history = [];
    this.window = [];
    this.sinceHistory = 0;
  }

  tick(design: Design, trafficMult = 1, dt = TICK): Snapshot {
    const snap = step(design, this.rt, dt, trafficMult);
    this.snap = snap;

    const bucket: TickSamples = { ok: 0, n: 0, okR: 0, nR: 0, okW: 0, nW: 0, lats: [] };
    if (snap.offeredR + snap.offeredW > 0) {
      for (let i = 0; i < SAMPLES_PER_TICK; i += 1) {
        const res = sampleRequest(design, snap, this.rnd);
        if (!res) continue;
        bucket.n += 1;
        if (res.cls === 'r') bucket.nR += 1;
        else bucket.nW += 1;
        if (res.ok) {
          bucket.ok += 1;
          if (res.cls === 'r') bucket.okR += 1;
          else bucket.okW += 1;
          bucket.lats.push(res.lat);
        }
      }
    }
    this.window.push(bucket);
    if (this.window.length > WINDOW_TICKS) this.window.shift();

    let ok = 0, n = 0, okR = 0, nR = 0, okW = 0, nW = 0;
    const lats: number[] = [];
    for (const b of this.window) {
      ok += b.ok; n += b.n; okR += b.okR; nR += b.nR; okW += b.okW; nW += b.nW;
      for (const l of b.lats) lats.push(l);
    }
    lats.sort((a, b) => a - b);
    const offered = snap.offeredR + snap.offeredW;
    const success = n > 0 ? ok / n : 1;
    let maxLag = 0;
    for (const s of Object.values(snap.nodes)) if (s.lagSec && s.lagSec > maxLag) maxLag = s.lagSec;
    this.metrics = {
      offered,
      okRps: offered * success,
      errRps: offered * (1 - success),
      success,
      successR: nR > 0 ? okR / nR : null,
      successW: nW > 0 ? okW / nW : null,
      p50: percentile(lats, 0.5),
      p95: percentile(lats, 0.95),
      p99: percentile(lats, 0.99),
      cost: snap.cost,
      maxLag,
    };

    this.sinceHistory += dt;
    if (this.sinceHistory >= 0.5 - 1e-9) {
      this.sinceHistory = 0;
      const m = this.metrics;
      this.history.push({
        t: snap.time, offered: m.offered, okRps: m.okRps, errRps: m.errRps, success: m.success,
        p50: m.p50, p99: m.p99, lag: Number.isFinite(m.maxLag) ? m.maxLag : 0,
      });
      if (this.history.length > 180) this.history.shift();
    }
    return snap;
  }

  /** Run without drawing anything. Used by tests and to warm a design up. */
  run(design: Design, seconds: number, trafficMult = 1) {
    const ticks = Math.round(seconds / TICK);
    for (let i = 0; i < ticks; i += 1) this.tick(design, trafficMult);
    return this.metrics;
  }
}

export type { Cls };
