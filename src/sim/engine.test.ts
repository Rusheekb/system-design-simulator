import { describe, expect, it } from 'vitest';
import { makeNode } from '../catalog';
import { analyze } from '../insights';
import { SAMPLES } from '../samples';
import type { Design, SimEdge, SimNode } from '../types';
import { indexDesign } from './engine';
import { Simulation } from './runner';

/** Deterministic random numbers so percentile assertions do not flake. */
function seeded(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const node = (id: string, kind: SimNode['kind'], o: Partial<SimNode> = {}): SimNode => ({ ...makeNode(kind, 0, 0, o), id, label: id });
const edge = (from: string, to: string, o: Partial<SimEdge> = {}): SimEdge => ({
  id: `${from}>${to}`, from, to, traffic: 'all', ratio: 1, async: false, ...o,
});

function run(design: Design, seconds = 20, mult = 1) {
  const sim = new Simulation(seeded());
  sim.run(design, seconds, mult);
  return sim;
}

const patch = (d: Design, id: string, p: Partial<SimNode>): Design => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...p } : n)) });

describe('flow model', () => {
  const base = (): Design => ({
    nodes: [
      node('c', 'client', { rps: 1000, readRatio: 0.8 }),
      node('svc', 'service', { instances: 2, capacity: 1000, latency: 10 }),
      node('db', 'sql', { instances: 1, capacity: 4000, latency: 5 }),
    ],
    edges: [edge('c', 'svc'), edge('svc', 'db')],
  });

  it('serves everything when there is headroom', () => {
    const sim = run(base());
    expect(sim.metrics.success).toBe(1);
    expect(sim.snap?.nodes.svc.util).toBeCloseTo(0.5, 2);
    // 800 reads + 200 writes at 4 units each
    expect(sim.snap?.nodes.db.load).toBeCloseTo(1600, 0);
  });

  it('builds a queue first and drops requests only once it is full', () => {
    const sim = new Simulation(seeded());
    const d = patch(base(), 'svc', { instances: 1, capacity: 800 });
    sim.run(d, 1);
    expect(sim.snap?.nodes.svc.dropP).toBe(0);
    expect(sim.snap?.nodes.svc.waitMs).toBeGreaterThan(100);
    sim.run(d, 20);
    expect(sim.snap?.nodes.svc.dropP).toBeCloseTo(0.2, 2);
    expect(sim.metrics.success).toBeGreaterThan(0.75);
    expect(sim.metrics.success).toBeLessThan(0.85);
    expect(sim.metrics.p50).toBeGreaterThan(1000);
  });

  it('fails every request when the only path is down', () => {
    const sim = run(patch(base(), 'svc', { down: true }));
    expect(sim.metrics.success).toBe(0);
  });

  it('a load balancer routes around a dead backend', () => {
    const d: Design = {
      nodes: [
        node('c', 'client', { rps: 600, readRatio: 1 }),
        node('lb', 'lb'),
        node('a', 'service', { instances: 1, capacity: 1000 }),
        node('b', 'service', { instances: 1, capacity: 1000, down: true }),
      ],
      edges: [edge('c', 'lb'), edge('lb', 'a'), edge('lb', 'b')],
    };
    const sim = run(d);
    expect(sim.metrics.success).toBe(1);
    expect(sim.snap?.nodes.a.inR).toBeCloseTo(600, 0);
    // Without health checks half the traffic is sent to the dead server.
    const blind = run(patch(d, 'lb', { healthChecks: false }));
    expect(blind.metrics.success).toBeGreaterThan(0.4);
    expect(blind.metrics.success).toBeLessThan(0.6);
  });

  it('cache-aside: hits skip the database, and a dead cache sends everything to it', () => {
    const d: Design = {
      nodes: [
        node('c', 'client', { rps: 1000, readRatio: 1 }),
        node('svc', 'service', { instances: 4, capacity: 1000 }),
        node('cache', 'cache', { hitRatio: 0.9 }),
        node('db', 'sql', { capacity: 4000 }),
      ],
      edges: [edge('c', 'svc'), edge('svc', 'cache'), edge('svc', 'db')],
    };
    expect(run(d).snap?.nodes.db.inR).toBeCloseTo(100, 0);
    const cold = run(patch(d, 'cache', { down: true }));
    expect(cold.snap?.nodes.db.inR).toBeCloseTo(1000, 0);
    expect(cold.metrics.success).toBe(1);
  });

  it('a queue absorbs overload as backlog instead of errors', () => {
    const d: Design = {
      nodes: [
        node('c', 'client', { rps: 500, readRatio: 0 }),
        node('svc', 'service', { instances: 2, capacity: 1000 }),
        node('q', 'queue'),
        node('w', 'worker', { instances: 1, capacity: 100 }),
      ],
      edges: [edge('c', 'svc'), edge('svc', 'q'), edge('q', 'w')],
    };
    const sim = run(d, 10);
    expect(sim.metrics.success).toBe(1);
    expect(sim.snap?.nodes.w.dropP).toBe(0);
    // 500 in, 95 out, for 10 seconds
    expect(sim.snap?.nodes.q.backlog).toBeGreaterThan(3900);
    expect(sim.snap?.nodes.q.backlog).toBeLessThan(4200);
    expect(sim.metrics.maxLag).toBeGreaterThan(30);
  });

  it('autoscaling adds instances with a delay and removes the errors', () => {
    const d = patch(base(), 'svc', { instances: 1, capacity: 500, autoscale: true, maxInstances: 10 });
    const sim = new Simulation(seeded());
    sim.run(d, 1);
    expect(sim.snap?.nodes.svc.instances).toBe(1);
    sim.run(d, 30);
    expect(sim.snap?.nodes.svc.instances).toBe(3);
    expect(sim.metrics.success).toBe(1);
  });

  it('a gateway rate limit refuses the excess and protects what is behind it', () => {
    const d: Design = {
      nodes: [
        node('c', 'client', { rps: 4000, readRatio: 1 }),
        node('gw', 'gateway', { rateLimit: 1000 }),
        node('svc', 'service', { instances: 2, capacity: 1000 }),
      ],
      edges: [edge('c', 'gw'), edge('gw', 'svc')],
    };
    const sim = run(d);
    expect(sim.snap?.nodes.gw.throttleP).toBeCloseTo(0.75, 2);
    expect(sim.snap?.nodes.svc.util).toBeCloseTo(0.5, 2);
    expect(sim.metrics.success).toBeGreaterThan(0.2);
    expect(sim.metrics.success).toBeLessThan(0.3);
    expect(sim.metrics.p99).toBeLessThan(400);
  });

  it('ignores a connection that closes a loop', () => {
    const d = base();
    d.edges.push(edge('db', 'svc'));
    expect(indexDesign(d).cyclic).toBe(true);
    const sim = run(d, 5);
    expect(sim.metrics.success).toBe(1);
    expect(analyze(d, sim.snap, sim.metrics).some((i) => i.id === 'cycle')).toBe(true);
  });
});

