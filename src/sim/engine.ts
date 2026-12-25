/**
 * Simulation engine.
 *
 * Two layers work together:
 *
 * 1. A flow model, stepped in small time slices. Traffic enters at client nodes and is pushed
 *    through the graph in topological order. Every node has a capacity and a waiting queue:
 *    demand above capacity builds the queue (latency rises), and a full queue drops requests.
 *    Message queues hold a backlog per consumer and hand out only what consumers can take.
 *
 * 2. A sampler that walks single requests through the graph using the probabilities the flow
 *    model produced (drop chance, cache hit ratio, load-balancer split). Samples give end-to-end
 *    latency percentiles and success rate, and the same walk yields the path a particle animates.
 */
import { KINDS, isDatastore } from '../catalog';
import type {
  Cls,
  Design,
  EdgeStat,
  NodeStat,
  Route,
  SimEdge,
  SimNode,
  Snapshot,
  Status,
  Step,
  TraceColor,
} from '../types';

/** Seconds a request waits in a node's queue before it is dropped. */
export const MAX_WAIT = 1.5;
const MAX_DEPTH = 24;

export interface Runtime {
  time: number;
  /** Waiting requests per node, in capacity units. */
  q: Map<string, number>;
  /** Backlog per queue-consumer connection. */
  eb: Map<string, { r: number; w: number }>;
  /** Autoscaled instance counts. */
  inst: Map<string, number>;
  scaleT: Map<string, number>;
  /** Last tick: demand that did not come from a queue (cannot be held back). */
  direct: Map<string, number>;
  dropP: Map<string, number>;
}

export function createRuntime(): Runtime {
  return {
    time: 0,
    q: new Map(),
    eb: new Map(),
    inst: new Map(),
    scaleT: new Map(),
    direct: new Map(),
    dropP: new Map(),
  };
}

export interface Index {
  byId: Map<string, SimNode>;
  edgeById: Map<string, SimEdge>;
  /** Usable outgoing connections per node, caches first. */
  outs: Map<string, SimEdge[]>;
  order: string[];
  cyclic: boolean;
}

const indexCache = new WeakMap<Design, Index>();

export function indexDesign(design: Design): Index {
  const cached = indexCache.get(design);
  if (cached) return cached;

  const byId = new Map<string, SimNode>();
  for (const n of design.nodes) byId.set(n.id, n);
  const edges = design.edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);

  // Kahn's algorithm. Whatever remains afterwards sits on a cycle.
  const indeg = new Map<string, number>();
  for (const n of design.nodes) indeg.set(n.id, 0);
  for (const e of edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const ready = design.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift() as string;
    order.push(id);
    for (const e of edges) {
      if (e.from !== id) continue;
      const d = (indeg.get(e.to) ?? 0) - 1;
      indeg.set(e.to, d);
      if (d === 0) ready.push(e.to);
    }
  }
  const cyclic = order.length < design.nodes.length;
  if (cyclic) {
    for (const n of design.nodes) if (!order.includes(n.id)) order.push(n.id);
  }
  const pos = new Map<string, number>();
  order.forEach((id, i) => pos.set(id, i));

  const outs = new Map<string, SimEdge[]>();
  const edgeById = new Map<string, SimEdge>();
  for (const n of design.nodes) outs.set(n.id, []);
  for (const e of edges) {
    // A connection that points backwards in the order would close a loop. Ignore it.
    if ((pos.get(e.to) as number) <= (pos.get(e.from) as number)) continue;
    edgeById.set(e.id, e);
    (outs.get(e.from) as SimEdge[]).push(e);
  }
  for (const list of outs.values()) {
    list.sort((a, b) => rank(byId.get(a.to) as SimNode) - rank(byId.get(b.to) as SimNode));
  }

  const idx: Index = { byId, edgeById, outs, order, cyclic };
  indexCache.set(design, idx);
  return idx;
}

const rank = (n: SimNode) => (n.kind === 'cache' ? 0 : 1);
const allows = (e: SimEdge, cls: Cls) => e.traffic === 'all' || (cls === 'r' ? e.traffic === 'read' : e.traffic === 'write');
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function effectiveInstances(n: SimNode, rt: Runtime): number {
  if (!n.autoscale || KINDS[n.kind].managed) return n.instances;
  const max = Math.max(n.instances, n.maxInstances ?? n.instances);
  return clamp(rt.inst.get(n.id) ?? n.instances, n.instances, max);
}

function capacityOf(n: SimNode, rt: Runtime): number {
  if (n.down) return 0;
  return effectiveInstances(n, rt) * n.capacity * (n.degraded ? 0.35 : 1);
}

