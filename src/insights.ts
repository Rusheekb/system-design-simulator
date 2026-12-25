import { KINDS } from './catalog';
import { fmtLag, fmtNum, fmtPct } from './format';
import type { Design, Metrics, NodeKind, Snapshot } from './types';

export type Severity = 'critical' | 'warning' | 'info';

export interface Insight {
  id: string;
  severity: Severity;
  nodeId?: string;
  title: string;
  detail: string;
  fix: string;
}

const SCALE_ADVICE: Partial<Record<NodeKind, string>> = {
  service: 'Add instances or turn on autoscaling. If one dependency is slow, the fix may be there instead.',
  worker: 'Add workers or turn on autoscaling.',
  lb: 'Add load balancer instances.',
  gateway: 'Add gateway instances, or set a rate limit so excess traffic is refused early.',
  cache: 'Add cache nodes. Check that writes are not flooding the cache.',
  sql: 'Put a cache in front of reads, send reads to replicas, or add shards. Writes cost four times as much as reads.',
  nosql: 'Add nodes. Capacity grows roughly in step with node count.',
  search: 'Add index nodes or cache popular queries.',
  cdn: 'Raise the hit ratio so fewer requests reach the origin.',
};

const SPOF_KINDS: NodeKind[] = ['lb', 'gateway', 'service', 'cache', 'sql', 'nosql', 'search'];