describe('sample architectures', () => {
  for (const sample of SAMPLES) {
    describe(sample.name, () => {
      it('is healthy before any experiment', () => {
        const d = sample.design();
        const ids = new Set(d.nodes.map((n) => n.id));
        expect(ids.size).toBe(d.nodes.length);
        for (const e of d.edges) expect(ids.has(e.from) && ids.has(e.to)).toBe(true);
        for (const step of sample.walkthrough) for (const id of step.focus) expect(ids.has(id), `walkthrough focus ${id}`).toBe(true);
        const sim = run(d, 15);
        expect(sim.metrics.success).toBeGreaterThan(0.999);
        expect(sim.metrics.maxLag).toBeLessThan(1);
        expect(analyze(d, sim.snap, sim.metrics).filter((i) => i.severity === 'critical')).toEqual([]);
      });

      for (const ex of sample.experiments) {
        it(`experiment "${ex.title}" changes the system without meeting its own goal`, () => {
          let d = sample.design();
          let mult = 1;
          const ids = new Set(d.nodes.map((n) => n.id));
          for (const a of ex.actions) {
            if (a.t === 'traffic') mult = a.mult;
            else {
              expect(ids.has(a.id)).toBe(true);
              d = patch(d, a.id, a.patch);
            }
          }
          const sim = run(d, 25, mult);
          const problems = analyze(d, sim.snap, sim.metrics).filter((i) => i.severity !== 'info');
          // "A video goes viral" is the one experiment that is meant to be uneventful.
          if (ex.id === 'viral' && sample.id === 'video') {
            expect(sim.metrics.success).toBeGreaterThan(0.99);
            return;
          }
          expect(problems.length).toBeGreaterThan(0);
          if (ex.goal && sim.snap) {
            expect(ex.goal.check({ design: d, snap: sim.snap, metrics: sim.metrics, trafficMult: mult })).toBe(false);
          }
        });
      }
    });
  }

  it('the documented fixes reach their goals', () => {
    const check = (sampleId: string, exId: string, fix: (d: Design) => Design, seconds = 60) => {
      const sample = SAMPLES.find((s) => s.id === sampleId);
      const ex = sample?.experiments.find((x) => x.id === exId);
      if (!sample || !ex?.goal) throw new Error(`missing ${sampleId}/${exId}`);
      let d = sample.design();
      let mult = 1;
      for (const a of ex.actions) {
        if (a.t === 'traffic') mult = a.mult;
        else d = patch(d, a.id, a.patch);
      }
      d = fix(d);
      const sim = run(d, seconds, mult);
      expect(ex.goal.check({ design: d, snap: sim.snap!, metrics: sim.metrics, trafficMult: mult }), `${sampleId}/${exId}`).toBe(true);
    };
    const auto = { autoscale: true };
    check('starter', 'launch', (d) => patch(d, 'web', { instances: 5 }));
    check('starter', 'growth', (d) => ({
      nodes: [...patch(d, 'web', { instances: 18 }).nodes, node('cache', 'cache', { hitRatio: 0.8 })],
      edges: [...d.edges, edge('web', 'cache')],
    }));
    check('url-shortener', 'cache-down', (d) => patch(d, 'replica', { instances: 4 }));
    check('url-shortener', 'viral', (d) => patch(patch(d, 'api', auto), 'replica', { instances: 3 }));
    check('news-feed', 'celebrity', (d) => patch(d, 'fanw', auto));
    check('news-feed', 'cache-down', (d) => patch(d, 'posts', { instances: 8 }));
    check('news-feed', 'peak', (d) => patch(patch(d, 'feed', auto), 'fanw', auto));
    check('chat', 'new-year', (d) => patch(patch(patch(d, 'ws', auto), 'chat', auto), 'deliver', auto));
    check('video', 'cdn-cold', (d) => patch(d, 'origin', auto));
    check('video', 'upload-surge', (d) => patch(d, 'tw', auto));
    check('ride-hailing', 'rush', (d) => patch(patch(patch(patch(d, 'loc', auto), 'ride', auto), 'match', auto), 'recorder', auto));
    check('flash-sale', 'rate-limited', (d) =>
      patch(patch(patch(patch(d, 'catalog', auto), 'order', auto), 'inv', { instances: 2 }), 'gw', { rateLimit: 0 }),
    );
    check('flash-sale', 'slow-payments', (d) => patch(d, 'pay', { instances: 8 }));
  });
});
