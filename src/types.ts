export type NodeKind =
  | 'client'
  | 'dns'
  | 'cdn'
  | 'lb'
  | 'gateway'
  | 'service'
  | 'worker'
  | 'cache'
  | 'sql'
  | 'nosql'
  | 'queue'
  | 'storage'
  | 'search';

/** Request class. Every request is either a read or a write for its whole journey. */
export type Cls = 'r' | 'w';

export interface SimNode {
  id: string;
  kind: NodeKind;
  label: string;
  x: number;
  y: number;
  /** Number of identical instances behind this node. */
  instances: number;
  /** Requests per second one instance can serve. */
  capacity: number;
  /** Base service time in ms. For clients: network round trip to the origin. */
  latency: number;

  /** Clients: generated traffic. */
  rps?: number;
  /** Clients: fraction of requests that are reads (0..1). */
  readRatio?: number;

  /** Cache / CDN: fraction of reads answered without going downstream (0..1). */
  hitRatio?: number;

  /** Load balancer. */
  algorithm?: 'round-robin' | 'least-conn';
  healthChecks?: boolean;

  /** API gateway: requests per second allowed through. 0 turns the limit off. */
  rateLimit?: number;

  /** Service / worker: add instances automatically under load, up to maxInstances. */
  autoscale?: boolean;
  maxInstances?: number;

  /** Queue: messages retained before the oldest are dropped. */
  maxBacklog?: number;

  /** Failure injection. */
  down?: boolean;
  degraded?: boolean;
}

export interface SimEdge {
  id: string;
  from: string;
  to: string;
  /** Which requests use this connection. */
  traffic: 'all' | 'read' | 'write';
  /** Calls made on this connection per request handled by the source. */
  ratio: number;
  /** Fire-and-forget: the caller does not wait (replication, events). */
  async: boolean;
}

export interface Design {
  nodes: SimNode[];
  edges: SimEdge[];
}

export type Status = 'idle' | 'ok' | 'warm' | 'hot' | 'overloaded' | 'limiting' | 'down';

export interface Route {
  e: string;
  p: number;
}

export interface NodeStat {
  inR: number;
  inW: number;
  outR: number;
  outW: number;
  /** Demand in capacity units per second (writes may weigh more than reads). */
  load: number;
  /** Capacity units per second currently available. */
  cap: number;
  util: number;
  instances: number;
  /** Mean time to serve a request once it reaches a worker, incl. contention. */
  svcMs: number;
  /** Time spent waiting in the node's queue. */
  waitMs: number;
  dropP: number;
  throttleP: number;
  down: boolean;
  queue: number;
  status: Status;
  routesR?: Route[];
  routesW?: Route[];
  /** Queue nodes only. */
  backlog?: number;
  lagSec?: number;
  growth?: number;
  expired?: number;
}

export interface EdgeStat {
  r: number;
  w: number;
}

export interface Snapshot {
  time: number;
  nodes: Record<string, NodeStat>;
  edges: Record<string, EdgeStat>;
  offeredR: number;
  offeredW: number;
  cost: number;
  cyclic: boolean;
}

export interface Metrics {
  offered: number;
  okRps: number;
  errRps: number;
  success: number;
  successR: number | null;
  successW: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  cost: number;
  maxLag: number;
}

export type TraceColor = 'r' | 'w' | 'ok' | 'hit' | 'err' | 'async';

export type Step =
  | { k: 'move'; e: string; d: 1 | -1; c: TraceColor }
  | { k: 'wait'; ms: number }
  | { k: 'spawn'; e: string; cls: Cls };
