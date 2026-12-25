# System design simulator

A visual, interactive way to study system design for interviews. Build an
architecture on a canvas, send live traffic through it, and watch where it
bends and breaks.

- **Drag-and-drop canvas** with 13 component types: clients, DNS, CDN, load
  balancer, API gateway, service, worker, cache, SQL, NoSQL, object storage,
  search index and message queue.
- **Live traffic simulation.** Animated requests flow along the edges while a
  capacity model computes utilization, queueing, drops, cache hits, queue lag,
  latency percentiles, success rate and running cost.
- **Seven sample architectures**, each with a walkthrough, experiments that
  break the system on purpose, a goal to fix it, and interview questions with
  model answers.
- **Inspector** for every component: live stats, tunable settings and study
  notes (what it is, when to use it, trade-offs, real examples).
- **Insights** that name the current bottlenecks, single points of failure and
  backlogs in plain language.

## Run it

```bash
npm install
npm run dev
```

Other commands:

```bash
npm run build     # type-check and build to dist/
npm run preview   # serve the production build
npm test          # run the simulation tests
```

The production build uses relative paths, so `dist/` can be served from any
static host or subfolder.

## Deploy

`.github/workflows/deploy.yml` tests, builds and publishes the app to GitHub
Pages on every push to `main`. It needs one setting: in the repository's
Settings, under Pages, set Source to **GitHub Actions**. Pull requests run the
tests and build only.

## Sample architectures

| Sample | What it teaches |
| --- | --- |
| Single server | Why one box fails: no redundancy, no headroom |
| URL shortener | Read-heavy caching, cache-aside, primary database as a single point of failure |
| News feed | Fan-out on write through a queue, celebrity posts, cache stampedes |
| Chat | Persistent connections, asynchronous delivery, slow dependencies |
| Video streaming | CDN-first delivery, transcoding pipelines, cold caches |
| Ride hailing | Write-heavy location ingest, geo index, queue lag at rush hour |
| Flash sale checkout | Rate limiting, load shedding, queued order processing |

Each sample has experiments such as "Cache goes down" or "Traffic goes viral".
Run one, read why the system failed, then edit the design until the goal on the
canvas turns green.

## Using the canvas

- Drag a component from the palette, or click it to add.
- Drag from a port on one node to another node to connect them.
- Select a node or edge to edit it in the Inspect tab. Edges can carry all
  traffic, reads only or writes only, with a call ratio, and can be marked
  asynchronous.
- Hover a node for quick actions: change instance count, take it down, degrade
  it, duplicate or delete.
- Use the traffic slider (0.25× to 20×) and the speed buttons in the top bar.
- Save / load exports the design as JSON.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| F | Fit the design to the view |
| Delete / Backspace | Delete the selection |
| Ctrl/Cmd + D | Duplicate the selection |
| Ctrl/Cmd + Z, Shift + Z or Y | Undo, redo |
| Esc | Clear the selection or close a dialog |

## How the simulation works

The model is deliberately simple. It is built to show the shape of real
behavior, not to predict production numbers.

1. **Flow model.** Ten times per simulated second, traffic is pushed through
   the graph in topological order. Each node has a capacity (instances ×
   per-instance throughput). Demand beyond capacity waits in a backlog and is
   dropped after 1.5 s. Latency rises sharply as utilization approaches 100%.
2. **Component behavior.** Caches and CDNs answer a share of reads themselves.
   A service connected to a cache and a datastore uses cache-aside: a hit skips
   the datastore read. Load balancers skip unhealthy backends. Gateways can
   rate-limit. Queues buffer work and consumers pull from them at their own
   pace, so a slow consumer shows up as growing lag rather than failed
   requests. Autoscaling adds instances after a delay.
3. **Request sampling.** Individual requests are walked through the graph using
   the flow model's probabilities. These samples produce the success rate and
   the p50 / p95 / p99 latency figures, and the same walks drive the animated
   dots.

Writes cost more than reads on some stores (SQL ×4, search index ×2). Cycles in
the graph are detected and the back edge is ignored.

## Project layout

```
src/
  catalog.ts        Component kinds, defaults and study notes
  sim/engine.ts     Flow model and request sampler
  sim/runner.ts     Simulation clock, metrics and history
  sim/particles.ts  Animated request dots
  insights.ts       Bottleneck and risk analysis
  samples/          The seven sample architectures
  components/       Canvas, palette, inspector, guide, metrics bar
  store.ts          App state, undo/redo, autosave
```

Built with React, TypeScript, Vite and zustand.
