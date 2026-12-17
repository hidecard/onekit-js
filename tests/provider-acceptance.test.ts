/**
 * @jest-environment node
 *
 * Provider acceptance suite (todo: provider outage / retry-timeout /
 * connection lifecycle / lease expiry / eviction / CDN header / webhook /
 * observability exporter / deployment-manifest acceptance).
 *
 * Everything runs against in-memory fakes that model the documented
 * provider semantics (Redis SET NX PX + token-checked EVAL release,
 * Deno KV atomic check-and-set + expireIn, Vercel Global Config reads).
 * No real provider, no network, no new dependencies.
 *
 * Contract pinned here, per packages/*\/README.md and docs/V3_ISR_CACHE.md:
 * - Adapters never retry, time out, pool, connect, or close a client.
 *   Retry/timeout/connection lifecycle are application-owned; a provider
 *   error propagates to the caller exactly once (fail-closed), except
 *   where the ISR renderer explicitly isolates diagnostics/scheduling.
 * - `acquireAttempts` retries only lock *contention* (NX/atomic-check
 *   failure), immediately and without backoff; it is not error retry.
 * - Lease expiry is delegated to the provider (PX / expireIn); release is
 *   token/versionstamp-checked so an expired owner cannot delete a
 *   replacement lease. A failed release is not retried: expiry is the
 *   backstop.
 * - There is no CDN cache-header helper, authenticated revalidation
 *   webhook, observability exporter, deployment-manifest generator, or
 *   cache eviction/TTL policy in these modules; those stay
 *   application-owned (see examples/production-adapters). The export
 *   surface test at the bottom guards that scope boundary.
 */
import {
  createRedisISRAdapters,
  createRedisISRLock,
  createRedisISRStorage,
} from '../packages/redis/src/index';
import {
  createDenoKVISRAdapters,
  createDenoKVISRLock,
  createDenoKVISRStorage,
} from '../packages/deno-kv/src/index';
import {
  createVercelGlobalConfigReader,
  getVercelGlobalConfigValue,
} from '../packages/vercel-global-config/src/index';
import * as redisPackage from '../packages/redis/src/index';
import * as denoKvPackage from '../packages/deno-kv/src/index';
import * as vercelPackage from '../packages/vercel-global-config/src/index';
import {
  createISRRenderer,
  createMemoryISRCache,
  createSerializedISRCache,
  ISRLockUnavailableError,
  type ISRPageEntry,
  type ISRRevalidationEvent,
} from '../src/modules/isr';
import * as isrModule from '../src/modules/isr';
import { createEdgeHandler, createEdgeRequestContext } from '../src/modules/edge';
import * as edgeModule from '../src/modules/edge';
import type { ServerApp } from '../src/modules/server';

const outage = () => new Error('provider unavailable (fake outage)');

function entry(path: string, overrides: Partial<ISRPageEntry> = {}): ISRPageEntry {
  return {
    path,
    html: `<main>${path}</main>`,
    context: {},
    generatedAt: Date.now(),
    revalidate: 60_000,
    tags: [],
    ...overrides,
  };
}

/* ------------------------------------------------------------------ */
/* Fakes modelling documented provider semantics                       */
/* ------------------------------------------------------------------ */

class FakeRedis {
  now = 0;
  failNext: Partial<Record<'get' | 'set' | 'del' | 'eval' | 'scan', Error>> = {};
  readonly calls = { get: 0, set: 0, del: 0, eval: 0, scan: 0, close: 0 };
  readonly setOptions: Array<{ NX?: boolean; PX?: number } | undefined> = [];
  private readonly values = new Map<string, { value: string; expiresAt?: number }>();

  private live(key: string): string | undefined {
    const record = this.values.get(key);
    if (!record) return undefined;
    if (record.expiresAt !== undefined && this.now >= record.expiresAt) {
      this.values.delete(key);
      return undefined;
    }
    return record.value;
  }

  async get(key: string): Promise<string | null> {
    this.calls.get += 1;
    if (this.failNext.get) { const e = this.failNext.get; delete this.failNext.get; throw e; }
    return this.live(key) ?? null;
  }

