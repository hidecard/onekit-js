// Production adapter wiring example — application-owned observability,
// queue, CDN headers, revalidation webhook, and deployment manifest around
// OneKit's ISR/edge seams, with a Redis-style fake client.
//
// No provider client is bundled: in a real deployment you would
//   import { createClient } from 'redis';
//   import { createRedisISRAdapters } from '@onekit-js/redis';
// and pass your connected client in. Here a small in-memory fake models
// the node-redis surface the adapter uses (get/set NX PX/del/scanIterator/
// eval), so the example runs anywhere with Node >= 18:
//
//   npm run build          # from the repo root, once
//   node examples/production-adapters/main.mjs
//
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServerApp } from 'onekit-js';
import { createEdgeHandler } from 'onekit-js/edge';
import { createISRRenderer, createSerializedISRCache } from 'onekit-js/isr';

/* ------------------------------------------------------------------ */
/* App-owned fake Redis-style client (replace with a real client).     */
/* The application owns connect/close, retry, timeouts, and pooling;  */
/* the adapter only calls get/set/del/scanIterator/eval.               */
/* ------------------------------------------------------------------ */
class FakeRedisClient {
  #values = new Map();
  down = false;
  closed = false;

  #guard() {
    if (this.closed) throw new Error('client is closed');
    if (this.down) throw new Error('fake provider outage');
  }

  #live(key) {
    const record = this.#values.get(key);
    if (!record) return undefined;
    if (record.expiresAt !== undefined && Date.now() >= record.expiresAt) {
      this.#values.delete(key);
      return undefined;
    }
    return record.value;
  }

  async get(key) {
    this.#guard();
    return this.#live(key) ?? null;
  }

  async set(key, value, options) {
    this.#guard();
    if (options?.NX && this.#live(key) !== undefined) return null;
    this.#values.set(key, {
      value,
      expiresAt: options?.PX === undefined ? undefined : Date.now() + options.PX,
    });
    return 'OK';
  }

  async del(...keys) {
    this.#guard();
    return keys.reduce((n, key) => n + (this.#values.delete(key) ? 1 : 0), 0);
  }

  async *scanIterator({ MATCH } = {}) {
    this.#guard();
    const prefix = (MATCH ?? '').replace(/\*$/, '');
    for (const key of [...this.#values.keys()]) {
      if (key.startsWith(prefix) && this.#live(key) !== undefined) yield key;
    }
  }

  // Models the adapter's token-checked release script.
  async eval(_script, { keys, arguments: args }) {
    this.#guard();
    if (this.#live(keys[0]) === args[0]) {
      this.#values.delete(keys[0]);
      return 1;
    }
    return 0;
  }

  async close() {
    this.closed = true;
  }
}

/* ------------------------------------------------------------------ */
/* App-owned observability exporter: ISR onEvent -> counters + logs.   */
/* Swap record()/flush() for your metrics/log vendor; the framework    */
/* isolates exporter failures from page serving.                       */
/* ------------------------------------------------------------------ */
const exporter = {
  counters: {},
  lines: [],
  record(event) {
    this.counters[event.type] = (this.counters[event.type] ?? 0) + 1;
    this.lines.push(JSON.stringify({ at: new Date().toISOString(), ...event, error: undefined }));
  },
  async flush() {
    // A real exporter would ship this.lines to the vendor here.
    return this.lines.length;
  },
};

/* ------------------------------------------------------------------ */
/* App-owned queue: webhook jobs -> renderer.revalidatePath().         */
/* Swap for your queue vendor; job failures are recorded, not fatal.   */
/* ------------------------------------------------------------------ */
const queue = {
  jobs: [],
  failures: [],
  enqueue(job) {
    this.jobs.push(job);
  },
  async drain(handler) {
    while (this.jobs.length > 0) {
      const job = this.jobs.shift();
      try {
        await handler(job);
      } catch (error) {
        this.failures.push({ job, message: String(error?.message ?? error) });
      }
    }
  },
};

/* ------------------------------------------------------------------ */
/* App-owned CDN cache headers. OneKit emits no Cache-Control; the     */
/* deployment decides how a CDN may reuse hit/stale/miss responses.    */
/* ------------------------------------------------------------------ */
function cacheControlFor(result) {
  const freshSeconds = Math.max(0, Math.floor(result.revalidate / 1000));
  if (result.status === 'hit') return `public, max-age=${freshSeconds}, stale-while-revalidate=60`;
  if (result.status === 'stale') return 'public, max-age=0, stale-while-revalidate=60';
  return 'public, max-age=0, must-revalidate';
}

/* ------------------------------------------------------------------ */
/* App-owned authenticated revalidation webhook (HMAC-SHA256).         */
/* OneKit has no webhook helper; verify before enqueueing work.        */
/* ------------------------------------------------------------------ */
const WEBHOOK_SECRET = process.env.REVALIDATION_SECRET ?? 'demo-secret-change-me';

function sign(body) {
  return createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
}

function verifyWebhook(body, signature) {
  if (typeof signature !== 'string') return false;
  const expected = Buffer.from(sign(body), 'utf8');
  const actual = Buffer.from(signature, 'utf8');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/* ------------------------------------------------------------------ */
/* App-owned deployment manifest: what the platform needs to know.     */
/* Env var *names* only — never secret values.                         */
/* ------------------------------------------------------------------ */
const deploymentManifest = {
  name: 'production-adapters-example',
  runtime: 'node>=18',
  entrypoint: 'examples/production-adapters/main.mjs',
  routes: ['GET /page', 'POST /revalidate', 'GET /health', 'GET /metrics'],
  env: ['REDIS_URL', 'REVALIDATION_SECRET'],
  providers: { isrCache: 'redis (app-owned client)', lock: 'redis lease', queue: 'app-owned' },
};

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */
const redis = new FakeRedisClient(); // real app: createClient({ url: process.env.REDIS_URL }); await redis.connect();

// Redis-style adapter wiring against OneKit's ISRKeyValueStore /
// ISRCacheLock contracts. A published app can delete this function and
// use `createRedisISRAdapters` from '@onekit-js/redis' instead — same
// semantics: serialized entries under a prefix, SET NX PX lease,
// token-checked release, provider errors propagate (no hidden retry).
function createRedisStyleAdapters(client, { cacheKeyPrefix, lockKeyPrefix, defaultLeaseMs }) {
  const storage = {
    get: async key => (await client.get(key)) ?? undefined,
    put: async (key, value) => { await client.set(key, value); },
    delete: async key => { await client.del(key); },
    list: async prefix => {
      const keys = [];
      for await (const key of client.scanIterator({ MATCH: `${prefix}*`, COUNT: 250 })) {
        if (key.startsWith(prefix)) keys.push(key);
      }
      return keys;
    },
  };
  const lock = {
    async acquire(path, { leaseMs = defaultLeaseMs } = {}) {
      const key = `${lockKeyPrefix}${encodeURIComponent(path)}`;
      const token = randomUUID();
      const result = await client.set(key, token, { NX: true, PX: leaseMs });
      if (result !== 'OK') return null; // contended: fail closed
      let released = false;
      return {
        async release() {
          if (released) return;
          released = true;
          await client.eval('token-checked-release', { keys: [key], arguments: [token] });
        },
      };
    },
  };
  return { cache: createSerializedISRCache(storage, { prefix: cacheKeyPrefix }), lock };
}

const { cache, lock } = createRedisStyleAdapters(redis, {
  cacheKeyPrefix: 'site:isr:',
  lockKeyPrefix: 'site:isr:lock:',
  defaultLeaseMs: 30_000,
});

let renders = 0;
const renderer = createISRRenderer({
  cache,
  lock,
  revalidate: 60_000, // milliseconds
  tags: ['pages'],
  render: ({ path }) => `<main>${path} render ${++renders}</main>`,
  onEvent: event => exporter.record(event),
  scheduleRevalidation: promise => queue.enqueue({ type: 'background-refresh', promise }),
});

// App-owned outage mapping: ServerApp catches handler errors first, so
// map them here (a provider outage becomes 503, no stack leak).
const app = createServerApp({
  errorResponse: () => new Response(JSON.stringify({ error: 'provider unavailable' }), {
    status: 503,
    headers: { 'content-type': 'application/json' },
  }),
});
app.get('/health', context => context.json({ ok: true }));
app.get('/metrics', context => context.json({ counters: exporter.counters, renders }));
app.get('/page', async context => {
  const result = await renderer.renderISRPage('/page');
  return new Response(result.html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': cacheControlFor(result),
      'x-isr-status': result.status,
    },
  });
});
app.post('/revalidate', async context => {
  const body = await context.request.text();
  if (!verifyWebhook(body, context.request.headers.get('x-signature'))) {
    return context.json({ error: 'invalid signature' }, { status: 401 });
  }
  const { path } = JSON.parse(body);
  queue.enqueue({ type: 'revalidate', path });
  return context.json({ queued: path }, { status: 202 });
});

// Edge wrapper delegates Fetch requests directly; background work goes
// through the app queue / platform waitUntil.
const edge = createEdgeHandler(app, { requireStreaming: true });

const background = [];
const executionContext = { waitUntil: promise => background.push(promise) };
const call = (path, init) => edge.fetch(new Request(`https://example.test${path}`, init), { executionContext });

function check(label, condition) {
  if (!condition) throw new Error(`example check failed: ${label}`);
  console.log(`ok - ${label}`);
}

/* ------------------------------------------------------------------ */
/* Demo run (in-process requests; no server socket needed)             */
/* ------------------------------------------------------------------ */
console.log('deployment manifest:', JSON.stringify(deploymentManifest));

const miss = await call('/page');
check('first /page is a miss with must-revalidate CDN header',
  miss.headers.get('x-isr-status') === 'miss'
  && miss.headers.get('cache-control').includes('must-revalidate'));
await miss.text();

const hit = await call('/page');
check('second /page is a fresh hit with CDN max-age',
  hit.headers.get('x-isr-status') === 'hit'
  && hit.headers.get('cache-control').includes('max-age=60'));
await hit.text();

const badWebhook = await call('/revalidate', {
  method: 'POST',
  body: JSON.stringify({ path: '/page' }),
  headers: { 'x-signature': 'forged' },
});
check('unsigned/forged revalidation webhook is rejected with 401', badWebhook.status === 401);
await badWebhook.text();

const body = JSON.stringify({ path: '/page' });
const webhook = await call('/revalidate', {
  method: 'POST',
  body,
  headers: { 'x-signature': sign(body) },
});
check('signed revalidation webhook is queued with 202', webhook.status === 202);
await webhook.text();

await queue.drain(async job => {
  if (job.type === 'revalidate') await renderer.revalidatePath(job.path);
  if (job.type === 'background-refresh') await job.promise;
});
check('queue drained the revalidation job (page re-rendered)', renders === 2 && queue.failures.length === 0);

// Provider outage: cache read fails closed, app maps it to 503, then recovers.
redis.down = true;
const outageResponse = await call('/page');
check('provider outage surfaces as app-owned 503, not a hang or crash', outageResponse.status === 503);
await outageResponse.text();
redis.down = false;
const recovered = await call('/page');
check('service recovers when the provider returns', recovered.status === 200);
await recovered.text();

const metrics = await (await call('/metrics')).json();
console.log('metrics:', JSON.stringify(metrics));
check('observability exporter saw miss + hit events',
  metrics.counters.miss === 1 && metrics.counters.hit >= 1);
console.log(`exporter flushed ${await exporter.flush()} structured event lines`);

// App-owned lifecycle: the adapter never closes the client; we do.
await redis.close();
check('application closed its own provider client', redis.closed);
console.log('production-adapters example: all checks passed');
