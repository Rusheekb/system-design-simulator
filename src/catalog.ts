import type { NodeKind, SimNode } from './types';

export type Category = 'traffic' | 'compute' | 'data' | 'messaging';

export interface KindSpec {
  kind: NodeKind;
  name: string;
  /** One line shown in the palette. */
  blurb: string;
  category: Category;
  /** Fully managed, horizontally scaled by the provider: no instance count to tune. */
  managed: boolean;
  /** Capacity units one write consumes (a read consumes 1). */
  writeWeight: number;
  /** Rough monthly cost of one instance, in dollars. */
  cost: number;
  instanceNoun: string;
  defaults: Partial<SimNode> & { instances: number; capacity: number; latency: number };
  learn: {
    what: string;
    use: string[];
    tradeoffs: string[];
    examples: string;
    tip: string;
  };
}

export const CATEGORY_LABEL: Record<Category, string> = {
  traffic: 'Traffic and edge',
  compute: 'Compute',
  data: 'Data stores',
  messaging: 'Messaging',
};

export const KINDS: Record<NodeKind, KindSpec> = {
  client: {
    kind: 'client',
    name: 'Clients',
    blurb: 'Source of traffic',
    category: 'traffic',
    managed: true,
    writeWeight: 1,
    cost: 0,
    instanceNoun: 'clients',
    defaults: { instances: 1, capacity: 0, latency: 40, rps: 1000, readRatio: 0.9 },
    learn: {
      what: 'The users, browsers, mobile apps or partner systems that send requests. In the simulator a client node is the traffic source: you set how many requests per second it sends and what share of them are reads.',
      use: [
        'Start every design here: who calls the system, how often, and with what mix of reads and writes.',
        'Use separate client nodes when groups behave differently, such as viewers and uploaders.',
      ],
      tradeoffs: [
        'A read-heavy mix rewards caching and replicas. A write-heavy mix pushes you toward queues, sharding and write-optimized stores.',
        'Clients sit far from your servers. The network round trip often costs more than the server work, which is why edge caching helps.',
      ],
      examples: 'Web browsers, iOS and Android apps, IoT devices, third-party API consumers',
      tip: 'State your traffic assumptions out loud: daily active users, requests per user, peak-to-average ratio. Every later decision follows from these numbers.',
    },
  },
  dns: {
    kind: 'dns',
    name: 'DNS',
    blurb: 'Name lookup',
    category: 'traffic',
    managed: true,
    writeWeight: 1,
    cost: 5,
    instanceNoun: 'zones',
    defaults: { instances: 1, capacity: 1_000_000, latency: 2 },
    learn: {
      what: 'Translates a hostname into the IP address of a load balancer or CDN. Clients cache the answer for the record TTL, so only a small share of requests need a lookup. Model that by giving the connection a low calls-per-request value.',
      use: [
        'Always present, usually only worth a sentence in an interview.',
        'Geo or latency-based routing sends users to the nearest region.',
        'Weighted records support gradual region failover and blue-green cutovers.',
      ],
      tradeoffs: [
        'A long TTL means fewer lookups but slow failover. A short TTL fails over quickly at the cost of more lookups.',
        'DNS cannot see server health in real time. Pair it with load balancers for fast failure handling.',
      ],
      examples: 'Amazon Route 53, Cloudflare DNS, Google Cloud DNS',
      tip: 'Mention DNS when you discuss multi-region designs: it is the first place traffic is steered between regions.',
    },
  },
  cdn: {
    kind: 'cdn',
    name: 'CDN',
    blurb: 'Edge cache near users',
    category: 'traffic',
    managed: true,
    writeWeight: 1,
    cost: 200,
    instanceNoun: 'edges',
    defaults: { instances: 1, capacity: 2_000_000, latency: 4, hitRatio: 0.9 },
    learn: {
      what: 'A global network of edge servers that keep copies of cacheable responses near users. A hit is answered at the edge with a short round trip. A miss is forwarded to your origin, and the response is stored for next time.',
      use: [
        'Static assets: images, video segments, JavaScript, CSS.',
        'Public responses that many users share and that can be a little stale.',
        'Absorbing traffic spikes and shielding the origin from them.',
      ],
      tradeoffs: [
        'Invalidation is slow and coarse. Prefer versioned URLs over purging.',
        'Personalized or frequently changing responses see low hit ratios and little benefit.',
        'When the cache is cold or misconfigured, the full load lands on the origin at once.',
      ],
      examples: 'Cloudflare, Amazon CloudFront, Akamai, Fastly',
      tip: 'Say what is cacheable, for how long, and how it is invalidated. Then say what happens to the origin when the hit ratio drops.',
    },
  },
  lb: {
    kind: 'lb',
    name: 'Load balancer',
    blurb: 'Spreads requests',
    category: 'traffic',
    managed: false,
    writeWeight: 1,
    cost: 25,
    instanceNoun: 'instances',
    defaults: { instances: 2, capacity: 50_000, latency: 1, algorithm: 'round-robin', healthChecks: true },
    learn: {
      what: 'Sends each request to one of several backends. It spreads load, hides individual servers from clients, and with health checks stops sending traffic to servers that have failed.',
      use: [
        'In front of any tier that runs more than one instance.',
        'To take servers out of rotation for deploys or after failures.',
        'To terminate TLS in one place.',
      ],
      tradeoffs: [
        'Round robin is simple but ignores how busy each backend is. Least connections adapts to slow or small backends.',
        'Layer 4 balancing is fast and protocol-agnostic. Layer 7 can route by path or header but costs more per request.',
        'The balancer itself must be redundant, or it becomes the single point of failure it was meant to remove.',
      ],
      examples: 'NGINX, HAProxy, AWS Application and Network Load Balancers, Envoy',
      tip: 'Each connection out of a load balancer carries a share of the traffic, never a copy. Connect several backends to see the split, then take one down.',
    },
  },
  gateway: {
    kind: 'gateway',
    name: 'API gateway',
    blurb: 'Routing and rate limits',
    category: 'traffic',
    managed: false,
    writeWeight: 1,
    cost: 60,
    instanceNoun: 'instances',
    defaults: { instances: 2, capacity: 20_000, latency: 3, rateLimit: 0 },
    learn: {
      what: 'A single entry point that routes each request to the right backend service and handles cross-cutting work: authentication, rate limiting, request validation and logging.',
      use: [
        'Microservice backends that need one public API.',
        'Rate limiting to protect services from abusive or runaway clients.',
        'Splitting traffic by type. Give a connection a reads-only or writes-only filter to model this.',
      ],
      tradeoffs: [
        'One more hop adds a few milliseconds to every request.',
        'Rate limiting returns errors to some users on purpose so the system stays up for the rest.',
        'Too much logic in the gateway turns it into a bottleneck for every team.',
      ],
      examples: 'Kong, Amazon API Gateway, Apigee, Envoy-based gateways',
      tip: 'When asked how you would protect the system from a traffic spike, rate limiting at the gateway is the first answer. Turn on the limit here and compare the error pattern with an unprotected overload.',
    },
  },
  service: {
    kind: 'service',
    name: 'Service',
    blurb: 'Stateless app servers',
    category: 'compute',
    managed: false,
    writeWeight: 1,
    cost: 70,
    instanceNoun: 'instances',
    defaults: { instances: 2, capacity: 1000, latency: 20, autoscale: false, maxInstances: 12 },
    learn: {
      what: 'Application servers that run your business logic. They keep no data of their own between requests, so any instance can serve any request and you scale by adding instances.',
      use: [
        'Every tier that handles requests: web servers, API servers, domain microservices.',
        'A service calls each of its dependencies for each request. Connect it to a cache and a database to get cache-aside: a cache hit skips the database read.',
      ],
      tradeoffs: [
        'Stateless servers scale and recover easily, but all state must live in a cache or database.',
        'Autoscaling follows demand with a delay of minutes. Sudden spikes still need headroom or a queue.',
        'Each synchronous dependency adds its latency and its failure rate to yours.',
      ],
      examples: 'Containers on Kubernetes or ECS, VMs behind an autoscaling group, serverless functions',
      tip: 'Latency climbs steeply as a tier approaches full utilization, long before requests fail. Aim for 50 to 70 percent at peak.',
    },
  },
  worker: {
    kind: 'worker',
    name: 'Worker',
    blurb: 'Background jobs',
    category: 'compute',
    managed: false,
    writeWeight: 1,
    cost: 70,
    instanceNoun: 'instances',
    defaults: { instances: 2, capacity: 200, latency: 80, autoscale: false, maxInstances: 20 },
    learn: {
      what: 'Background processes that pull jobs from a queue and work through them at their own pace. Users do not wait for them, so slow or heavy work belongs here.',
      use: [
        'Slow work: video transcoding, image resizing, sending email and push notifications.',
        'Fan-out: copying one event to many places, such as writing a post into every follower feed.',
        'Retrying work that depends on unreliable external services.',
      ],
      tradeoffs: [
        'Results arrive later, so the product must tolerate a delay.',
        'Jobs can run twice after a failure. Handlers must be idempotent.',
        'If workers are slower than producers for long, the backlog and the delay grow without bound.',
      ],
      examples: 'Celery, Sidekiq, Kafka consumers, AWS Lambda triggered by SQS',
      tip: 'Workers pull only what they can handle, so they never drop work under load. The backlog on the queue shows how far behind they are.',
    },
  },
  cache: {
    kind: 'cache',
    name: 'Cache',
    blurb: 'Hot data in memory',
    category: 'data',
    managed: false,
    writeWeight: 1,
    cost: 120,
    instanceNoun: 'nodes',
    defaults: { instances: 1, capacity: 50_000, latency: 1, hitRatio: 0.8 },
    learn: {
      what: 'An in-memory key-value store that answers in under a millisecond. Keeping hot data here takes most of the read load off slower databases.',
      use: [
        'Read-heavy data that is expensive to compute or fetch and tolerable to serve slightly stale.',
        'Sessions, rate-limit counters, leaderboards, precomputed feeds.',
        'Cache-aside: connect a service to both a cache and a database. A hit skips the database.',
      ],
      tradeoffs: [
        'Cached data can be stale. You need an expiry or invalidation plan.',
        'When a cache fails or restarts empty, every read falls through to the database at once.',
        'Memory is costly, so an eviction policy decides what stays.',
      ],
      examples: 'Redis, Memcached, Amazon ElastiCache',
      tip: 'Always answer two questions: how is the cache invalidated, and what happens when it is empty? Take this node down to see the second.',
    },
  },
  sql: {
    kind: 'sql',
    name: 'SQL database',
    blurb: 'Relational, ACID',
    category: 'data',
    managed: false,
    writeWeight: 4,
    cost: 400,
    instanceNoun: 'shards',
    defaults: { instances: 1, capacity: 4000, latency: 8 },
    learn: {
      what: 'A relational database with schemas, joins and ACID transactions. One primary accepts writes. Read replicas copy its data and serve reads.',
      use: [
        'Data with relationships and integrity rules: users, orders, payments, inventory.',
        'Anything that needs transactions or flexible queries.',
        'Read scaling with replicas: route writes to the primary and reads to replicas, with an async connection from primary to replica for replication.',
      ],
      tradeoffs: [
        'Writes all go through one primary. Scaling writes means sharding, which gives up cross-shard joins and transactions.',
        'Replicas lag behind the primary, so a read right after a write may be stale.',
        'A write costs several times what a read costs. Here one write uses four units of capacity.',
      ],
      examples: 'PostgreSQL, MySQL, Amazon Aurora, Google Cloud Spanner',
      tip: 'A reasonable default choice. Say what you would do when one primary is no longer enough: replicas for reads, then a cache, then sharding by a well-chosen key.',
    },
  },
  nosql: {
    kind: 'nosql',
    name: 'NoSQL database',
    blurb: 'Scales out writes',
    category: 'data',
    managed: false,
    writeWeight: 1,
    cost: 250,
    instanceNoun: 'nodes',
    defaults: { instances: 3, capacity: 8000, latency: 5 },
    learn: {
      what: 'A distributed database that partitions data across many nodes by key. Capacity for both reads and writes grows as you add nodes, in exchange for simpler queries and weaker consistency.',
      use: [
        'Very large or fast-growing data with simple access by key: messages, events, time series, user activity.',
        'Write-heavy workloads.',
        'Data that must stay available when nodes or regions fail.',
      ],
      tradeoffs: [
        'No joins and limited transactions. You design tables around queries.',
        'Often eventually consistent, with tunable quorum settings.',
        'A poor partition key creates hot partitions that no amount of nodes can fix.',
      ],
      examples: 'Apache Cassandra, Amazon DynamoDB, MongoDB, ScyllaDB',
      tip: 'Justify the choice from the access pattern and name the partition key. Choosing NoSQL only because it scales is a weak answer.',
    },
  },
  queue: {
    kind: 'queue',
    name: 'Message queue',
    blurb: 'Buffers work',
    category: 'messaging',
    managed: true,
    writeWeight: 1,
    cost: 150,
    instanceNoun: 'brokers',
    defaults: { instances: 1, capacity: 200_000, latency: 2, maxBacklog: 2_000_000 },
    learn: {
      what: 'A durable buffer between a producer and its consumers. The producer writes a message and moves on. Consumers pull messages when they have capacity. Each connection out of the queue is a separate consumer group that receives every message.',
      use: [
        'Decoupling slow or unreliable work from the user request.',
        'Absorbing bursts so downstream systems see a steady load.',
        'Fan-out of one event to several independent consumers.',
      ],
      tradeoffs: [
        'Processing becomes eventually consistent. Users may not see results right away.',
        'Delivery is usually at-least-once, so consumers must tolerate duplicates.',
        'A growing backlog hides a capacity problem until the delay becomes visible to users.',
      ],
      examples: 'Apache Kafka, RabbitMQ, Amazon SQS, Google Pub/Sub',
      tip: 'Watch the backlog and lag on this node. Take a consumer down: producers stay healthy and messages wait. That isolation is the reason queues exist.',
    },
  },
  storage: {
    kind: 'storage',
    name: 'Object storage',
    blurb: 'Durable file storage',
    category: 'data',
    managed: true,
    writeWeight: 1,
    cost: 100,
    instanceNoun: 'buckets',
    defaults: { instances: 1, capacity: 200_000, latency: 30 },
    learn: {
      what: 'Stores files of any size as objects addressed by key, with very high durability and near-unlimited capacity. Slower per request than a database, and objects are replaced whole.',
      use: [
        'Images, video, backups, logs, data lake files.',
        'As the origin behind a CDN.',
        'Direct uploads from clients using pre-signed URLs, keeping large payloads off your servers.',
      ],
      tradeoffs: [
        'Tens of milliseconds per request. Unsuitable for small, frequent lookups.',
        'No queries beyond listing by key prefix. Keep metadata in a database.',
        'Egress and request costs add up at scale. A CDN reduces both.',
      ],
      examples: 'Amazon S3, Google Cloud Storage, Azure Blob Storage',
      tip: 'Store the file in object storage and its metadata in a database. This split comes up in almost every media design.',
    },
  },
  search: {
    kind: 'search',
    name: 'Search index',
    blurb: 'Full-text queries',
    category: 'data',
    managed: false,
    writeWeight: 2,
    cost: 300,
    instanceNoun: 'nodes',
    defaults: { instances: 2, capacity: 2000, latency: 25 },
    learn: {
      what: 'A store built around an inverted index for text search, filtering and ranking. It is a secondary copy of data that lives elsewhere, updated asynchronously.',
      use: [
        'Keyword search, autocomplete, faceted product filters.',
        'Log and event exploration.',
        'Queries a primary database handles poorly, such as fuzzy matching or relevance ranking.',
      ],
      tradeoffs: [
        'Not a source of truth. It lags the primary store and can be rebuilt from it.',
        'Indexing is expensive, so writes cost more than reads.',
        'Keeping it in sync needs a pipeline: change data capture or events through a queue.',
      ],
      examples: 'Elasticsearch, OpenSearch, Apache Solr, Algolia',
      tip: 'Explain how the index is kept up to date. An async connection from the database, or a queue with an indexing worker, are the usual answers.',
    },
  },
};

export const KIND_ORDER: NodeKind[] = [
  'client',
  'dns',
  'cdn',
  'lb',
  'gateway',
  'service',
  'worker',
  'cache',
  'sql',
  'nosql',
  'storage',
  'search',
  'queue',
];

export const isDatastore = (k: NodeKind) => k === 'sql' || k === 'nosql' || k === 'storage' || k === 'search';

export const NODE_W = 180;
export const NODE_H = 66;

let counter = 0;
export function uid(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function makeNode(kind: NodeKind, x: number, y: number, overrides: Partial<SimNode> = {}): SimNode {
  const spec = KINDS[kind];
  return {
    id: uid(kind),
    kind,
    label: spec.name,
    x,
    y,
    ...spec.defaults,
    ...overrides,
  };
}