  async set(key: string, value: string, options?: { NX?: boolean; PX?: number }): Promise<unknown> {
    this.calls.set += 1;
    this.setOptions.push(options);
    if (this.failNext.set) { const e = this.failNext.set; delete this.failNext.set; throw e; }
    if (options?.NX && this.live(key) !== undefined) return null;
    this.values.set(key, {
      value,
      expiresAt: options?.PX === undefined ? undefined : this.now + options.PX,
    });
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    this.calls.del += 1;
    if (this.failNext.del) { const e = this.failNext.del; delete this.failNext.del; throw e; }
    return keys.reduce((n, key) => n + (this.values.delete(key) ? 1 : 0), 0);
  }

  async *scanIterator(options?: { MATCH?: string }): AsyncIterable<string> {
    this.calls.scan += 1;
    if (this.failNext.scan) { const e = this.failNext.scan; delete this.failNext.scan; throw e; }
    const prefix = options?.MATCH?.replace(/\*$/, '') ?? '';
    for (const key of [...this.values.keys()]) {
      if (key.startsWith(prefix) && this.live(key) !== undefined) yield key;
    }
  }

  async eval(_script: string, options: { keys: string[]; arguments: string[] }): Promise<number> {
    this.calls.eval += 1;
    if (this.failNext.eval) { const e = this.failNext.eval; delete this.failNext.eval; throw e; }
    const key = options.keys[0];
    if (this.live(key) === options.arguments[0]) {
      this.values.delete(key);
      return 1;
    }
    return 0;
  }

  async close(): Promise<void> { this.calls.close += 1; }
  seed(key: string, value: string): void { this.values.set(key, { value }); }
  has(key: string): boolean { return this.live(key) !== undefined; }
}

type DenoKey = readonly (string | number | bigint | boolean)[];

class FakeDenoKV {
  now = 0;
  failNext: Partial<Record<'get' | 'set' | 'delete' | 'list' | 'commit', Error>> = {};
  readonly calls = { get: 0, set: 0, delete: 0, list: 0, commit: 0, close: 0 };
  readonly expireIns: Array<number | undefined> = [];
  private version = 0;
  private readonly values = new Map<string, {
    key: DenoKey; value: unknown; versionstamp: string; expiresAt?: number;
  }>();

  private id(key: DenoKey): string { return JSON.stringify(key); }

  private live(key: DenoKey) {
    const record = this.values.get(this.id(key));
    if (!record) return undefined;
    if (record.expiresAt !== undefined && this.now >= record.expiresAt) {
      this.values.delete(this.id(key));
      return undefined;
    }
    return record;
  }

  async get<T>(key: DenoKey): Promise<{ key: DenoKey; value: T | null; versionstamp: string | null }> {
    this.calls.get += 1;
    if (this.failNext.get) { const e = this.failNext.get; delete this.failNext.get; throw e; }
    const record = this.live(key);
    return {
      key,
      value: (record?.value as T | undefined) ?? null,
      versionstamp: record?.versionstamp ?? null,
    };
  }

  async set(key: DenoKey, value: unknown, options?: { expireIn?: number }): Promise<{ versionstamp: string }> {
    this.calls.set += 1;
    this.expireIns.push(options?.expireIn);
    if (this.failNext.set) { const e = this.failNext.set; delete this.failNext.set; throw e; }
    const versionstamp = String(++this.version);
    this.values.set(this.id(key), {
      key,
      value,
      versionstamp,
      expiresAt: options?.expireIn === undefined ? undefined : this.now + options.expireIn,
    });
    return { versionstamp };
  }

  async delete(key: DenoKey): Promise<void> {
    this.calls.delete += 1;
    if (this.failNext.delete) { const e = this.failNext.delete; delete this.failNext.delete; throw e; }
    this.values.delete(this.id(key));
  }

  async *list<T>(selector: { prefix: DenoKey }): AsyncIterable<{ key: DenoKey; value: T; versionstamp: string }> {
    this.calls.list += 1;
    if (this.failNext.list) { const e = this.failNext.list; delete this.failNext.list; throw e; }
    for (const record of [...this.values.values()]) {
      if (this.live(record.key)
        && selector.prefix.every((part, index) => record.key[index] === part)) {
        yield record as { key: DenoKey; value: T; versionstamp: string };
      }
    }
  }

