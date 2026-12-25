import { e, n, nodeOf, type Sample } from './types';

export const chat: Sample = {
  id: 'chat',
  name: 'Chat messaging',
  tagline: 'Persistent connections, durable delivery and a write-heavy store',
  level: 'Classic',
  prompt:
    'Design a messaging app for one-to-one and small group chats. Messages are delivered in real time to online users, stored for later, and never lost once the sender sees them as sent.',
  requirements: [
    'Send and receive messages in real time, in order within a chat.',
    'A message acknowledged to the sender is never lost.',
    'Offline users get a push notification and see the message on return.',
    'Load recent history quickly when a chat is opened.',
  ],
  estimates: [
    ['Messages sent', '2,600/s (≈ 225 million per day)'],
    ['History and sync reads', '1,400/s'],
    ['Open connections', '≈ 5 million, 600,000 per gateway instance'],
    ['Recipients online', '≈ 70%. The rest get a push notification.'],
    ['Storage', '225 M × 200 bytes ≈ 45 GB per day'],
  ],
  design: () => ({
    nodes: [
      n('users', 'client', 'Chat clients', 0, 1, { rps: 4000, readRatio: 0.35 }),
      n('lb', 'lb', 'Load balancer (L4)', 1, 1),
      n('ws', 'service', 'WS gateways', 2, 1, { instances: 8, capacity: 1000, latency: 2, maxInstances: 30 }),
      n('presence', 'cache', 'Presence store', 2, 2.2, { instances: 2, hitRatio: 0.99 }),
      n('chat', 'service', 'Chat service', 3, 1, { instances: 6, capacity: 1200, latency: 8, maxInstances: 24 }),
      n('mcache', 'cache', 'Recent messages', 4, 0.45, { instances: 2, hitRatio: 0.75 }),
      n('store', 'nosql', 'Message store', 4, 1.55, { instances: 4, capacity: 8000, latency: 5 }),
      n('dq', 'queue', 'Delivery queue', 3, 2.2),
      n('deliver', 'worker', 'Delivery workers', 3, 3.3, { instances: 10, capacity: 400, latency: 15, maxInstances: 36 }),
      n('rgw', 'service', 'Recipient gateway', 4, 2.75, { instances: 8, capacity: 1000, latency: 2 }),
      n('push', 'service', 'Push notifications', 4, 3.85, { instances: 2, capacity: 1000, latency: 60 }),
    ],
    edges: [
      e('users', 'lb'),
      e('lb', 'ws'),
      e('ws', 'presence', { traffic: 'write', ratio: 0.2 }),
      e('ws', 'chat'),
      e('chat', 'mcache', { traffic: 'read' }),
      e('chat', 'store'),
      e('chat', 'dq', { traffic: 'write' }),
      e('dq', 'deliver'),
      e('deliver', 'presence', { async: false }),
      e('deliver', 'rgw', { ratio: 0.7 }),
      e('deliver', 'push', { ratio: 0.3 }),
    ],
  }),
  walkthrough: [
    {
      title: 'Connections, not requests',
      body: 'Each client holds one long-lived WebSocket to a gateway. The load balancer works at the connection level and keeps a client pinned to the gateway it connected to. Gateways are sized by open connections and message rate, not by request count.',
      focus: ['users', 'lb', 'ws'],
    },
    {
      title: 'Sending: store first, then acknowledge',
      body: 'The chat service writes the message to the message store and puts it on the delivery queue. Only then does the sender see it as sent. From that point the message survives any single failure.',
      focus: ['chat', 'store', 'dq'],
    },
    {
      title: 'A store built for writes',
      body: 'Messages are appended constantly and read back by chat and time range. That is a natural fit for a partitioned NoSQL store keyed by chat ID with messages sorted by time. Write capacity grows by adding nodes.',
      focus: ['store', 'mcache'],
    },
    {
      title: 'Delivery happens in the background',
      body: 'Delivery workers pull from the queue and look up the recipient in the presence store to find which gateway holds their connection. Online recipients get the message through that gateway. In a real system that is the same gateway fleet; it is drawn a second time here so the flow reads left to right.',
      focus: ['dq', 'deliver', 'presence', 'rgw'],
    },
    {
      title: 'Offline recipients',
      body: 'About three in ten recipients have no open connection. The worker asks the push service to notify them through the mobile platform. When they open the app, the client syncs missed messages from the store using the last message ID it saw.',
      focus: ['push', 'store'],
    },
  ],
  experiments: [
    {
      id: 'workers-down',
      title: 'Delivery workers crash',
      setup: 'Takes every delivery worker down.',
      actions: [{ t: 'node', id: 'deliver', patch: { down: true } }],
      watch: 'Senders see no errors: messages are still stored and queued. The delivery queue backlog climbs by 2,600 messages every second. Bring the workers back and watch it drain.',
      why: 'The queue separates accepting a message from delivering it. A delivery outage becomes a delay instead of data loss. This is also why delivery must be at-least-once and clients must drop duplicates by message ID.',
      challenge: 'Bring the workers back up. How long does the backlog take to clear, and what would shorten it?',
      goal: {
        label: 'Workers up and delivery lag back under 1 s',
        check: (c) => !nodeOf(c, 'deliver')?.down && c.metrics.maxLag < 1 && c.snap.time > 5,
      },
    },
    {
      id: 'new-year',
      title: 'Midnight on New Year\'s Eve: 3× traffic',
      setup: 'Raises all traffic to three times normal.',
      actions: [
        { t: 'node', id: 'deliver', patch: { down: false } },
        { t: 'traffic', mult: 3 },
      ],
      watch: 'Three tiers are too small at once: gateways, chat service and delivery workers. The first two return errors. The third falls behind.',
      why: 'Predictable peaks are handled by scaling ahead of time, because autoscaling reacts too slowly for a spike that arrives in one second. Many apps also degrade on purpose at such moments, for example by delaying read receipts and typing indicators.',
      challenge: 'Scale all three tiers, by hand or with autoscaling.',
      goal: {
        label: 'At 3× traffic: 99% success and delivery lag under 5 s',
        check: (c) => c.trafficMult >= 3 && c.metrics.success >= 0.99 && c.metrics.maxLag < 5,
      },
    },
    {
      id: 'slow-store',
      title: 'Message store degrades',
      setup: 'Makes the message store five times slower with a third of its capacity.',
      actions: [
        { t: 'traffic', mult: 1 },
        { t: 'node', id: 'deliver', patch: { down: false } },
        { t: 'node', id: 'store', patch: { degraded: true } },
      ],
      watch: 'Nothing fails, but p50 and p99 latency both jump. Every send waits on the slow store.',
      why: 'A slow dependency is often worse than a dead one. A dead one fails fast and can be routed around. A slow one ties up every caller that waits on it. Timeouts, circuit breakers and bulkheads exist to turn slow into fast failure.',
    },
  ],
  questions: [
    {
      q: 'How do you guarantee message order within a chat?',
      a: 'Assign each message a sequence number per chat on the server, either from the store or from a per-chat partition of the queue so that one consumer handles a chat at a time. Clients order by sequence number and use gaps to detect missing messages.',
    },
    {
      q: 'How does the system know which gateway a user is connected to?',
      a: 'When a connection opens, the gateway writes user ID to gateway ID in a session store such as Redis, with a short expiry refreshed by heartbeats. Delivery looks the user up there. If the entry is missing or stale, the user is treated as offline.',
    },
    {
      q: 'A gateway instance dies. What happens to its 600,000 connections?',
      a: 'They drop and clients reconnect with backoff and jitter to avoid a reconnect storm. On reconnect the client sends the last message ID it has and syncs anything missed from the store. No messages are lost because delivery was never the system of record.',
    },
    {
      q: 'How would group chats with 100,000 members change the design?',
      a: 'Per-recipient delivery becomes too expensive, the same problem as a celebrity post in a feed. Large groups switch to fan-out on read: store the message once per group and let clients pull or subscribe to the group channel.',
    },
  ],
};