function statusOf(down: boolean, dropP: number, throttleP: number, util: number, demand: number): Status {
  if (down) return 'down';
  if (dropP > 0.005) return 'overloaded';
  if (throttleP > 0.005) return 'limiting';
  if (demand <= 0) return 'idle';
  if (util > 0.85) return 'hot';
  if (util > 0.6) return 'warm';
  return 'ok';
}

/** Advance the flow model by dt seconds. */
export function step(design: Design, rt: Runtime, dt: number, trafficMult = 1): Snapshot {
  const idx = indexDesign(design);
  const { byId, outs } = idx;
  rt.time += dt;

  const inR = new Map<string, number>();
  const inW = new Map<string, number>();
  const fromQueue = new Map<string, number>();
  const hint = new Map<string, number>();
  const reserved = new Map<string, number>();
  const nodes: Record<string, NodeStat> = {};
  const edges: Record<string, EdgeStat> = {};
  let offeredR = 0;
  let offeredW = 0;
  let cost = 0;

  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

  for (const id of idx.order) {
    const n = byId.get(id) as SimNode;
    const spec = KINDS[n.kind];
    const r = inR.get(id) ?? 0;
    const w = inW.get(id) ?? 0;
    let sr = 0;
    let sw = 0;
    let stat: NodeStat;

    if (n.kind === 'client') {
      const total = n.down ? 0 : Math.max(0, n.rps ?? 0) * trafficMult;
      const ratio = clamp(n.readRatio ?? 1, 0, 1);
      sr = total * ratio;
      sw = total - sr;
      offeredR += sr;
      offeredW += sw;
      stat = {
        inR: sr, inW: sw, outR: sr, outW: sw, load: total, cap: 0, util: 0, instances: 1,
        svcMs: 0, waitMs: 0, dropP: 0, throttleP: 0, down: !!n.down, queue: 0,
        status: n.down ? 'down' : total > 0 ? 'ok' : 'idle',
      };
    } else {
      const ww = spec.writeWeight;

      // Autoscaling reacts to demand with a delay, like a real scaling policy.
      let inst = n.instances;
      if (n.autoscale && !spec.managed) {
        const min = n.instances;
        const max = Math.max(min, n.maxInstances ?? min);
        let cur = clamp(rt.inst.get(id) ?? min, min, max);
        const demand = Math.max(r + w * ww, hint.get(id) ?? 0);
        const desired = clamp(Math.ceil(demand / (n.capacity * 0.7)), min, max);
        let t = (rt.scaleT.get(id) ?? 0) + dt;
        if (desired > cur && t >= 1.5) {
          cur += Math.max(1, Math.ceil((desired - cur) * 0.34));
          t = 0;
        } else if (desired < cur && t >= 4) {
          cur -= 1;
          t = 0;
        }
        rt.inst.set(id, cur);
        rt.scaleT.set(id, Math.min(t, 10));
        inst = cur;
      } else {
        rt.inst.delete(id);
      }

      let throttleP = 0;
      if (n.kind === 'gateway' && (n.rateLimit ?? 0) > 0 && r + w > (n.rateLimit as number)) {
        throttleP = 1 - (n.rateLimit as number) / (r + w);
      }
      const ar = r * (1 - throttleP);
      const aw = w * (1 - throttleP);
      const load = ar + aw * ww;
      const cap = n.down ? 0 : inst * n.capacity * (n.degraded ? 0.35 : 1);

      let q = rt.q.get(id) ?? 0;
      let dropP = 0;
      let waitMs = 0;
      let svcMs = 0;
      if (cap <= 0) {
        dropP = 1;
        q = 0;
      } else {
        const qmax = cap * MAX_WAIT;
        const total = q + load * dt;
        q = total - Math.min(total, cap * dt);
        if (q > qmax) {
          dropP = load > 0 ? Math.min(1, (q - qmax) / (load * dt)) : 0;
          q = qmax;
        }
        // Contention: response time climbs steeply as utilization approaches 100%.
        const rho = Math.min(load / cap, 0.97);
        svcMs = n.latency * (n.degraded ? 5 : 1) * (1 + (0.5 * rho ** 3) / (1 - rho));
        waitMs = (q / cap) * 1000;
      }
      rt.q.set(id, q);
      rt.dropP.set(id, dropP);
      rt.direct.set(id, Math.max(0, r + w * ww - (fromQueue.get(id) ?? 0)));

      sr = ar * (1 - dropP);
      sw = aw * (1 - dropP);
      const util = cap > 0 ? load / cap : load > 0 ? 1 : 0;
      stat = {
        inR: r, inW: w, outR: sr, outW: sw, load, cap, util, instances: inst, svcMs, waitMs,
        dropP, throttleP, down: !!n.down, queue: q,
        status: statusOf(!!n.down, dropP, throttleP, util, r + w),
      };
      cost += spec.cost * inst;
    }
    nodes[id] = stat;

    const list = outs.get(id) as SimEdge[];
    if (!list.length) continue;

    if (n.kind === 'lb') {
      // A load balancer sends each request to exactly one backend.
      for (const cls of ['r', 'w'] as Cls[]) {
        const flow = cls === 'r' ? sr : sw;
        const eligible = list.filter(
          (e) => allows(e, cls) && !((n.healthChecks ?? true) && (byId.get(e.to) as SimNode).down),
        );
        const weights = eligible.map((e) => {
          const base = Math.max(0, e.ratio);
          if (n.algorithm !== 'least-conn') return base;
          return base * Math.max(1, capacityOf(byId.get(e.to) as SimNode, rt));
        });
        const sum = weights.reduce((a, b) => a + b, 0);
        const routes: Route[] = [];
        eligible.forEach((e, i) => {
          const p = sum > 0 ? weights[i] / sum : 0;
          if (p <= 0) return;
          routes.push({ e: e.id, p });
          add(cls === 'r' ? inR : inW, e.to, flow * p);
          const es = (edges[e.id] ??= { r: 0, w: 0 });
          if (cls === 'r') es.r += flow * p;
          else es.w += flow * p;
        });
        if (cls === 'r') stat.routesR = routes;
        else stat.routesW = routes;
      }
      continue;
    }

    if (n.kind === 'queue') {
      // Each outgoing connection is a consumer group with its own backlog.
      let backlog = 0;
      let lag = 0;
      let growth = 0;
      let expired = 0;
      for (const e of list) {
        const t = byId.get(e.to) as SimNode;
        const b = rt.eb.get(e.id) ?? { r: 0, w: 0 };
        const arriveR = allows(e, 'r') ? sr * e.ratio : 0;
        const arriveW = allows(e, 'w') ? sw * e.ratio : 0;
        b.r += arriveR * dt;
        b.w += arriveW * dt;
        const waiting = b.r + b.w;
        const tw = KINDS[t.kind].writeWeight;
        const unit = waiting > 0 ? (b.r + b.w * tw) / waiting : 1;
        const tcap = capacityOf(t, rt);
        const free = Math.max(0, tcap * 0.95 - (rt.direct.get(t.id) ?? 0) - (reserved.get(t.id) ?? 0));
        const deliver = Math.min(waiting / dt, free / unit);
        const frac = waiting > 0 ? (deliver * dt) / waiting : 0;
        const dr = (b.r * frac) / dt;
        const dw = (b.w * frac) / dt;
        b.r -= dr * dt;
        b.w -= dw * dt;
        const max = n.maxBacklog ?? 2_000_000;
        const left = b.r + b.w;
        if (left > max) {
          expired += (left - max) / dt;
          b.r *= max / left;
          b.w *= max / left;
        }
        rt.eb.set(e.id, b);
        add(inR, t.id, dr);
        add(inW, t.id, dw);
        add(fromQueue, t.id, dr + dw * tw);
        add(reserved, t.id, (dr + dw) * unit);
        add(hint, t.id, (arriveR + arriveW) * unit + ((b.r + b.w) * unit) / 5);
        edges[e.id] = { r: dr, w: dw };
        backlog += b.r + b.w;
        growth += arriveR + arriveW - dr - dw;
        if (b.r + b.w > 1) lag = Math.max(lag, deliver > 0 ? (b.r + b.w) / deliver : Infinity);
      }
      stat.backlog = backlog;
      stat.lagSec = lag;
      stat.growth = growth;
      stat.expired = expired;
      if (expired > 0) stat.status = 'overloaded';
      else if (growth > 1 && backlog > 50 && stat.status !== 'down') stat.status = 'hot';
      continue;
    }

    // Everything else calls every matching dependency for each request it serves.
    let rOut = sr;
    const wOut = sw;
    if (n.kind === 'cache' || n.kind === 'cdn') rOut = sr * (1 - clamp(n.hitRatio ?? 0, 0, 1));

    // Cache-aside: a read answered by a cache does not go on to the databases.
    let miss = 1;
    for (const e of list) {
      const t = byId.get(e.to) as SimNode;
      if (t.kind !== 'cache' || e.async || !allows(e, 'r')) continue;
      const available = t.down ? 0 : 1 - (rt.dropP.get(t.id) ?? 0);
      const readThrough = (outs.get(t.id) as SimEdge[]).some((x) => !x.async && allows(x, 'r'));
      const hit = readThrough ? 1 : clamp(t.hitRatio ?? 0, 0, 1);
      miss *= 1 - hit * available * Math.min(1, e.ratio);
    }
    for (const e of list) {
      const t = byId.get(e.to) as SimNode;
      let fr = allows(e, 'r') ? rOut * e.ratio : 0;
      const fw = allows(e, 'w') ? wOut * e.ratio : 0;
      if (!e.async && isDatastore(t.kind)) fr *= miss;
      add(inR, t.id, fr);
      add(inW, t.id, fw);
      edges[e.id] = { r: fr, w: fw };
    }
  }

  // Forget state for things that no longer exist.
  for (const key of rt.q.keys()) if (!byId.has(key)) rt.q.delete(key);
  for (const key of rt.eb.keys()) if (!idx.edgeById.has(key)) rt.eb.delete(key);

  return { time: rt.time, nodes, edges, offeredR, offeredW, cost, cyclic: idx.cyclic };
}