  atomic() {
    const checks: Array<{ key: DenoKey; versionstamp: string | null }> = [];
    const operations: Array<{ type: 'set' | 'delete'; key: DenoKey; value?: unknown; expireIn?: number }> = [];
    const owner = this;
    return {
      check(...entries: Array<{ key: DenoKey; versionstamp: string | null }>) {
        checks.push(...entries);
        return this;
      },
      set(key: DenoKey, value: unknown, options?: { expireIn?: number }) {
        operations.push({ type: 'set', key, value, expireIn: options?.expireIn });
        return this;
      },
      delete(key: DenoKey) { operations.push({ type: 'delete', key }); return this; },
      async commit() {
        owner.calls.commit += 1;
        if (owner.failNext.commit) {
          const e = owner.failNext.commit;
          delete owner.failNext.commit;
          throw e;
        }
        for (const check of checks) {
          const current = owner.live(check.key);
          if ((current?.versionstamp ?? null) !== check.versionstamp) {
            return { ok: false, versionstamp: null };
          }
        }
        let versionstamp: string | null = null;
        for (const operation of operations) {
          if (operation.type === 'delete') owner.values.delete(owner.id(operation.key));
          else {
            versionstamp = String(++owner.version);
            owner.expireIns.push(operation.expireIn);
            owner.values.set(owner.id(operation.key), {
              key: operation.key,
              value: operation.value,
              versionstamp,
              expiresAt: operation.expireIn === undefined
                ? undefined
                : owner.now + operation.expireIn,
            });
          }
        }
        return { ok: true, versionstamp };
      },
    };
  }

  close(): void { this.calls.close += 1; }
}

/* ------------------------------------------------------------------ */
/* Redis adapter                                                       */
/* ------------------------------------------------------------------ */

