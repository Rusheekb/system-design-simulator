import { e, n, nodeOf, type Sample } from './types';

export const newsFeed: Sample = {
  id: 'news-feed',
  name: 'Social news feed',
  tagline: 'Fan-out on write: precomputed feeds, queues and background workers',
  level: 'Classic',
  prompt:
    'Design the home feed of a social network. Users publish posts and open a feed of recent posts from the accounts they follow. Opening the feed is by far the most common action and must be fast.',
  requirements: [
    'Publish a post with optional photos or video.',
    'Load a home feed of followed accounts in under 200 ms.',
    'A new post appears in follower feeds within a few seconds.',
    'Reading the feed keeps working during posting spikes.',
  ],
  estimates: [
    ['Feed loads', '5,800/s'],
    ['New posts', '180/s, each copied to ≈ 50 follower feeds'],
    ['Feed cache writes', '180 × 50 = 9,000/s'],
    ['Media requests', '9,000/s, 95% served by the CDN'],
    ['Feed without a cache', '≈ 8 queries per load (one per group of followed accounts)'],
  ],
  design: () => ({
    nodes: [
      n('users', 'client', 'App users', 0, 1.2, { rps: 6000, readRatio: 0.97 }),
      n('media', 'client', 'Media requests', 0, 0, { rps: 9000, readRatio: 1 }),
      n('cdn', 'cdn', 'CDN', 1, 0, { hitRatio: 0.95 }),
      n('storage', 'storage', 'Media storage', 2, 0),
      n('lb', 'lb', 'Load balancer', 1, 1.2),
      n('gw', 'gateway', 'API gateway', 2, 1.2),
      n('feed', 'service', 'Feed service', 3, 1.2, { instances: 10, capacity: 1000, latency: 15, maxInstances: 30 }),
      n('post', 'service', 'Post service', 2, 3.4, { instances: 2, capacity: 800, latency: 25, maxInstances: 10 }),
      n('fcache', 'cache', 'Feed cache', 4, 1.2, { instances: 2, hitRatio: 0.92 }),
      n('posts', 'nosql', 'Post store', 3, 2.3, { instances: 3, capacity: 8000, latency: 5 }),
      n('fanq', 'queue', 'Fan-out queue', 3, 3.4),
      n('fanw', 'worker', 'Fan-out workers', 4, 3.4, { instances: 8, capacity: 40, latency: 120, maxInstances: 40 }),
      n('graph', 'nosql', 'Follower graph', 4, 4.5, { instances: 2, capacity: 8000, latency: 4 }),
    ],
    edges: [
      e('media', 'cdn'),
      e('cdn', 'storage'),
      e('users', 'lb'),
      e('lb', 'gw'),
      e('gw', 'feed', { traffic: 'read' }),
      e('gw', 'post', { traffic: 'write' }),
      e('feed', 'fcache'),
      e('feed', 'posts', { traffic: 'read', ratio: 8 }),
      e('post', 'posts', { traffic: 'write' }),
      e('post', 'fanq', { traffic: 'write' }),
      e('fanq', 'fanw'),
      e('fanw', 'graph'),
      e('fanw', 'fcache', { ratio: 50 }),
    ],
  }),
  walkthrough: [
    {
      title: 'The core decision: when is the feed assembled?',
      body: 'Assemble it when the user opens the app (fan-out on read) and every load runs many queries. Assemble it when a post is published (fan-out on write) and loads are one cache lookup, but each post triggers many writes. Feeds are read far more than posts are written, so this design does the work at write time.',
      focus: ['feed', 'fanw'],
    },
    {
      title: 'Read path: one lookup',
      body: 'The gateway sends reads to the feed service, which fetches a precomputed list of posts from the feed cache. Most loads end there. On a miss the service rebuilds the feed from the post store, which costs about eight queries.',
      focus: ['gw', 'feed', 'fcache', 'posts'],
    },
    {
      title: 'Write path: accept fast, distribute later',
      body: 'The post service saves the post and drops a message on the fan-out queue. Photos and video are uploaded straight to object storage and are not drawn here. The user gets a response right away. The expensive part has not happened yet.',
      focus: ['gw', 'post', 'posts', 'fanq'],
    },
    {
      title: 'Fan-out workers',
      body: 'Workers take each post from the queue, look up the author\'s followers and write the post into each follower\'s cached feed. One post becomes about fifty cache writes. Purple squares are this background traffic. Workers pull only what they can handle, so a burst of posts lengthens the queue and nothing fails.',
      focus: ['fanq', 'fanw', 'graph', 'fcache'],
    },
    {
      title: 'Media takes a separate road',
      body: 'Photos and video are stored once in object storage and served through a CDN. Nineteen of every twenty media requests never reach your infrastructure.',
      focus: ['media', 'cdn', 'storage'],
    },
  ],
  experiments: [
    {
      id: 'celebrity',
      title: 'Posting storm',
      setup: 'Raises posts from 180 to 900 per second. Feed loads stay about the same.',
      actions: [{ t: 'node', id: 'users', patch: { readRatio: 0.85 } }],
      watch: 'The fan-out queue backlog and lag grow. Latency and success rate barely move: users can still post and read, but new posts show up late.',
      why: 'A queue turns overload into delay. The synchronous path stays fast because it never waits for fan-out. The cost is freshness, and it is visible as lag. For accounts with millions of followers, fan-out on write is too expensive, so real systems switch to a hybrid: their posts are merged in at read time.',
      challenge: 'Scale the fan-out workers until the backlog drains. Autoscaling works well here because lag is a clear signal.',
      goal: {
        label: 'Fan-out lag under 5 s at 900 posts/s',
        check: (c) => (nodeOf(c, 'users')?.readRatio ?? 1) <= 0.86 && c.metrics.maxLag < 5 && c.metrics.success >= 0.99,
      },
    },
    {
      id: 'cache-down',
      title: 'Feed cache outage',
      setup: 'Takes the feed cache down.',
      actions: [
        { t: 'node', id: 'users', patch: { readRatio: 0.97 } },
        { t: 'node', id: 'fcache', patch: { down: true } },
      ],
      watch: 'Every feed load falls back to rebuilding from the post store at eight queries each. The post store goes from about 15 percent load to nearly double its capacity.',
      why: 'When the cache holds computed results and not just copies, losing it changes the cost of each request and not only where the request goes. Protect such caches with replication, and make the fallback cheaper: serve a shorter or older feed, or rate limit rebuilds.',
      challenge: 'Keep the cache down and make feed loads succeed. Notice how much database you need to stand in for two cache nodes.',
      goal: {
        label: 'At least 99% success with the feed cache down',
        check: (c) => !!nodeOf(c, 'fcache')?.down && c.metrics.success >= 0.99,
      },
    },
    {
      id: 'peak',
      title: 'Morning peak: 2.5× traffic',
      setup: 'Raises all traffic to two and a half times normal.',
      actions: [
        { t: 'node', id: 'fcache', patch: { down: false } },
        { t: 'node', id: 'users', patch: { readRatio: 0.97 } },
        { t: 'traffic', mult: 2.5 },
      ],
      watch: 'The feed service overloads and feed loads start failing. Media requests are unaffected because the CDN absorbs them. The fan-out queue also falls behind, quietly.',
      why: 'Different parts of a system fail in different ways under the same spike. Synchronous tiers return errors. Queued tiers fall behind. Edge-cached traffic hardly notices. Knowing which is which tells you what to scale first.',
      challenge: 'Turn on autoscaling for the feed service and the fan-out workers.',
      goal: {
        label: 'At 2.5× traffic: 99% success and fan-out lag under 5 s',
        check: (c) => c.trafficMult >= 2.5 && c.metrics.success >= 0.99 && c.metrics.maxLag < 5,
      },
    },
  ],
  questions: [
    {
      q: 'What happens when someone with 50 million followers posts?',
      a: 'Fan-out on write would mean 50 million cache writes for one post. Use a hybrid: ordinary accounts fan out on write, while posts from very large accounts are fetched at read time and merged into the precomputed feed. The follower count decides which path an account uses.',
    },
    {
      q: 'What is stored in the feed cache?',
      a: 'A bounded list of post IDs per user, newest first, typically a few hundred entries. Post bodies live in the post store and a separate post cache, so a popular post is stored once. Inactive users can be skipped during fan-out and rebuilt on their next visit.',
    },
    {
      q: 'How do you keep the feed ordered and paginated consistently?',
      a: 'Use time-sortable IDs and cursor-based pagination: the client sends the ID of the last post it saw. Offsets break when new posts arrive between page loads.',
    },
    {
      q: 'The fan-out worker crashes halfway through a post. Now what?',
      a: 'The queue redelivers the message and another worker starts over. Writes to feeds must be idempotent, for example inserting a post ID into a sorted set, so repeating them is harmless.',
    },
  ],
};