// ---------------------------------------------------------------------------------------------
// Request sampler
// ---------------------------------------------------------------------------------------------

export interface WalkResult {
  ok: boolean;
  lat: number;
  cls: Cls;
  trace?: Step[];
}

interface Ctx {
  idx: Index;
  snap: Snapshot;
  rnd: () => number;
  trace: Step[] | null;
  async: boolean;
}

interface Visit {
  ok: boolean;
  lat: number;
  /** A read was answered from cache, so sibling database reads can be skipped. */
  hit: boolean;
  /** The node that answered was itself a cache with the data in memory. */
  direct: boolean;
}

/** How long a particle pauses inside a node. Log-scaled so 1 ms and 1 s are both visible. */
const pauseFor = (ms: number) => Math.min(650, 30 + 42 * Math.log2(1 + ms / 4));

function hopMs(from: SimNode, to: SimNode): number {
  if (from.kind === 'client') return to.kind === 'cdn' || to.kind === 'dns' ? Math.min(10, from.latency) : from.latency;
  if (from.kind === 'cdn') return 25;
  return 0.5;
}

function callEdge(ctx: Ctx, from: SimNode, e: SimEdge, cls: Cls, depth: number): Visit {
  const to = ctx.idx.byId.get(e.to) as SimNode;
  ctx.trace?.push({ k: 'move', e: e.id, d: 1, c: ctx.async ? 'async' : cls });
  const res = visit(ctx, to, cls, depth + 1);
  let c: TraceColor = 'ok';
  if (!res.ok) c = 'err';
  else if (res.direct) c = 'hit';
  ctx.trace?.push({ k: 'move', e: e.id, d: -1, c });
  return { ok: res.ok, lat: res.lat + hopMs(from, to), hit: res.hit, direct: false };
}