describe('provider acceptance: Redis adapter', () => {
  it('propagates a storage outage exactly once per call (no retry, no swallowing)', async () => {
    const redis = new FakeRedis();
    const storage = createRedisISRStorage(redis, { keyPrefix: 'app:isr:' });

    redis.failNext.get = outage();
    await expect(storage.get('app:isr:%2Fhome')).rejects.toThrow('provider unavailable');
    expect(redis.calls.get).toBe(1);

    redis.failNext.set = outage();
    await expect(storage.put('app:isr:%2Fhome', '{}')).rejects.toThrow('provider unavailable');
    expect(redis.calls.set).toBe(1);

    redis.failNext.del = outage();
    await expect(storage.delete?.('app:isr:%2Fhome')).rejects.toThrow('provider unavailable');
    expect(redis.calls.del).toBe(1);

    redis.failNext.scan = outage();
    await expect(storage.list?.('app:isr:')).rejects.toThrow('provider unavailable');
    expect(redis.calls.scan).toBe(1);
  });

  it('does not retry a lock-acquire outage; acquireAttempts covers contention only', async () => {
    const redis = new FakeRedis();
    const lock = createRedisISRLock(redis, { acquireAttempts: 3 });

    redis.failNext.set = outage();
    await expect(lock.acquire('/home')).rejects.toThrow('provider unavailable');
    expect(redis.calls.set).toBe(1);

    // Contention: exactly acquireAttempts SET NX tries, then null (fail-closed).
    const held = await lock.acquire('/home');
    expect(held).not.toBeNull();
    const before = redis.calls.set;
    await expect(lock.acquire('/home')).resolves.toBeNull();
    expect(redis.calls.set - before).toBe(3);
    await held!.release();
  });

  it('has no acquire timeout: a hung client is not interrupted by abort, pre-aborted signal never calls the client', async () => {
    const redis = new FakeRedis();
    const lock = createRedisISRLock(redis);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(lock.acquire('/home', { signal: preAborted.signal })).resolves.toBeNull();
    expect(redis.calls.set).toBe(0);

    let unblock!: (value: unknown) => void;
    const hung = {
      ...redis,
      get: redis.get.bind(redis),
      del: redis.del.bind(redis),
      eval: redis.eval.bind(redis),
      set: () => new Promise<unknown>(resolve => { unblock = resolve; }),
    };
    const controller = new AbortController();
    const acquiring = createRedisISRLock(hung).acquire('/slow', { signal: controller.signal });
    controller.abort();
    const settled = await Promise.race([
      acquiring.then(() => 'settled'),
      new Promise<string>(resolve => setTimeout(() => resolve('pending'), 20)),
    ]);
    // Documented contract: timeouts are application/client-owned.
    expect(settled).toBe('pending');
    unblock(null);
    await expect(acquiring).resolves.toBeNull();
  });

  it('delegates lease expiry to Redis PX; an expired owner cannot release the replacement lease', async () => {
    const redis = new FakeRedis();
    const lock = createRedisISRLock(redis, { keyPrefix: 'app:lock:', defaultLeaseMs: 1_000 });

    const first = await lock.acquire('/home', { leaseMs: 500 });
    expect(first).not.toBeNull();
    expect(redis.setOptions.at(-1)).toEqual({ NX: true, PX: 500 });
    await expect(lock.acquire('/home')).resolves.toBeNull();

    redis.now += 501; // provider-side expiry
    const second = await lock.acquire('/home');
    expect(second).not.toBeNull();

    await first!.release(); // stale token: must not delete second owner's lease
    await expect(lock.acquire('/home')).resolves.toBeNull();
    await second!.release();
    await expect(lock.acquire('/home')).resolves.not.toBeNull();
  });

  it('a failed release rejects once and is not retried; PX expiry is the backstop', async () => {
    const redis = new FakeRedis();
    const lock = createRedisISRLock(redis, { defaultLeaseMs: 1_000 });
    const lease = await lock.acquire('/home');
    redis.failNext.eval = outage();
    await expect(lease!.release()).rejects.toThrow('provider unavailable');
    await lease!.release(); // idempotent no-op, no second EVAL
    expect(redis.calls.eval).toBe(1);
    await expect(lock.acquire('/home')).resolves.toBeNull();
    redis.now += 1_001;
    await expect(lock.acquire('/home')).resolves.not.toBeNull();
  });

  it('cache entries carry no TTL/eviction policy; only delete/clear evict, scoped to the prefix', async () => {
    const redis = new FakeRedis();
    redis.seed('other-app:key', 'keep-me');
    const { cache } = createRedisISRAdapters(redis, { cacheKeyPrefix: 'app:isr:' });
    await cache.set('/home', entry('/home'));
    await cache.set('/about', entry('/about'));
    // Page writes must not set PX: freshness is entry.revalidate, not Redis TTL.
    expect(redis.setOptions.every(options => options?.PX === undefined)).toBe(true);

    redis.now += 10 * 60_000; // far past any lease; entries are not evicted
    expect((await cache.get('/home'))?.html).toBe('<main>/home</main>');
    expect((await cache.entries?.())?.map(e => e.path).sort()).toEqual(['/about', '/home']);

    await cache.delete?.('/home');
    expect(await cache.get('/home')).toBeUndefined();
    await cache.clear?.();
    expect(await cache.entries?.()).toEqual([]);
    expect(redis.has('other-app:key')).toBe(true);
  });

  it('treats a corrupt provider value as a miss and overwrites it on regeneration', async () => {
    const redis = new FakeRedis();
    const { cache, lock } = createRedisISRAdapters(redis, { cacheKeyPrefix: 'app:isr:' });
    redis.seed('app:isr:%2Fhome', '{"not":"an entry"}');
    expect(await cache.get('/home')).toBeUndefined();

    let renders = 0;
    const renderer = createISRRenderer({
      cache,
      lock,
      revalidate: 60_000,
      render: () => `<main>render-${++renders}</main>`,
    });
    const page = await renderer.renderISRPage('/home');
    expect(page.status).toBe('miss');
    expect((await cache.get('/home'))?.html).toContain('render-1');
  });

  it('never connects or closes the application-owned client and exposes no lifecycle methods', async () => {
    const redis = new FakeRedis();
    const { cache, lock } = createRedisISRAdapters(redis);
    await cache.set('/home', entry('/home'));
    const lease = await lock.acquire('/home');
    await lease!.release();
    expect(redis.calls.close).toBe(0);
    for (const adapter of [cache, lock, createRedisISRStorage(redis)]) {
      expect(adapter).not.toHaveProperty('close');
      expect(adapter).not.toHaveProperty('dispose');
      expect(adapter).not.toHaveProperty('connect');
      expect(adapter).not.toHaveProperty('quit');
    }
  });
});

