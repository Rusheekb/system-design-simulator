import { e, n, nodeOf, type Sample } from './types';

export const urlShortener: Sample = {
  id: 'url-shortener',
  name: 'URL shortener',
  tagline: 'Read-heavy lookups: cache-aside, read replicas and key generation',
  level: 'Classic',
  prompt:
    'Design a service that turns a long URL into a short link and redirects anyone who opens the short link. Reads outnumber writes by a wide margin and redirects must be fast.',
  requirements: [
    'Create a short link for a long URL. Each short key is unique.',
    'Redirect a short link to its original URL in under 100 ms.',
    'Redirects stay available even when link creation is down.',
    'Links are permanent unless the owner sets an expiry.',
  ],
  estimates: [
    ['New links', '200/s (≈ 500 million per month)'],
    ['Redirects', '3,800/s average, 20,000/s when a link goes viral'],
    ['Read to write ratio', '≈ 20 : 1 here, often 100 : 1'],
    ['Storage', '500 bytes × 500 M/month ≈ 3 TB per year'],
    ['Key space', '7 base-62 characters ≈ 3.5 trillion keys'],
  ],
  design: () => ({
    nodes: [
      n('users', 'client', 'Users', 0, 1.5, { rps: 4000, readRatio: 0.95 }),
      n('dns', 'dns', 'DNS', 1, 0.3),
      n('lb', 'lb', 'Load balancer', 1, 1.5),
      n('api', 'service', 'API servers', 2, 1.5, { instances: 5, capacity: 1500, latency: 6, maxInstances: 20 }),
      n('cache', 'cache', 'Redis cache', 3.1, 0, { instances: 2, hitRatio: 0.9 }),
      n('replica', 'sql', 'Read replicas', 3.1, 1, { instances: 2, capacity: 1500, latency: 6 }),
      n('primary', 'sql', 'Primary DB', 3.1, 2, { instances: 1, capacity: 4000, latency: 8 }),
      n('keygen', 'service', 'Key generator', 3.1, 3, { instances: 2, capacity: 2000, latency: 3 }),
    ],
    edges: [
      e('users', 'dns', { ratio: 0.05 }),
      e('users', 'lb'),
      e('lb', 'api'),
      e('api', 'cache'),
      e('api', 'replica', { traffic: 'read' }),
      e('api', 'primary', { traffic: 'write' }),
      e('api', 'keygen', { traffic: 'write' }),
      e('primary', 'replica', { traffic: 'write', async: true }),
    ],
  }),
  walkthrough: [
    {
      title: 'Two very different requests',
      body: 'Creating a link is a write: rare, and allowed to take a moment. Following a link is a read: twenty times more common and it must feel instant. Blue dots are redirects, orange dots are new links. The design optimizes for blue.',
      focus: ['users'],
    },
    {
      title: 'Stateless API tier behind a load balancer',
      body: 'The API servers keep no data, so the load balancer can send any request to any of them and you add instances as traffic grows. DNS is consulted only now and then because clients cache the answer.',
      focus: ['dns', 'lb', 'api'],
    },
    {
      title: 'Cache-aside for redirects',
      body: 'On a redirect the API server asks the cache first. Nine times out of ten the mapping is there and the request returns at once, shown as a teal dot. Only misses continue to the database. A few popular links account for most traffic, which is why the hit ratio is high.',
      focus: ['cache', 'api'],
    },
    {
      title: 'Split reads from writes',
      body: 'Writes go to the primary. Reads that miss the cache go to replicas, which copy the primary asynchronously (the dashed line). Read capacity grows by adding replicas, and redirects keep working if the primary fails.',
      focus: ['primary', 'replica'],
    },
    {
      title: 'Generating unique keys',
      body: 'Hashing the URL risks collisions, and checking the database for each new key is slow. A key generation service hands out ranges of pre-allocated unique IDs that are encoded in base 62. Each API server takes a range, so no two servers ever issue the same key.',
      focus: ['keygen'],
    },
  ],
  experiments: [
    {
      id: 'cache-down',
      title: 'Lose the cache',
      setup: 'Takes the Redis cache down.',
      actions: [{ t: 'node', id: 'cache', patch: { down: true } }],
      watch: 'Every redirect now reaches the read replicas: ten times their usual load. Their bar passes 100 percent, latency climbs, then errors begin.',
      why: 'A cache hides load. The tier behind it is sized for the misses, so an empty or failed cache can take the database down with it. Plan for this: run the cache as a replicated cluster, warm it before sending traffic, and keep enough database headroom or shed load.',
      challenge: 'Leave the cache down and make the system healthy anyway. How many replicas does it take, and what does that cost each month?',
      goal: {
        label: 'At least 99% success with the cache down',
        check: (c) => !!nodeOf(c, 'cache')?.down && c.metrics.success >= 0.99,
      },
    },
    {
      id: 'viral',
      title: 'A link goes viral',
      setup: 'Raises redirects to 20,000 per second. Link creation stays the same.',
      actions: [
        { t: 'node', id: 'cache', patch: { down: false } },
        { t: 'node', id: 'users', patch: { rps: 20000, readRatio: 0.99 } },
      ],
      watch: 'The API tier saturates first. After you fix it, look at the read replicas: they run hot on cache misses alone.',
      why: 'Read spikes are absorbed by stateless servers and caches, both cheap to scale. Because viral traffic concentrates on a few keys, the cache hit ratio usually rises during a spike, which helps.',
      challenge: 'Turn on autoscaling for the API servers, or add instances by hand. Then give the replicas some headroom.',
      goal: {
        label: 'At 20,000 requests/s: 99% success and p99 under 250 ms',
        check: (c) => c.metrics.offered >= 19000 && c.metrics.success >= 0.99 && (c.metrics.p99 ?? 1e9) < 250,
      },
    },
    {
      id: 'primary-down',
      title: 'Primary database fails',
      setup: 'Takes the primary database down.',
      actions: [
        { t: 'node', id: 'cache', patch: { down: false } },
        { t: 'node', id: 'primary', patch: { down: true } },
      ],
      watch: 'Orange write requests fail. Blue redirects keep succeeding from the cache and replicas. The read and write success rates under the Success tile tell the two apart.',
      why: 'Separating the read path from the write path lets the more important one survive. Redirects matter more than new links, so the design keeps them independent of the primary. Recovery means promoting a replica to primary.',
    },
  ],
  questions: [
    {
      q: 'How do you generate short keys without collisions?',
      a: 'Use a counter rather than a hash. A key generation service (or a database sequence) allocates ranges of integers to each API server, which encodes them in base 62. Seven characters cover 3.5 trillion links. To stop keys being guessable, shuffle the bits or add a random suffix.',
    },
    {
      q: 'Should the redirect be a 301 or a 302?',
      a: 'A 301 is permanent, so browsers cache it and later visits skip your service: less load, but no click analytics and no way to change the target. A 302 sends every click through you. Choose based on whether analytics matter.',
    },
    {
      q: 'SQL or NoSQL for the mappings?',
      a: 'The access pattern is a single lookup by key with no joins, which suits a key-value store and makes sharding by key straightforward. A SQL database with replicas also works at this scale. State the access pattern first, then the choice.',
    },
    {
      q: 'A user creates a link and opens it immediately, but the replica has not caught up. What happens?',
      a: 'The read misses and returns a 404. Fix it by writing the new mapping into the cache as part of creation, so the first read is a hit, or by falling back to the primary on a replica miss for recently created keys.',
    },
  ],
};