function callAll(ctx: Ctx, n: SimNode, cls: Cls, depth: number): Visit {
  const list = ctx.idx.outs.get(n.id) as SimEdge[];
  let lat = 0;
  let skipData = false;
  for (const e of list) {
    if (e.async || !allows(e, cls)) continue;
    const t = ctx.idx.byId.get(e.to) as SimNode;
    if (skipData && isDatastore(t.kind)) continue;
    let calls = Math.floor(e.ratio);
    if (ctx.rnd() < e.ratio - calls) calls += 1;
    if (calls <= 0) continue;
    const actual = Math.min(calls, ctx.trace ? 2 : 3);
    let sum = 0;
    for (let i = 0; i < actual; i += 1) {
      const res = callEdge(ctx, n, e, cls, depth);
      sum += res.lat;
      if (!res.ok) {
        // A failed cache is treated as a miss. Any other failed dependency fails the request.
        if (t.kind === 'cache') continue;
        return { ok: false, lat: lat + sum, hit: false, direct: false };
      }
      if (t.kind === 'cache' && cls === 'r' && res.hit) skipData = true;
    }
    if (calls > actual && t.kind !== 'cache') {
      // Calls beyond the ones walked still have to succeed.
      const ts = ctx.snap.nodes[t.id];
      const pFail = !ts || ts.down ? 1 : ts.dropP;
      if (pFail > 0 && ctx.rnd() > (1 - pFail) ** (calls - actual)) {
        return { ok: false, lat: lat + sum * (calls / actual), hit: false, direct: false };
      }
    }
    lat += sum * (calls / actual);
  }
  if (ctx.trace) {
    for (const e of list) {
      if (!e.async || !allows(e, cls)) continue;
      if (ctx.rnd() < Math.min(1, e.ratio)) ctx.trace.push({ k: 'spawn', e: e.id, cls });
    }
  }
  return { ok: true, lat, hit: skipData, direct: false };
}

