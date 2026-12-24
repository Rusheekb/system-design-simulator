import { e, n, type Sample } from './types';

export const rideHailing: Sample = {
  id: 'ride-hailing',
  name: 'Ride hailing',
  tagline: 'A write-heavy location pipeline next to a transactional booking path',
  level: 'Advanced',
  prompt:
    'Design the backend of a ride-hailing app. Drivers report their position every few seconds. Riders see nearby drivers, request a ride and are matched with a driver within seconds.',
  requirements: [
    'Ingest a location update from every active driver every 4 seconds.',
    'Show riders nearby drivers and an arrival estimate.',
    'Match a ride request to a driver within a few seconds, exactly once.',
    'Location ingestion keeps running if booking has problems, and the reverse.',
  ],
  estimates: [
    ['Active drivers', '20,000 → 5,000 location updates/s'],
    ['Rider requests', '1,200/s: 900 lookups and 300 ride requests'],
    ['Write to read ratio', '≈ 6 : 1. This system is write-heavy.'],
    ['Geo index size', '20,000 drivers × 100 bytes: fits in memory'],
    ['Location history', '5,000/s × 100 bytes ≈ 43 GB per day'],
  ],
  design: () => ({
    nodes: [
      n('drivers', 'client', 'Driver apps', 0, 0.6, { rps: 5000, readRatio: 0 }),
      n('dlb', 'lb', 'Ingest balancer', 1, 0.6),
      n('loc', 'service', 'Location service', 2, 0.6, { instances: 6, capacity: 1500, latency: 4, maxInstances: 20 }),
      n('lstream', 'queue', 'Location stream', 3, 0),
      n('recorder', 'worker', 'Trip recorder', 4, 0, { instances: 4, capacity: 2000, latency: 10, maxInstances: 12 }),
      n('history', 'nosql', 'Location history', 4, 1.1, { instances: 3, capacity: 8000, latency: 5 }),
      n('geo', 'nosql', 'Geo index', 3, 1.3, { instances: 3, capacity: 12000, latency: 1 }),
      n('riders', 'client', 'Rider apps', 0, 2.6, { rps: 1200, readRatio: 0.75 }),
      n('rlb', 'lb', 'API balancer', 1, 2.6),
      n('ride', 'service', 'Ride service', 2, 2.6, { instances: 3, capacity: 800, latency: 20, maxInstances: 10 }),
      n('trips', 'sql', 'Trips DB', 3, 2.6, { instances: 3, capacity: 4000, latency: 8 }),
      n('mq', 'queue', 'Match queue', 2, 3.8),
      n('match', 'worker', 'Matching workers', 4, 3.2, { instances: 4, capacity: 120, latency: 150, maxInstances: 14 }),
      n('push', 'service', 'Push service', 4, 4.3, { instances: 2, capacity: 1000, latency: 60 }),
    ],
    edges: [
      e('drivers', 'dlb'),
      e('dlb', 'loc'),
      e('loc', 'geo'),
      e('loc', 'lstream'),
      e('lstream', 'recorder'),
      e('recorder', 'history'),
      e('riders', 'rlb'),
      e('rlb', 'ride'),
      e('ride', 'geo', { traffic: 'read' }),
      e('ride', 'trips', { traffic: 'read', ratio: 0.5 }),
      e('ride', 'trips', { traffic: 'write' }),
      e('ride', 'mq', { traffic: 'write' }),
      e('mq', 'match'),
      e('match', 'geo', { ratio: 3 }),
      e('match', 'trips'),
      e('match', 'push', { ratio: 2 }),
    ],
  }),
  walkthrough: [
    {
      title: 'Two systems that share one index',
      body: 'The top half ingests a constant stream of driver positions. The bottom half handles riders: lookups and bookings. They meet only at the geo index. Keeping them apart means a booking problem cannot stop location updates, and a flood of updates cannot slow bookings.',
      focus: ['drivers', 'riders', 'geo'],
    },
    {
      title: 'Location ingestion is all writes',
      body: 'Five thousand small writes arrive every second, and each replaces the previous position of one driver. The location service keeps only the latest position per driver in an in-memory geo index, partitioned by city or region.',
      focus: ['dlb', 'loc', 'geo'],
    },
    {
      title: 'Finding nearby drivers',
      body: 'The geo index divides the map into cells using geohashes or a similar grid. A nearby search reads the rider\'s cell and its neighbours. Because positions change every few seconds, the index is rebuilt continuously and never needs to be durable.',
      focus: ['geo', 'ride'],
    },
    {
      title: 'History goes through a stream',
      body: 'Every update is also appended to a stream. A recorder consumes it and writes trip traces to a NoSQL store for billing, support and analytics. If the recorder falls behind, the stream holds the data and live tracking is unaffected.',
      focus: ['lstream', 'recorder', 'history'],
    },
    {
      title: 'Booking is transactional',
      body: 'A ride request is written to a SQL database, where a driver must be assigned to exactly one trip. The request is acknowledged and queued. Matching workers search the geo index, reserve a driver in the trips database and notify both sides by push.',
      focus: ['ride', 'trips', 'mq', 'match', 'push'],
    },
  ],
  experiments: [
    {
      id: 'rush',
      title: 'Rush hour: 3× traffic',
      setup: 'Triples both driver and rider traffic.',
      actions: [{ t: 'traffic', mult: 3 }],
      watch: 'The location service and ride service overload and return errors. Matching and the trip recorder fall behind in their queues. The data stores still have room.',
      why: 'Rush hour arrives every day at the same time, so capacity is scheduled ahead of it and autoscaling covers the unexpected part. Stateless tiers and worker pools scale in minutes. Data stores do not, which is why they are given headroom up front.',
      challenge: 'Scale the location service and the ride service to stop the errors. Then scale the matching workers and the trip recorder until both queues drain.',
      goal: {
        label: 'At 3× traffic: 99% success and queue lag under 5 s',
        check: (c) => c.trafficMult >= 3 && c.metrics.success >= 0.99 && c.metrics.maxLag < 5,
      },
    },
    {
      id: 'trips-down',
      title: 'Trips database outage',
      setup: 'Takes the trips database down.',
      actions: [
        { t: 'traffic', mult: 1 },
        { t: 'node', id: 'trips', patch: { down: true } },
      ],
      watch: 'Ride requests and trip lookups fail. Driver location updates keep flowing at full speed: the top half of the diagram stays healthy.',
      why: 'This is the bulkhead pattern. The two workloads share as little as possible, so a failure stays inside one of them. Because drivers keep reporting, the geo index is current the moment booking recovers.',
    },
    {
      id: 'geo-down',
      title: 'Geo index outage',
      setup: 'Brings the trips database back and takes the geo index down.',
      actions: [
        { t: 'node', id: 'trips', patch: { down: false } },
        { t: 'node', id: 'geo', patch: { down: true } },
      ],
      watch: 'Both halves fail together. Drivers cannot report positions and riders cannot see or request drivers. Compare this with the previous experiment, where one half kept working.',
      why: 'A shared dependency means shared fate. The geo index is the one component both workloads need, so it deserves the most redundancy: replicas in each region, and partitioning by city so that one bad partition affects one city and not all of them.',
    },
  ],
  questions: [
    {
      q: 'How do you stop two riders being matched with the same driver?',
      a: 'Make the assignment a conditional write in a transactional store: set the driver to busy only if the driver is currently free. One request wins and the other retries with the next candidate. A short-lived lock per driver in Redis is a common faster variant.',
    },
    {
      q: 'Why not store driver locations in the SQL database?',
      a: 'Five thousand updates a second that each overwrite the previous value would spend the database\'s write capacity on data that is worthless four seconds later. Positions are ephemeral, so they live in memory. Only the durable facts, trips and payments, go to SQL.',
    },
    {
      q: 'How does a geohash help with nearby search?',
      a: 'It maps a latitude and longitude to a string where nearby points usually share a prefix. Drivers are stored in buckets by prefix, so a nearby search reads a handful of buckets. Edge cases at cell borders are handled by also reading the eight neighbouring cells.',
    },
    {
      q: 'How would you extend this to many cities?',
      a: 'Partition by region. Each city or metro area gets its own geo index partition and matching workers, since a rider in one city never needs drivers from another. That also limits the blast radius of failures and makes the load on each partition predictable.',
    },
  ],
};
