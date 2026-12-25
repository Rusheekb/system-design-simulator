import { e, n, type Sample } from './types';

export const starter: Sample = {
  id: 'starter',
  name: 'Single server',
  tagline: 'Grow one box into a scalable system, one bottleneck at a time',
  level: 'Start here',
  prompt:
    'You have launched a small web app on one server with one database. It works. Now make it survive failures and growth. This is the path most interview answers follow, so build it by hand once.',
  requirements: [
    'Serve a read-heavy web app: 9 reads for every write.',
    'Stay available when any one server fails.',
    'Handle 20 times the launch traffic without errors.',
    'Keep 99th percentile latency under half a second.',
  ],
  estimates: [
    ['Launch traffic', '300 requests/s'],
    ['Read to write ratio', '9 : 1'],
    ['One web server', '≈ 500 requests/s'],
    ['One SQL primary', '≈ 4,000 reads/s, or 1,000 writes/s'],
  ],
  design: () => ({
    nodes: [
      n('users', 'client', 'Users', 0, 1, { rps: 300, readRatio: 0.9 }),
      n('web', 'service', 'Web server', 1.4, 1, { instances: 1, capacity: 500, latency: 30, maxInstances: 24 }),
      n('db', 'sql', 'Database', 2.8, 1, { instances: 1, capacity: 4000, latency: 8 }),
    ],
    edges: [e('users', 'web'), e('web', 'db')],
  }),
  walkthrough: [
    {
      title: 'One box does everything',
      body: 'Each dot is a request. Blue dots are reads and orange dots are writes. They travel from the users to the web server, on to the database, and back. The bar on each component shows how much of its capacity is in use.',
      focus: ['users', 'web', 'db'],
    },
    {
      title: 'Two problems hide in this picture',
      body: 'The web server is a single point of failure: if it stops, everything stops. It is also a ceiling: one instance serves about 500 requests per second and you are already at 60 percent. The Insights tab lists both.',
      focus: ['web'],
    },
    {
      title: 'Scale up or scale out',
      body: 'A bigger machine (scaling up) buys time but still fails as one unit. More machines behind a load balancer (scaling out) give capacity and redundancy together. That works because the web tier is stateless: all data lives in the database.',
      focus: ['web'],
    },
    {
      title: 'The database is next',
      body: 'Once the web tier scales, the load lands on the database. A write costs about four times as much as a read here. The standard relief, in order: a cache for repeated reads, read replicas, then sharding for writes.',
      focus: ['db'],
    },
    {
      title: 'Now build it yourself',
      body: 'Open Experiments. Each one breaks this design in a specific way and gives you a goal to reach by changing the design. Drag components from the left, pull a connection from the edge of one component to another, and select anything to tune it.',
      focus: [],
    },
  ],
  experiments: [
    {
      id: 'crash',
      title: 'Crash the only server',
      setup: 'Takes the web server down.',
      actions: [{ t: 'node', id: 'web', patch: { down: true } }],
      watch: 'Every request turns red at the users and the success rate falls to zero. The database is healthy and idle.',
      why: 'Any component with no alternative is a single point of failure. Redundancy needs at least two of something and a way to route around the broken one.',
      challenge:
        'Bring the server back. Add a Load balancer and a second Service. Delete the direct Users to Web server connection, then connect Users → Load balancer → both services → Database. Take one service down again.',
      goal: {
        label: 'At least 99% success while one service is down',
        check: (c) => c.design.nodes.some((x) => x.kind === 'service' && x.down) && c.metrics.success >= 0.99 && c.metrics.offered > 0,
      },
    },
    {
      id: 'launch',
      title: 'Launch day: 5× traffic',
      setup: 'Raises traffic to five times normal, 1,500 requests per second.',
      actions: [
        { t: 'node', id: 'web', patch: { down: false } },
        { t: 'traffic', mult: 5 },
      ],
      watch: 'The web server bar passes 100 percent. Latency climbs for a couple of seconds while its queue fills, and only then do errors start.',
      why: 'An overloaded server slows down before it fails. Rising tail latency is the early warning. Size each tier for peak traffic with headroom, not for the average.',
      challenge: 'Select the web tier and add instances, or switch on autoscaling and watch it react with a delay.',
      goal: {
        label: 'At 5× traffic: 99% success and p99 under 300 ms',
        check: (c) => c.trafficMult >= 5 && c.metrics.success >= 0.99 && (c.metrics.p99 ?? 1e9) < 300,
      },
    },
    {
      id: 'growth',
      title: 'A year later: 20× traffic',
      setup: 'Raises traffic to twenty times normal, 6,000 requests per second.',
      actions: [
        { t: 'node', id: 'web', patch: { down: false } },
        { t: 'traffic', mult: 20 },
      ],
      watch: 'Fix the web tier first. The bottleneck then moves to the database, which needs about 7,800 units of capacity and has 4,000.',
      why: 'Fixing one bottleneck exposes the next. For a read-heavy app the cheapest database relief is a cache: most reads never reach the database at all.',
      challenge:
        'Scale the web tier. Then add a Cache and connect the web tier to it. A service connected to both a cache and a database skips the database on a cache hit. Try a read replica as an alternative.',
      goal: {
        label: 'At 20× traffic: 99% success and p99 under 500 ms',
        check: (c) => c.trafficMult >= 20 && c.metrics.success >= 0.99 && (c.metrics.p99 ?? 1e9) < 500,
      },
    },
  ],
  questions: [
    {
      q: 'Why can the web tier scale out so easily while the database cannot?',
      a: 'Web servers hold no state, so any instance can answer any request and a load balancer can spread traffic freely. A database holds the state. Copies of it must be kept consistent, which is why writes funnel through one primary and scaling writes requires partitioning the data.',
    },
    {
      q: 'What would you add first: a cache or a read replica?',
      a: 'Usually a cache. It removes repeated reads entirely and is faster than any database. Replicas help when reads are diverse and do not repeat enough to cache, or when you also want a standby for failover. Both introduce staleness, so name which reads must be fresh.',
    },
    {
      q: 'Where does session state go once there are several servers?',
      a: 'Out of the servers. Store it in a shared cache or database, or put it in a signed token the client sends with each request. Sticky sessions on the load balancer also work, but lose sessions when a server dies and make load uneven.',
    },
  ],
};