/* ------------------------------------------------------------------ */
/* Deno KV adapter                                                     */
/* ------------------------------------------------------------------ */

describe('provider acceptance: Deno KV adapter', () => {
  it('propagates a storage outage exactly once per call (no retry)', async () => {
    const kv = new FakeDenoKV();
    const storage = createDenoKVISRStorage(kv, { keyPrefix: 'app:isr:' });

    kv.failNext.get = outage();
    await expect(storage.get('app:isr:%2Fhome')).rejects.toThrow('provider unavailable');
    expect(kv.calls.get).toBe(1);

    kv.failNext.set = outage();
    await expect(storage.put('app:isr:%2Fhome', '{}')).rejects.toThrow('provider unavailable');
    expect(kv.calls.set).toBe(1);

    kv.failNext.delete = outage();
    await expect(storage.delete?.('app:isr:%2Fhome')).rejects.toThrow('provider unavailable');
    expect(kv.calls.delete).toBe(1);

    kv.failNext.list = outage();
    await expect(storage.list?.('app:isr:')).rejects.toThrow('provider unavailable');
    expect(kv.calls.list).toBe(1);
  });

  it('does not retry a lock outage; acquireAttempts covers atomic contention only', async () => {
    const kv = new FakeDenoKV();
    const lock = createDenoKVISRLock(kv, { acquireAttempts: 3 });

    kv.failNext.get = outage();
    await expect(lock.acquire('/home')).rejects.toThrow('provider unavailable');
    expect(kv.calls.get).toBe(1);
    expect(kv.calls.commit).toBe(0);

    kv.failNext.commit = outage();
    await expect(lock.acquire('/home')).rejects.toThrow('provider unavailable');
    expect(kv.calls.commit).toBe(1);

    const held = await lock.acquire('/home');
    expect(held).not.toBeNull();
    const getsBefore = kv.calls.get;
    await expect(lock.acquire('/home')).resolves.toBeNull();
    // Contention path: one strong read per attempt, no commit attempted.
    expect(kv.calls.get - getsBefore).toBe(3);
    await held!.release();
  });

  it('delegates lease expiry to KV expireIn; an expired owner cannot release the replacement lease', async () => {
    const kv = new FakeDenoKV();
    const lock = createDenoKVISRLock(kv, { defaultLeaseMs: 1_000 });

    const first = await lock.acquire('/home', { leaseMs: 500 });
    expect(first).not.toBeNull();
    expect(kv.expireIns.at(-1)).toBe(500);
    await expect(lock.acquire('/home')).resolves.toBeNull();

    kv.now += 501;
    const second = await lock.acquire('/home');
    expect(second).not.toBeNull();

    await first!.release(); // token/versionstamp mismatch: replacement survives
    await expect(lock.acquire('/home')).resolves.toBeNull();
    await second!.release();
    await expect(lock.acquire('/home')).resolves.not.toBeNull();
  });

  it('cache entries carry no expireIn; clear evicts only prefixed entries', async () => {
    const kv = new FakeDenoKV();
    const { cache } = createDenoKVISRAdapters(kv, { cacheKeyPrefix: 'app:isr:' });
    await cache.set('/home', entry('/home'));
    expect(kv.expireIns.every(expireIn => expireIn === undefined)).toBe(true);
    kv.now += 10 * 60_000;
    expect((await cache.get('/home'))?.html).toBe('<main>/home</main>');
    await cache.clear?.();
    expect(await cache.entries?.()).toEqual([]);
  });

  it('never closes the application-owned KV handle and exposes no lifecycle methods', async () => {
    const kv = new FakeDenoKV();
    const { cache, lock } = createDenoKVISRAdapters(kv);
    await cache.set('/home', entry('/home'));
    const lease = await lock.acquire('/home');
    await lease!.release();
    expect(kv.calls.close).toBe(0);
    for (const adapter of [cache, lock, createDenoKVISRStorage(kv)]) {
      expect(adapter).not.toHaveProperty('close');
      expect(adapter).not.toHaveProperty('dispose');
    }
  });
});

