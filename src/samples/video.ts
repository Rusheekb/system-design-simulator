import { e, n, nodeOf, type Sample } from './types';

export const video: Sample = {
  id: 'video',
  name: 'Video streaming',
  tagline: 'CDN-first delivery with an asynchronous transcoding pipeline',
  level: 'Classic',
  prompt:
    'Design a video platform. Creators upload videos, the platform converts them into several quality levels, and viewers anywhere in the world watch with little buffering.',
  requirements: [
    'Upload large video files reliably.',
    'Convert each upload into several resolutions for adaptive playback.',
    'Start playback within two seconds worldwide.',
    'Browse and search the catalog.',
  ],
  estimates: [
    ['Video segment requests', '24,000/s, 96% served by the CDN'],
    ['API requests (browse, search)', '3,000/s'],
    ['Uploads', '30/s, each transcoded into 4 renditions'],
    ['Transcoding', '≈ 5 uploads/s per worker'],
    ['Storage growth', '30/s × 500 MB × 4 renditions: petabytes per month'],
  ],
  design: () => ({
    nodes: [
      n('viewers', 'client', 'Video players', 0, 0, { rps: 24000, readRatio: 1 }),
      n('cdn', 'cdn', 'CDN', 1, 0, { hitRatio: 0.96 }),
      n('origin', 'service', 'Origin servers', 2.5, 0, { instances: 4, capacity: 1000, latency: 10, maxInstances: 30 }),
      n('storage', 'storage', 'Video storage', 4, 0),
      n('app', 'client', 'App users', 0, 1.5, { rps: 3000, readRatio: 0.92 }),
      n('lb', 'lb', 'Load balancer', 1, 1.5),
      n('api', 'service', 'API service', 2, 1.5, { instances: 6, capacity: 1000, latency: 18, maxInstances: 20 }),
      n('mcache', 'cache', 'Metadata cache', 3, 1.0, { instances: 2, hitRatio: 0.85 }),
      n('search', 'search', 'Search index', 2, 2.6),
      n('mdb', 'sql', 'Metadata DB', 3, 2.1, { instances: 1, capacity: 4000, latency: 8 }),
      n('creators', 'client', 'Creators', 0, 3.7, { rps: 30, readRatio: 0 }),
      n('upload', 'service', 'Upload service', 1.2, 3.7, { instances: 2, capacity: 100, latency: 60 }),
      n('raw', 'storage', 'Raw uploads', 1.2, 4.8),
      n('tq', 'queue', 'Transcode queue', 2.6, 3.7),
      n('tw', 'worker', 'Transcoders', 4, 3.7, { instances: 10, capacity: 5, latency: 400, maxInstances: 50 }),
    ],
    edges: [
      e('viewers', 'cdn'),
      e('cdn', 'origin'),
      e('origin', 'storage'),
      e('app', 'lb'),
      e('lb', 'api'),
      e('api', 'mcache'),
      e('api', 'mdb'),
      e('api', 'search', { traffic: 'read', ratio: 0.3 }),
      e('creators', 'upload'),
      e('upload', 'raw'),
      e('upload', 'tq'),
      e('tq', 'tw'),
      e('tw', 'storage', { ratio: 4 }),
      e('tw', 'mdb'),
    ],
  }),
  walkthrough: [
    {
      title: 'Three workloads in one product',
      body: 'Watching is enormous in volume and entirely cacheable. Browsing is an ordinary web API. Uploading is rare but heavy and slow. Each gets its own path so that none of them can starve the others.',
      focus: ['viewers', 'app', 'creators'],
    },
    {
      title: 'Playback: the CDN does the work',
      body: 'Video is cut into segments of a few seconds, each a plain file. Players fetch segments from the nearest CDN edge. Only one request in twenty-five reaches the origin servers, which read from object storage. The teal dots returning from the CDN are cache hits.',
      focus: ['viewers', 'cdn', 'origin', 'storage'],
    },
    {
      title: 'Browsing: a standard cached API',
      body: 'Titles, thumbnails and view counts come from a metadata database through a cache. Search goes to a separate index that is built from the same metadata.',
      focus: ['lb', 'api', 'mcache', 'mdb', 'search'],
    },
    {
      title: 'Upload: accept, store, enqueue',
      body: 'The upload service writes the raw file to its own bucket in object storage and places a job on the transcode queue. The creator gets a response as soon as the upload is safe. In practice the client uploads straight to storage with a pre-signed URL so large files never pass through your servers.',
      focus: ['creators', 'upload', 'raw', 'tq'],
    },
    {
      title: 'Transcoding in the background',
      body: 'Workers take jobs from the queue, produce four renditions, write them to storage and mark the video as ready in the metadata database. Transcoding is CPU-hungry, so the worker pool is the part of this system that costs the most to scale.',
      focus: ['tq', 'tw', 'storage', 'mdb'],
    },
  ],
  experiments: [
    {
      id: 'cdn-cold',
      title: 'CDN cache is purged',
      setup: 'Drops the CDN hit ratio from 96% to 30%, as after a bad purge or a configuration mistake.',
      actions: [{ t: 'node', id: 'cdn', patch: { hitRatio: 0.3 } }],
      watch: 'The origin servers go from about a quarter of their capacity to more than four times over it. Most viewers get errors. The API and upload paths are untouched.',
      why: 'The origin is sized for cache misses. When the hit ratio collapses, origin load multiplies. Defences: an origin shield (a second cache layer in front of the origin), staggered purges, and serving stale content when the origin is failing.',
      challenge: 'Keep the hit ratio at 30% and make playback work. Autoscale the origin and note what that does to the monthly cost.',
      goal: {
        label: 'At least 99% success with a 30% CDN hit ratio',
        check: (c) => (nodeOf(c, 'cdn')?.hitRatio ?? 1) <= 0.31 && c.metrics.success >= 0.99,
      },
    },
    {
      id: 'upload-surge',
      title: 'Creator surge: 5× uploads',
      setup: 'Raises uploads from 30 to 150 per second.',
      actions: [
        { t: 'node', id: 'cdn', patch: { hitRatio: 0.96 } },
        { t: 'node', id: 'creators', patch: { rps: 150 } },
      ],
      watch: 'Uploads keep succeeding. The transcode queue grows by about a hundred jobs each second and the lag counter climbs. Viewers notice nothing.',
      why: 'Heavy work behind a queue can fall behind without hurting anyone else. The price is that new videos take longer to become watchable. Queue lag is the number to scale on.',
      challenge: 'Scale the transcoders so new videos are ready within seconds again.',
      goal: {
        label: 'Transcode lag under 10 s at 150 uploads/s',
        check: (c) => (nodeOf(c, 'creators')?.rps ?? 0) >= 150 && c.metrics.maxLag < 10 && c.metrics.success >= 0.99,
      },
    },
    {
      id: 'viral',
      title: 'A video goes viral: 3× viewers',
      setup: 'Triples video segment requests to 72,000 per second.',
      actions: [
        { t: 'node', id: 'creators', patch: { rps: 30 } },
        { t: 'node', id: 'cdn', patch: { hitRatio: 0.96 } },
        { t: 'node', id: 'viewers', patch: { rps: 72000 } },
      ],
      watch: 'Almost nothing changes. The origin gets busier but stays within capacity.',
      why: 'This experiment is here because nothing breaks. Cacheable traffic at the edge scales with the CDN and your own infrastructure sees a small slice of it. That is the reason every large media system is designed CDN-first.',
      goal: {
        label: 'At 72,000 requests/s: 99% success',
        check: (c) => (nodeOf(c, 'viewers')?.rps ?? 0) * c.trafficMult >= 72000 && c.metrics.success >= 0.99,
      },
    },
  ],
  questions: [
    {
      q: 'How does the player choose a quality level?',
      a: 'Adaptive bitrate streaming. Each rendition is split into aligned segments and listed in a manifest. The player measures its download speed and picks the best rendition for each next segment, so quality changes without a pause.',
    },
    {
      q: 'How do you handle a 10 GB upload over a poor connection?',
      a: 'Chunked, resumable uploads directly to object storage using pre-signed URLs. The client uploads parts in parallel, retries only failed parts, and the storage service assembles them. Your servers handle a small metadata call, not the bytes.',
    },
    {
      q: 'How would you speed up transcoding for a two-hour film?',
      a: 'Split the source into segments, transcode the segments in parallel on many workers, then stitch the results. The job becomes a small pipeline of tasks, usually modelled as a directed graph with a coordinator tracking progress.',
    },
    {
      q: 'Where do view counts go?',
      a: 'Not through the metadata database on every play. Emit view events to a stream, aggregate them in windows, and update counters in batches. Counts are approximate and slightly delayed, which is acceptable.',
    },
  ],
};
