import { e, n, nodeOf, type Sample } from './types';

export const flashSale: Sample = {
  id: 'flash-sale',
  name: 'Flash sale checkout',
  tagline: 'Rate limiting, load shedding and queued order processing under a spike',
  level: 'Advanced',
  prompt:
    'Design the checkout of an online store that runs flash sales. At the announced time, traffic jumps many times over within seconds. The store must not oversell stock and must stay usable for the customers it can serve.',
  requirements: [
    'Browse products and place orders.',
    'Never sell more units than are in stock.',
    'Stay responsive during a spike of 8× normal traffic.',
    'Payment problems must not block customers from placing orders.',
  ],
  estimates: [
    ['Normal traffic', '2,500 requests/s: 2,300 browse, 200 orders'],
    ['Flash sale peak', '20,000 requests/s within seconds'],
    ['Catalog service', '5 instances × 1,000 requests/s'],
    ['Inventory DB', '≈ 1,000 stock reservations/s per shard'],
    ['Payment service', '≈ 300 payments/s'],
  ],
  design: () => ({
    nodes: [
      n('shoppers', 'client', 'Shoppers', 0, 1.5, { rps: 2500, readRatio: 0.92 }),
      n('lb', 'lb', 'Load balancer', 1, 1.5),
      n('gw', 'gateway', 'API gateway', 2, 1.5, { rateLimit: 0 }),
      n('catalog', 'service', 'Catalog service', 3, 0.7, { instances: 5, capacity: 1000, latency: 15, maxInstances: 30 }),
      n('ccache', 'cache', 'Catalog cache', 4, 0.2, { instances: 2, hitRatio: 0.9 }),
      n('cdb', 'sql', 'Catalog DB', 4, 1.2, { instances: 1, capacity: 4000, latency: 8 }),
      n('order', 'service', 'Order service', 3, 2.5, { instances: 3, capacity: 400, latency: 30, maxInstances: 12 }),
      n('inv', 'sql', 'Inventory DB', 4, 2.5, { instances: 1, capacity: 4000, latency: 8 }),
      n('oq', 'queue', 'Order queue', 3, 3.7),
      n('pay', 'worker', 'Payment service', 4, 3.7, { instances: 3, capacity: 100, latency: 300, maxInstances: 20 }),
      n('odb', 'sql', 'Orders DB', 4, 4.8, { instances: 1, capacity: 4000, latency: 8 }),
    ],
    edges: [
      e('shoppers', 'lb'),
      e('lb', 'gw'),
      e('gw', 'catalog', { traffic: 'read' }),
      e('gw', 'order', { traffic: 'write' }),
      e('catalog', 'ccache'),
      e('catalog', 'cdb'),
      e('order', 'inv'),
      e('order', 'oq'),
      e('oq', 'pay'),
      e('pay', 'odb'),
    ],
  }),
  walkthrough: [
    {
      title: 'One front door',
      body: 'Every request enters through the API gateway. It authenticates the caller and routes by type: browsing goes to the catalog service, orders go to the order service. It is also the place to refuse traffic the system cannot handle.',
      focus: ['lb', 'gw'],
    },
    {
      title: 'Browsing is cached',
      body: 'Product pages change rarely and are read constantly. The catalog service answers nine in ten requests from its cache.',
      focus: ['catalog', 'ccache', 'cdb'],
    },
    {
      title: 'Placing an order reserves stock first',
      body: 'The order service decrements stock in the inventory database inside a transaction. That single conditional update is what prevents overselling. It is the one step that must be synchronous and strongly consistent.',
      focus: ['order', 'inv'],
    },
    {
      title: 'Everything after the reservation is queued',
      body: 'Once stock is reserved, the order goes onto a queue and the customer sees a confirmation that the order was received. Payment, the order record, email and shipping all happen in the background.',
      focus: ['oq', 'pay', 'odb'],
    },
    {
      title: 'Plan for the spike, not the average',
      body: 'A flash sale is an overload by design: more people arrive than there is stock or capacity. The question is not how to serve everyone but how to stay fast and correct for those you can serve. Run the first two experiments back to back to see the difference.',
      focus: ['gw'],
    },
  ],
  experiments: [
    {
      id: 'unprotected',
      title: 'Flash sale with no protection',
      setup: 'Turns the gateway rate limit off and raises traffic to 8× normal.',
      actions: [
        { t: 'node', id: 'gw', patch: { rateLimit: 0 } },
        { t: 'traffic', mult: 8 },
      ],
      watch: 'The catalog, order service and inventory database all overload. Requests wait in queues for more than a second and most then fail. Look at p99 latency: even the customers who get through wait seconds.',
      why: 'An overloaded system does a lot of work on requests that will fail anyway. Capacity is spent on timeouts, queues stay full, and nobody gets a good experience. Recovery is slow too, because the queues have to drain first.',
    },
    {
      id: 'rate-limited',
      title: 'Same sale, with a rate limit',
      setup: 'Sets the gateway rate limit to 4,500 requests per second and keeps traffic at 8×.',
      actions: [
        { t: 'node', id: 'gw', patch: { rateLimit: 4500 } },
        { t: 'traffic', mult: 8 },
      ],
      watch: 'More than three in four requests are turned away at the gateway at once. The success rate is still low, but look at latency: admitted requests are fast again, and every tier behind the gateway is within capacity.',
      why: 'This is load shedding. Refusing excess work early and cheaply keeps the system healthy for the requests it accepts. Rejected customers get an immediate answer and can be sent to a waiting room. The limit buys stability, not capacity.',
      challenge:
        'Now add capacity so the limit can be raised. Scale the catalog and order services, shard the inventory database, then set the rate limit above 20,000 or turn it off.',
      goal: {
        label: 'At 8× traffic: at least 95% success and p99 under 400 ms',
        check: (c) => c.trafficMult >= 8 && c.metrics.success >= 0.95 && (c.metrics.p99 ?? 1e9) < 400,
      },
    },
    {
      id: 'slow-payments',
      title: 'Payment provider slows down',
      setup: 'Returns traffic to normal and degrades the payment service to a third of its capacity.',
      actions: [
        { t: 'traffic', mult: 1 },
        { t: 'node', id: 'gw', patch: { rateLimit: 0 } },
        { t: 'node', id: 'pay', patch: { degraded: true } },
      ],
      watch: 'Checkout latency and success do not change. The order queue backlog grows instead, and so does the lag before orders are paid.',
      why: 'The queue isolates customers from the slowest and least reliable dependency, a third-party payment provider. The trade-off is that the order is confirmed before it is paid, so the product needs a pending state, idempotent payment calls and a path for payments that fail later.',
      challenge: 'Add payment workers until the backlog drains.',
      goal: {
        label: 'Payments degraded, order lag under 5 s',
        check: (c) => !!nodeOf(c, 'pay')?.degraded && c.metrics.maxLag < 5 && c.snap.time > 5,
      },
    },
  ],
  questions: [
    {
      q: 'How exactly do you prevent overselling?',
      a: 'With an atomic conditional update: decrement stock where product ID matches and stock is greater than zero, and check that a row was changed. The database serializes concurrent updates. For very hot items, move the counter to an in-memory store with atomic decrement and reconcile with the database asynchronously.',
    },
    {
      q: 'Which rate limiting algorithm would you use?',
      a: 'Token bucket for most cases: it allows short bursts and enforces an average rate. Sliding window counters give smoother limits per user. Keep the counters in a shared in-memory store so that all gateway instances enforce one limit.',
    },
    {
      q: 'A customer double-clicks Buy, or the client retries after a timeout. How do you avoid two orders?',
      a: 'The client sends an idempotency key generated when the checkout page loads. The order service stores the key with the result and returns the stored result for any repeat. The same key is passed to the payment provider.',
    },
    {
      q: 'What do rejected customers see?',
      a: 'A virtual waiting room. The gateway issues a queue position and admits users at the rate the backend can handle. It is fairer than random rejection and stops the retry storm that comes from thousands of people refreshing.',
    },
  ],
};