/* ------------------------------------------------------------------ */
/* Vercel Global Config reader                                         */
/* ------------------------------------------------------------------ */

describe('provider acceptance: Vercel Global Config reader', () => {
  it('propagates a read outage exactly once (no retry, no stale fallback)', async () => {
    const client = {
      get: jest.fn(async () => { throw outage(); }),
      getAll: jest.fn(async () => { throw outage(); }),
      has: jest.fn(async () => { throw outage(); }),
      digest: jest.fn(async () => { throw outage(); }),
    };
    const reader = createVercelGlobalConfigReader({ createClient: () => client });
    await expect(reader.get('feature')).rejects.toThrow('provider unavailable');
    await expect(reader.getAll()).rejects.toThrow('provider unavailable');
    await expect(reader.has?.('feature')).rejects.toThrow('provider unavailable');
    await expect(reader.digest?.()).rejects.toThrow('provider unavailable');
    await expect(getVercelGlobalConfigValue(client, 'feature')).rejects.toThrow('provider unavailable');
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(client.getAll).toHaveBeenCalledTimes(1);
  });

  it('fails fast on a throwing or malformed createClient and validates keys without calling the provider', async () => {
    expect(() => createVercelGlobalConfigReader({
      createClient: () => { throw outage(); },
    })).toThrow('provider unavailable');
    expect(() => createVercelGlobalConfigReader({
      createClient: () => ({}) as never,
    })).toThrow(TypeError);

    const client = {
      get: jest.fn(async () => 'value'),
      getAll: jest.fn(async () => ({})),
    };
    const reader = createVercelGlobalConfigReader({ createClient: () => client });
    await expect(reader.get('')).rejects.toThrow(TypeError);
    await expect(reader.getAll(['ok', ''])).rejects.toThrow(TypeError);
    expect(client.get).not.toHaveBeenCalled();
    expect(client.getAll).not.toHaveBeenCalled();
    // Optional provider methods are only exposed when the client has them,
    // and there is no close/dispose lifecycle to call.
    expect(reader.has).toBeUndefined();
    expect(reader.digest).toBeUndefined();
    expect(reader).not.toHaveProperty('close');
    expect(reader).not.toHaveProperty('dispose');
  });
});

/* ------------------------------------------------------------------ */
/* ISR renderer under provider outage + observability events           */
/* ------------------------------------------------------------------ */