function visit(ctx: Ctx, n: SimNode, cls: Cls, depth: number): Visit {
  const st = ctx.snap.nodes[n.id];
  const fail = (lat: number): Visit => ({ ok: false, lat, hit: false, direct: false });
  if (!st || depth > MAX_DEPTH) return fail(1);
  if (st.down) return fail(1);
  if (st.throttleP > 0 && ctx.rnd() < st.throttleP) return fail(1);
  if (st.dropP > 0 && ctx.rnd() < st.dropP) {
    ctx.trace?.push({ k: 'wait', ms: 520 });
    return fail(MAX_WAIT * 1000);
  }
  // Service time has a long tail: half fixed, half exponential.
  const lat = st.svcMs * (0.5 - 0.5 * Math.log(1 - ctx.rnd())) + st.waitMs;
  ctx.trace?.push({ k: 'wait', ms: pauseFor(lat) });

  switch (n.kind) {
    case 'lb': {
      const routes = cls === 'r' ? st.routesR : st.routesW;
      if (!routes || !routes.length) return fail(lat);
      let pick = ctx.rnd();
      let chosen = routes[routes.length - 1];
      for (const route of routes) {
        if (pick < route.p) {
          chosen = route;
          break;
        }
        pick -= route.p;
      }
      const e = ctx.idx.edgeById.get(chosen.e);
      if (!e) return fail(lat);
      const res = callEdge(ctx, n, e, cls, depth);
      return { ok: res.ok, lat: lat + res.lat, hit: false, direct: false };
    }
    case 'cache':
    case 'cdn': {
      if (cls === 'r' && ctx.rnd() < (n.hitRatio ?? 0)) return { ok: true, lat, hit: true, direct: true };
      const hasDownstream = (ctx.idx.outs.get(n.id) as SimEdge[]).some((e) => !e.async && allows(e, cls));
      if (!hasDownstream) return { ok: true, lat, hit: false, direct: false };
      const res = callAll(ctx, n, cls, depth);
      return { ok: res.ok, lat: lat + res.lat, hit: res.ok && cls === 'r', direct: false };
    }
    case 'queue':
      return { ok: true, lat, hit: false, direct: false };
    default: {
      const res = callAll(ctx, n, cls, depth);
      return { ok: res.ok, lat: lat + res.lat, hit: false, direct: false };
    }
  }
}

/** Walk one user request from a randomly chosen client through the system. */
export function sampleRequest(
  design: Design,
  snap: Snapshot,
  rnd: () => number = Math.random,
  withTrace = false,
  fromClient?: string,
): WalkResult | null {
  const idx = indexDesign(design);
  let client: SimNode | undefined;
  if (fromClient) {
    client = idx.byId.get(fromClient);
  } else {
    const total = snap.offeredR + snap.offeredW;
    if (total <= 0) return null;
    let pick = rnd() * total;
    for (const n of design.nodes) {
      if (n.kind !== 'client') continue;
      const load = snap.nodes[n.id]?.load ?? 0;
      if (pick < load) {
        client = n;
        break;
      }
      pick -= load;
    }
  }
  if (!client) return null;
  const st = snap.nodes[client.id];
  if (!st || st.load <= 0) return null;
  const list = idx.outs.get(client.id) as SimEdge[];
  if (!list.some((e) => !e.async)) return null;

  const cls: Cls = rnd() < st.inR / st.load ? 'r' : 'w';
  const ctx: Ctx = { idx, snap, rnd, trace: withTrace ? [] : null, async: false };
  const res = callAll(ctx, client, cls, 0);
  return { ok: res.ok, lat: res.lat, cls, trace: ctx.trace ?? undefined };
}

/** Path of a background message travelling along an async connection (queue delivery, replication). */
export function asyncTrace(
  design: Design,
  snap: Snapshot,
  edgeId: string,
  cls: Cls,
  rnd: () => number = Math.random,
): Step[] | null {
  const idx = indexDesign(design);
  const e = idx.edgeById.get(edgeId);
  if (!e) return null;
  const to = idx.byId.get(e.to) as SimNode;
  const trace: Step[] = [{ k: 'move', e: e.id, d: 1, c: 'async' }];
  const ctx: Ctx = { idx, snap, rnd, trace, async: true };
  visit(ctx, to, cls, 1);
  return trace;
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}