/** Read the current state of the simulation and explain what is wrong in plain terms. */
export function analyze(design: Design, snap: Snapshot | null, metrics: Metrics): Insight[] {
  if (!snap) return [];
  const out: Insight[] = [];
  const lbTargets = new Map<string, number>();
  for (const n of design.nodes) {
    if (n.kind !== 'lb') continue;
    const targets = design.edges.filter((e) => e.from === n.id);
    for (const e of targets) lbTargets.set(e.to, Math.max(lbTargets.get(e.to) ?? 0, targets.length));
  }

  if (snap.cyclic) {
    out.push({
      id: 'cycle', severity: 'warning', title: 'Connections form a loop',
      detail: 'At least one connection points back to a component earlier in the request path. The simulator ignores it to avoid counting requests forever.',
      fix: 'Remove the connection that closes the loop, or model the return path with a separate component.',
    });
  }

  const clients = design.nodes.filter((n) => n.kind === 'client');
  if (design.nodes.length > 0 && clients.length === 0) {
    out.push({
      id: 'no-client', severity: 'info', title: 'No traffic source',
      detail: 'Nothing is sending requests, so nothing will flow.',
      fix: 'Add a Clients component and connect it to the first component of your design.',
    });
  }
  for (const c of clients) {
    if (!design.edges.some((e) => e.from === c.id)) {
      out.push({
        id: `unconnected-${c.id}`, severity: 'info', nodeId: c.id, title: `${c.label} is not connected`,
        detail: 'This client has nowhere to send its requests.',
        fix: 'Drag from the edge of the client to the component that should receive its traffic.',
      });
    }
  }

  for (const n of design.nodes) {
    const st = snap.nodes[n.id];
    if (!st || n.kind === 'client') continue;
    const spec = KINDS[n.kind];
    const demand = st.inR + st.inW;

    if (n.down) {
      out.push({
        id: `down-${n.id}`, severity: 'critical', nodeId: n.id, title: `${n.label} is down`,
        detail: demand > 0
          ? `${fmtNum(demand)} requests per second are arriving and all of them fail here.`
          : 'Callers that depend on it fail, or route around it if they can.',
        fix: 'Bring it back up, or give its callers an alternative: a second instance behind a load balancer, a replica, or a fallback.',
      });
      continue;
    }
    if (n.degraded) {
      out.push({
        id: `degraded-${n.id}`, severity: 'warning', nodeId: n.id, title: `${n.label} is degraded`,
        detail: 'It answers five times slower than normal and has a third of its capacity. Everything that waits on it slows down too.',
        fix: 'Restore it, or protect callers with timeouts and a circuit breaker so a slow dependency fails fast.',
      });
    }
    if (st.dropP > 0.005) {
      out.push({
        id: `drop-${n.id}`, severity: 'critical', nodeId: n.id, title: `${n.label} is overloaded`,
        detail: `Demand is ${fmtNum(st.load)} per second against a capacity of ${fmtNum(st.cap)}. Its queue is full and ${fmtPct(st.dropP, 0)} of requests are dropped after waiting.`,
        fix: SCALE_ADVICE[n.kind] ?? 'Add capacity.',
      });
    } else if (st.util > 0.85 && n.kind !== 'queue') {
      const queueFed = design.edges.some((e) => e.to === n.id && design.nodes.find((x) => x.id === e.from)?.kind === 'queue');
      out.push({
        id: `hot-${n.id}`, severity: 'warning', nodeId: n.id, title: `${n.label} is running hot`,
        detail: queueFed && st.util <= 0.96
          ? `Running at ${fmtPct(st.util, 0)}: it is taking work from its queue as fast as it can.`
          : `Running at ${fmtPct(st.util, 0)} of capacity. Response time climbs steeply above 85 percent, and there is no room for a spike.`,
        fix: SCALE_ADVICE[n.kind] ?? 'Add capacity.',
      });
    }
    if (st.throttleP > 0.005) {
      out.push({
        id: `limit-${n.id}`, severity: 'warning', nodeId: n.id, title: `${n.label} is rate limiting`,
        detail: `${fmtPct(st.throttleP, 0)} of requests are refused immediately to keep traffic at ${fmtNum(n.rateLimit ?? 0)} per second.`,
        fix: 'This protects everything downstream. Raise the limit once the tiers behind it have capacity for more.',
      });
    }
    if (n.kind === 'lb') {
      const noRoute = (st.inR > 0 && !st.routesR?.length) || (st.inW > 0 && !st.routesW?.length);
      if (noRoute) {
        out.push({
          id: `noroute-${n.id}`, severity: 'critical', nodeId: n.id, title: `${n.label} has no healthy backend`,
          detail: 'Requests arrive, but there is nowhere to send them.',
          fix: 'Connect it to at least one backend that is up.',
        });
      }
    }
    if (n.kind === 'queue') {
      if ((st.expired ?? 0) > 0) {
        out.push({
          id: `expired-${n.id}`, severity: 'critical', nodeId: n.id, title: `${n.label} is losing messages`,
          detail: `The backlog reached its retention limit of ${fmtNum(n.maxBacklog ?? 0)} messages. The oldest are discarded.`,
          fix: 'Add consumers, or raise the retention limit to buy time.',
        });
      } else if ((st.growth ?? 0) > 1 && (st.backlog ?? 0) > 50) {
        out.push({
          id: `lag-${n.id}`, severity: 'warning', nodeId: n.id, title: `${n.label} is falling behind`,
          detail: `${fmtNum(st.backlog ?? 0)} messages are waiting and the backlog grows by ${fmtNum(st.growth ?? 0)} per second. Current lag: ${fmtLag(st.lagSec ?? 0)}.`,
          fix: 'Consumers are slower than producers. Scale the consumers, or accept the delay if this is a short burst.',
        });
      } else if ((st.backlog ?? 0) > 50) {
        out.push({
          id: `drain-${n.id}`, severity: 'info', nodeId: n.id, title: `${n.label} is draining its backlog`,
          detail: `${fmtNum(st.backlog ?? 0)} messages are still waiting, and the number is going down.`,
          fix: 'No action needed. More consumers would clear it sooner.',
        });
      }
      if (!design.edges.some((e) => e.from === n.id) && demand > 0) {
        out.push({
          id: `noconsumer-${n.id}`, severity: 'warning', nodeId: n.id, title: `${n.label} has no consumer`,
          detail: 'Messages are accepted but nothing reads them.',
          fix: 'Connect the queue to a worker.',
        });
      }
    }
    if (
      SPOF_KINDS.includes(n.kind) && !spec.managed && st.instances <= 1 && demand > 0 && (lbTargets.get(n.id) ?? 0) < 2
    ) {
      out.push({
        id: `spof-${n.id}`, severity: 'info', nodeId: n.id, title: `${n.label} is a single point of failure`,
        detail: n.kind === 'sql'
          ? 'One instance holds this data. If it fails, everything that writes to it fails until a replica is promoted.'
          : n.kind === 'cache'
            ? 'One cache node. If it fails, every read falls through to the store behind it at once.'
            : 'It runs as a single instance with no alternative route.',
        fix: n.kind === 'sql'
          ? 'Add a replica and plan for failover. Route reads to the replica to also gain capacity.'
          : 'Run at least two instances.',
      });
    }
  }

  if (metrics.offered > 0 && metrics.success < 0.995 && !out.some((i) => i.severity === 'critical')) {
    out.push({
      id: 'errors', severity: 'warning', title: `${fmtPct(1 - metrics.success)} of requests are failing`,
      detail: 'Queues are still filling or draining after a recent change.',
      fix: 'Give it a few seconds to settle.',
    });
  }

  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