describe('provider acceptance: ISR renderer outage behaviour and events', () => {
  it('fails closed when the cache read throws: no render, original error, no miss event', async () => {
    const events: ISRRevalidationEvent[] = [];
    let renders = 0;
    const renderer = createISRRenderer({
      cache: {
        get: async () => { throw outage(); },
        set: async () => undefined,
      },
      render: () => { renders += 1; return '<main>x</main>'; },
      onEvent: event => events.push(event),
    });
    await expect(renderer.renderISRPage('/home')).rejects.toThrow('provider unavailable');
    expect(renders).toBe(0);
    expect(events).toEqual([]);
  });

  it('surfaces a cache-write outage as revalidation-failure and does not pretend the page was stored', async () => {
    const events: ISRRevalidationEvent[] = [];
    const renderer = createISRRenderer({
      cache: {
        get: async () => undefined,
        set: async () => { throw outage(); },
      },
      render: () => '<main>x</main>',
      onEvent: event => events.push(event),
    });
    await expect(renderer.renderISRPage('/home')).rejects.toThrow('provider unavailable');
    expect(events.map(e => e.type)).toEqual(['revalidation-start', 'revalidation-failure']);
  });

  it('distinguishes lock outage (original error) from lock contention (ISRLockUnavailableError + event)', async () => {
    const events: ISRRevalidationEvent[] = [];
    const down = createISRRenderer({
      cache: createMemoryISRCache(),
      lock: { acquire: async () => { throw outage(); } },
      render: () => '<main>x</main>',
      onEvent: event => events.push(event),
    });
    await expect(down.renderISRPage('/home')).rejects.toThrow('provider unavailable');
    expect(events).toEqual([]);

    const contended = createISRRenderer({
      cache: createMemoryISRCache(),
      lock: { acquire: async () => null },
      render: () => '<main>x</main>',
      onEvent: event => events.push(event),
    });
    await expect(contended.renderISRPage('/home')).rejects.toBeInstanceOf(ISRLockUnavailableError);
    expect(events).toEqual([{ type: 'lock-unavailable', path: '/home' }]);
  });

  it('serves the stale page while a contended/outage background refresh fails', async () => {
    const cache = createMemoryISRCache();
    cache.set('/home', entry('/home', { generatedAt: 0, revalidate: 1_000, html: '<main>stale</main>' }));
    const renderer = createISRRenderer({
      cache,
      lock: { acquire: async () => null },
      render: () => '<main>new</main>',
    });
    const page = await renderer.renderISRPage('/home');
    expect(page.status).toBe('stale');
    expect(page.html).toBe('<main>stale</main>');
    await expect(page.revalidation).rejects.toBeInstanceOf(ISRLockUnavailableError);
    expect(cache.get('/home')?.html).toBe('<main>stale</main>');
  });

  it('a lease-release outage neither fails a successful regeneration nor masks a render error', async () => {
    const releasing = { acquire: async () => ({ release: async () => { throw outage(); } }) };
    const ok = createISRRenderer({
      cache: createMemoryISRCache(),
      lock: releasing,
      revalidate: 60_000,
      render: () => '<main>ok</main>',
    });
    const page = await ok.renderISRPage('/home');
    expect(page.status).toBe('miss');
    expect(page.html).toContain('ok');

    const failing = createISRRenderer({
      cache: createMemoryISRCache(),
      lock: releasing,
      render: () => { throw new Error('render exploded'); },
    });
    await expect(failing.renderISRPage('/home')).rejects.toThrow('render exploded');
  });

  it('isolates observability exporter and scheduler failures from page serving', async () => {
    const cache = createMemoryISRCache();
    cache.set('/home', entry('/home', { generatedAt: 0, revalidate: 1_000, html: '<main>stale</main>' }));
    const renderer = createISRRenderer({
      cache,
      revalidate: 60_000,
      render: () => '<main>fresh</main>',
      onEvent: () => { throw new Error('exporter down'); },
      scheduleRevalidation: () => { throw new Error('waitUntil registration failed'); },
    });
    const page = await renderer.renderISRPage('/home');
    expect(page.status).toBe('stale');
    await expect(page.revalidation).resolves.toMatchObject({ html: expect.stringContaining('fresh') });
  });

  it('emits the exact structured event shapes an exporter can rely on', async () => {
    const events: ISRRevalidationEvent[] = [];
    let now = 1_000;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const renderer = createISRRenderer({
        cache: createMemoryISRCache(),
        revalidate: 100,
        tags: ['docs'],
        render: () => '<main>x</main>',
        onEvent: event => events.push(event),
      });
      await renderer.renderISRPage('/docs'); // miss
      now = 1_050;
      await renderer.renderISRPage('/docs'); // hit
      now = 1_200;
      const stale = await renderer.renderISRPage('/docs'); // stale + background refresh
      await stale.revalidation;
    } finally {
      clock.mockRestore();
    }
    expect(events).toEqual([
      { type: 'revalidation-start', path: '/docs', tags: ['docs'] },
      { type: 'revalidation-success', path: '/docs', tags: ['docs'], generatedAt: 1_000 },
      { type: 'miss', path: '/docs', tags: ['docs'] },
      { type: 'hit', path: '/docs', tags: ['docs'] },
      // Background regeneration is started before the stale event is
      // emitted, so exporters must not assume stale precedes start.
      { type: 'revalidation-start', path: '/docs', tags: ['docs'] },
      { type: 'stale', path: '/docs', tags: ['docs'] },
      { type: 'revalidation-success', path: '/docs', tags: ['docs'], generatedAt: 1_200 },
    ]);
  });

  it('memory cache has no eviction bound; renderer.clear() is the lifecycle teardown', async () => {
    const cache = createMemoryISRCache();
    for (let i = 0; i < 500; i += 1) cache.set(`/p${i}`, entry(`/p${i}`));
    expect(cache.entries()).toHaveLength(500);

    const renderer = createISRRenderer({ cache, render: () => '<main>x</main>' });
    await renderer.clear();
    expect(cache.entries()).toEqual([]);
    await expect(renderer.invalidateTag('docs')).resolves.toBeUndefined();
  });

  it('serialized cache clear only evicts its own prefix in a shared store', async () => {
    const store = new Map<string, string>([['other:key', 'keep']]);
    const cache = createSerializedISRCache({
      get: key => store.get(key),
      put: (key, value) => { store.set(key, value); },
      delete: key => { store.delete(key); },
      list: prefix => [...store.keys()].filter(key => key.startsWith(prefix)),
    }, { prefix: 'app:isr:' });
    await cache.set('/home', entry('/home'));
    await cache.clear?.();
    expect([...store.keys()]).toEqual(['other:key']);
  });
});

/* ------------------------------------------------------------------ */
/* Edge handler under failure                                          */
/* ------------------------------------------------------------------ */

describe('provider acceptance: edge handler failure behaviour', () => {
  const runtime = {
    fetch: (() => Promise.resolve({})) as unknown as typeof fetch,
    Request: class {},
    Response: class {},
    Headers: class {},
    ReadableStream: globalThis.ReadableStream,
    TransformStream: globalThis.TransformStream,
    AbortController: globalThis.AbortController,
    TextEncoder: globalThis.TextEncoder,
    crypto: globalThis.crypto,
  } as unknown as typeof globalThis;

  const request = { url: 'https://example.test/', method: 'GET' } as Request;
  const appThrowing = (): ServerApp => ({
    handle: jest.fn(async () => { throw outage(); }),
  }) as unknown as ServerApp;

  it('returns a 500 response (does not throw) when the app fails and no onError is set', async () => {
    const handler = createEdgeHandler(appThrowing(), { runtime });
    const response = await handler.fetch(request);
    expect(response.status).toBe(500);
  });

  it('propagates an onError handler failure instead of masking it', async () => {
    const handler = createEdgeHandler(appThrowing(), {
      runtime,
      onError: () => { throw new Error('error handler down'); },
    });
    await expect(handler.fetch(request)).rejects.toThrow('error handler down');
  });

  it('a synchronously throwing platform waitUntil does not break scheduling or the request path', async () => {
    const context = createEdgeRequestContext({
      executionContext: { waitUntil: () => { throw new Error('platform rejected task'); } },
    });
    expect(() => context.waitUntil(Promise.resolve('done'))).not.toThrow();

    const handler = createEdgeHandler(appThrowing(), { runtime });
    expect(() => handler.schedule(Promise.resolve(), {
      executionContext: { waitUntil: () => { throw new Error('platform rejected task'); } },
    })).not.toThrow();
  });

  it('forwards the exact task promise to waitUntil and swallows rejection when no platform hook exists', async () => {
    const waits: Promise<unknown>[] = [];
    const context = createEdgeRequestContext({
      executionContext: { waitUntil: promise => waits.push(promise) },
    });
    const task = Promise.reject(outage());
    context.waitUntil(task);
    expect(waits).toEqual([task]);
    await expect(waits[0]).rejects.toThrow('provider unavailable');

    // No waitUntil: rejection is observed internally, never unhandled.
    expect(() => createEdgeRequestContext().waitUntil(Promise.reject(outage()))).not.toThrow();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  });
});

/* ------------------------------------------------------------------ */
/* Scope boundary: areas with no framework API                         */
/* ------------------------------------------------------------------ */

describe('provider acceptance: application-owned areas have no framework API', () => {
  it('exports no CDN-header, webhook, manifest, exporter, queue, or eviction helper', () => {
    const forbidden = /webhook|manifest|cache.?control|cdn|exporter|queue|evict/i;
    for (const mod of [redisPackage, denoKvPackage, vercelPackage, isrModule, edgeModule]) {
      expect(Object.keys(mod).filter(name => forbidden.test(name))).toEqual([]);
    }
  });
});
