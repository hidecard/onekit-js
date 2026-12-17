import { createQueryClient } from '../src/modules/query';
import { createRouteDataPayload, parseRouteDataPayload } from '../src/modules/ssr-data';
import { createServerData } from '../src/modules/server-data';
import type { RouteDataSnapshot } from '../src/modules/router';

const snapshot: RouteDataSnapshot = { version: 1, fullPath: '/', routes: [{ path: '/' }] };
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('dehydrated error queries and SSR payloads', () => {
  it('serializes an Error query so payload creation succeeds and hydrate restores an Error', async () => {
    const server = createQueryClient();
    await expect(server.fetch('user', async () => {
      const error = new Error('boom') as Error & { status?: number };
      error.name = 'ApiError';
      error.status = 503;
      throw error;
    })).rejects.toThrow('boom');

    const dehydrated = server.dehydrate();
    expect(() => JSON.stringify(dehydrated)).not.toThrow();
    const serialized = await createRouteDataPayload(snapshot, {}, dehydrated);
    const payload = await parseRouteDataPayload(serialized);
    expect(payload?.query?.queries[0].state.status).toBe('error');

    const client = createQueryClient();
    client.hydrate(payload!.query!);
    const state = client.getState('user');
    expect(state.status).toBe('error');
    expect(state.error).toBeInstanceOf(Error);
    expect((state.error as Error).message).toBe('boom');
    expect((state.error as Error).name).toBe('ApiError');
    expect((state.error as { status?: number }).status).toBe(503);
  });

  it('makes non-Error thrown values JSON-safe in dehydrate', async () => {
    const server = createQueryClient();
    await expect(server.fetch('big', async () => { throw 10n; })).rejects.toBe(10n);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await expect(server.fetch('cyc', async () => { throw cyclic; })).rejects.toBe(cyclic);
    await expect(server.fetch('str', async () => { throw 'plain failure'; })).rejects.toBe('plain failure');

    const dehydrated = server.dehydrate();
    expect(() => JSON.stringify(dehydrated)).not.toThrow();
    await expect(createRouteDataPayload(snapshot, {}, dehydrated)).resolves.toContain('onekit-route-data');

    const client = createQueryClient();
    client.hydrate(JSON.parse(JSON.stringify(dehydrated)));
    expect((client.getState('big').error as Error).message).toContain('10');
    expect(client.getState('cyc').status).toBe('error');
    expect(client.getState('str').error).toBe('plain failure');
  });

  it('converts a manually supplied Error in a query snapshot instead of rejecting the payload', async () => {
    const serialized = await createRouteDataPayload(snapshot, {}, {
      queries: [{ key: 's:k', state: { status: 'error', error: new Error('legacy'), updatedAt: 1 } }],
    });
    const payload = await parseRouteDataPayload(serialized);
    const client = createQueryClient();
    client.hydrate(payload!.query!);
    expect((client.getState('k').error as Error).message).toBe('legacy');
  });

  it('still migrates legacy snapshot keys and keeps string/array keys distinct', () => {
    const client = createQueryClient();
    client.hydrate({ queries: [
      { key: '["b"]', state: { status: 'success', data: 2, updatedAt: 1 } },
      { key: 'plain', state: { status: 'success', data: 3, updatedAt: 1 } },
      { key: 'j:[{"x":1,"y":2}]', state: { status: 'success', data: 4, updatedAt: 1 } },
    ] });
    expect(client.getData(['b'])).toBe(2);
    expect(client.getData('["b"]')).toBeUndefined();
    expect(client.getData('plain')).toBe(3);
    expect(client.getData([{ y: 2, x: 1 }])).toBe(4);
  });
});

describe('post-commit handler failure semantics', () => {
  it('onError failure does not mask the mutation error or the settled outcome', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    const settled: unknown[] = [];
    await expect(client.mutate(1, {
      mutationFn: async () => { throw new Error('orig'); },
      optimistic: { key: 'k', update: () => 'new' },
      onError: () => { throw new Error('onError fail'); },
      onSettled: (_data, error) => { settled.push((error as Error).message); },
    })).rejects.toThrow('orig');
    expect(client.getData('k')).toBe('old');
    expect(settled).toEqual(['orig']);
  });

  it('onSettled failure masks neither success nor failure', async () => {
    const client = createQueryClient();
    await expect(client.mutate(1, {
      mutationFn: async () => 'done',
      onSettled: () => { throw new Error('settled fail'); },
    })).resolves.toBe('done');
    await expect(client.mutate(1, {
      mutationFn: async () => { throw new Error('orig'); },
      onSettled: () => { throw new Error('settled fail'); },
    })).rejects.toThrow('orig');
  });

  it('rollback failure does not mask the mutation error and onError still runs', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    let onErrorRan = false;
    await expect(client.mutate(1, {
      mutationFn: async () => { throw new Error('orig'); },
      optimistic: { key: 'k', update: () => 'new', rollback: () => { throw new Error('rollback fail'); } },
      onError: () => { onErrorRan = true; },
    })).rejects.toThrow('orig');
    expect(onErrorRan).toBe(true);
  });

  it('onSuccess failure still rejects without retry or rollback (existing contract)', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    let calls = 0;
    const settled: unknown[] = [];
    await expect(client.mutate(1, {
      mutationFn: async () => { calls += 1; return 'done'; },
      optimistic: { key: 'k', update: () => 'new' },
      retry: 2,
      onSuccess: () => { throw new Error('hook fail'); },
      onSettled: (data, error) => { settled.push(data, (error as Error).message); },
    })).rejects.toThrow('hook fail');
    expect(calls).toBe(1);
    expect(client.getData('k')).toBe('new');
    expect(settled).toEqual(['done', 'hook fail']);
  });

  it('a throwing listener does not block other listeners or the fetch', async () => {
    const client = createQueryClient();
    const seen: string[] = [];
    client.subscribe('k', () => { throw new Error('listener fail'); });
    client.subscribe('k', state => seen.push(state.status));
    await expect(client.fetch('k', async () => 'v')).resolves.toBe('v');
    expect(seen).toEqual(['pending', 'success']);
  });
});

describe('retry, backoff cancellation, and pre-aborted signals', () => {
  it('a throwing retry predicate ends the fetch with the loader error, not stuck pending', async () => {
    const client = createQueryClient();
    await expect(client.fetch('k', async () => { throw new Error('load fail'); }, {
      retry: () => { throw new Error('predicate fail'); },
    })).rejects.toThrow('load fail');
    expect(client.getState('k').status).toBe('error');
    expect((client.getState('k').error as Error).message).toBe('load fail');
  });

  it('a throwing retryDelay ends the mutation with rollback and onError', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    let onErrorRan = false;
    await expect(client.mutate(1, {
      mutationFn: async () => { throw new Error('orig'); },
      optimistic: { key: 'k', update: () => 'new' },
      retry: 1,
      retryDelay: () => { throw new Error('delay fail'); },
      onError: () => { onErrorRan = true; },
    })).rejects.toThrow('orig');
    expect(client.getData('k')).toBe('old');
    expect(onErrorRan).toBe(true);
  });

  it('cancel during retry backoff reverts state instead of leaving it pending', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    let attempts = 0;
    const pending = client.fetch('k', async () => { attempts += 1; throw new Error('fail'); }, { retry: 5, retryDelay: 50 });
    await tick(10);
    client.cancel('k');
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(attempts).toBe(1);
    expect(client.getState('k')).toMatchObject({ status: 'success', data: 'old' });
    await expect(client.fetch('k', async () => 'fresh')).resolves.toBe('fresh');
  });

  it('aborting a mutation during backoff rolls back and runs onError', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    const controller = new AbortController();
    let onErrorRan = false;
    const pending = client.mutate(1, {
      mutationFn: async () => { throw new Error('orig'); },
      optimistic: { key: 'k', update: () => 'new' },
      retry: 5,
      retryDelay: 50,
      signal: controller.signal,
      onError: () => { onErrorRan = true; },
    });
    await tick(10);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(client.getData('k')).toBe('old');
    expect(onErrorRan).toBe(true);
  });

  it('pre-aborted fetch and mutation run no loader, hooks, or optimistic update', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    const controller = new AbortController();
    controller.abort();
    let loaderCalls = 0;
    await expect(client.fetch('k', async () => { loaderCalls += 1; return 'v'; }, { signal: controller.signal, staleTime: 60_000 }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(loaderCalls).toBe(0);
    expect(client.getState('k')).toMatchObject({ status: 'success', data: 'old' });

    let onMutateRan = false;
    await expect(client.mutate(1, {
      mutationFn: async () => 'done',
      optimistic: { key: 'k', update: () => 'new' },
      onMutate: () => { onMutateRan = true; },
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(onMutateRan).toBe(false);
    expect(client.getData('k')).toBe('old');
  });
});

describe('observer notify semantics', () => {
  it('unsubscribing another listener during notify skips it; subscribing during notify waits for the next change', () => {
    const client = createQueryClient();
    const seen: string[] = [];
    let unsubscribeB = () => undefined;
    client.subscribe('k', () => { seen.push('A'); unsubscribeB(); });
    unsubscribeB = client.subscribe('k', () => seen.push('B'));
    client.setData('k', 1);
    expect(seen).toEqual(['A']);

    const client2 = createQueryClient();
    const seen2: string[] = [];
    client2.subscribe('k', state => {
      seen2.push(`A:${state.data}`);
      client2.subscribe('k', late => seen2.push(`late:${late.data}`));
    });
    client2.setData('k', 1);
    expect(seen2).toEqual(['A:1']);
    client2.setData('k', 2);
    expect(seen2).toEqual(['A:1', 'A:2', 'late:2']);
  });

  it('reentrant fetch from a pending listener deduplicates instead of recursing', async () => {
    const client = createQueryClient();
    let calls = 0;
    client.subscribe('k', state => {
      if (state.status === 'pending') void client.fetch('k', async () => { calls += 1; return 'inner'; });
    });
    await expect(client.fetch('k', async () => { calls += 1; await tick(5); return 'outer'; })).resolves.toBe('outer');
    expect(calls).toBe(1);
    expect(client.getData('k')).toBe('outer');
  });

  it('mutating a returned or notified state object does not corrupt the cache', async () => {
    const client = createQueryClient();
    client.subscribe('k', state => { (state as { data?: unknown }).data = 'hacked'; });
    client.setData('k', 'real');
    expect(client.getData('k')).toBe('real');
    const state = client.getState('k') as { status: string; data?: unknown };
    state.status = 'error';
    state.data = 'hacked';
    expect(client.getState('k')).toMatchObject({ status: 'success', data: 'real' });
  });
});

describe('in-flight supersede semantics', () => {
  it('invalidate during a flight is not undone by the commit', async () => {
    const client = createQueryClient();
    let resolveLoad: (value: string) => void = () => undefined;
    let calls = 0;
    const pending = client.fetch('k', () => { calls += 1; return new Promise<string>(resolve => { resolveLoad = resolve; }); });
    client.invalidate('k');
    resolveLoad('v1');
    await expect(pending).resolves.toBe('v1');
    expect(client.getState('k').updatedAt).toBe(0);
    await expect(client.fetch('k', async () => { calls += 1; return 'v2'; }, { staleTime: 60_000 })).resolves.toBe('v2');
    expect(calls).toBe(2);
  });

  it('setData during a flight wins over the loader commit and does not wedge later fetches', async () => {
    const client = createQueryClient();
    let resolveLoad: (value: string) => void = () => undefined;
    const pending = client.fetch('k', () => new Promise<string>(resolve => { resolveLoad = resolve; }));
    client.setData('k', 'manual');
    resolveLoad('loader');
    await expect(pending).resolves.toBe('loader');
    expect(client.getData('k')).toBe('manual');
    await expect(client.fetch('k', async () => 'next')).resolves.toBe('next');
    expect(client.getData('k')).toBe('next');
  });

  it('remove during a flight does not notify orphan listeners with success', async () => {
    const client = createQueryClient();
    const seen: string[] = [];
    client.subscribe('k', state => seen.push(state.status));
    let resolveLoad: (value: string) => void = () => undefined;
    const pending = client.fetch('k', () => new Promise<string>(resolve => { resolveLoad = resolve; }));
    client.remove('k');
    resolveLoad('v');
    await pending.catch(() => undefined);
    await tick();
    // Cancellation reverts to idle; the orphaned loader never reports success.
    expect(seen).toEqual(['pending', 'idle']);
    expect(client.getState('k').status).toBe('idle');
  });

  it('cancel reverts even when the loader ignores the abort signal', async () => {
    const client = createQueryClient();
    client.setData('k', 'old');
    let resolveLoad: (value: string) => void = () => undefined;
    const pending = client.fetch('k', () => new Promise<string>(resolve => { resolveLoad = resolve; }));
    client.cancel('k');
    expect(client.getState('k')).toMatchObject({ status: 'success', data: 'old' });
    resolveLoad('new');
    await pending.catch(() => undefined);
    await tick();
    expect(client.getData('k')).toBe('old');
  });

  it('one deduped caller aborting does not cancel the shared load for the other', async () => {
    const client = createQueryClient();
    const first = new AbortController();
    const second = new AbortController();
    let loaderSignal: AbortSignal | undefined;
    let resolveLoad: (value: string) => void = () => undefined;
    const loader = ({ signal }: { signal: AbortSignal }) => {
      loaderSignal = signal;
      return new Promise<string>(resolve => { resolveLoad = resolve; });
    };
    const pendingFirst = client.fetch('k', loader, { signal: first.signal });
    const pendingSecond = client.fetch('k', loader, { signal: second.signal });
    first.abort();
    await expect(pendingFirst).rejects.toMatchObject({ name: 'AbortError' });
    expect(loaderSignal?.aborted).toBe(false);
    resolveLoad('v');
    await expect(pendingSecond).resolves.toBe('v');
    expect(client.getData('k')).toBe('v');
  });

  it('all deduped callers aborting cancels the loader and reverts state', async () => {
    const client = createQueryClient();
    const first = new AbortController();
    const second = new AbortController();
    let loaderSignal: AbortSignal | undefined;
    const loader = ({ signal }: { signal: AbortSignal }) => {
      loaderSignal = signal;
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    };
    const pendingFirst = client.fetch('k', loader, { signal: first.signal });
    const pendingSecond = client.fetch('k', loader, { signal: second.signal });
    first.abort();
    expect(loaderSignal?.aborted).toBe(false);
    second.abort();
    expect(loaderSignal?.aborted).toBe(true);
    await expect(pendingFirst).rejects.toMatchObject({ name: 'AbortError' });
    await expect(pendingSecond).rejects.toMatchObject({ name: 'AbortError' });
    await tick();
    expect(client.getState('k').status).toBe('idle');
  });
});

describe('initial data, hydrate, and persistence restore', () => {
  it('initialData applies even when a subscriber created the record first', async () => {
    const client = createQueryClient();
    const seen: string[] = [];
    client.subscribe('k', state => seen.push(state.status));
    let calls = 0;
    await expect(client.fetch('k', async () => { calls += 1; return 'net'; }, { initialData: 'init', staleTime: 60_000 }))
      .resolves.toBe('init');
    expect(calls).toBe(0);
    expect(seen).toEqual(['success']);
  });

  it('hydrate aborts an in-flight loader and normalizes a pending snapshot entry', async () => {
    const client = createQueryClient();
    let loaderSignal: AbortSignal | undefined;
    let resolveLoad: (value: string) => void = () => undefined;
    const pending = client.fetch('k', ({ signal }: { signal: AbortSignal }) => {
      loaderSignal = signal;
      return new Promise<string>(resolve => { resolveLoad = resolve; });
    });
    client.hydrate({ queries: [{ key: 's:k', state: { status: 'success', data: 'hydrated', updatedAt: Date.now() } }] });
    expect(loaderSignal?.aborted).toBe(true);
    resolveLoad('loader');
    await pending.catch(() => undefined);
    expect(client.getData('k')).toBe('hydrated');

    const client2 = createQueryClient();
    client2.hydrate({ queries: [
      { key: 's:a', state: { status: 'pending', updatedAt: 1 } },
      { key: 's:b', state: { status: 'pending', data: 'kept', updatedAt: 1 } },
    ] });
    expect(client2.getState('a').status).toBe('idle');
    expect(client2.getState('b')).toMatchObject({ status: 'success', data: 'kept' });
  });

  it('persistence restore does not overwrite fresher local data', async () => {
    let resolveGet: (value: string) => void = () => undefined;
    const storage = {
      getItem: () => new Promise<string>(resolve => { resolveGet = resolve; }),
      setItem: () => undefined,
    };
    const client = createQueryClient({ persistence: { storage, key: 'x' } });
    client.setData('k', 'fresh-local');
    resolveGet(JSON.stringify({ queries: [{ key: 's:k', state: { status: 'success', data: 'stale-persisted', updatedAt: Date.now() - 10_000 } }] }));
    await tick(10);
    expect(client.getData('k')).toBe('fresh-local');
    client.dispose();
  });

  it('persistence restore notifies subscribers that mounted before it resolved', async () => {
    let resolveGet: (value: string) => void = () => undefined;
    const storage = {
      getItem: () => new Promise<string>(resolve => { resolveGet = resolve; }),
      setItem: () => undefined,
    };
    const client = createQueryClient({ persistence: { storage, key: 'x' } });
    const seen: string[] = [];
    client.subscribe('k', state => seen.push(state.status));
    resolveGet(JSON.stringify({ queries: [{ key: 's:k', state: { status: 'success', data: 'restored', updatedAt: Date.now() } }] }));
    await tick(10);
    expect(client.getData('k')).toBe('restored');
    expect(seen).toEqual(['success']);
    client.dispose();
  });
});

describe('mutation queueing, key encoding, and signal listener cleanup', () => {
  it('a slow failing mutation rollback does not clobber a newer committed optimistic value', async () => {
    const client = createQueryClient();
    client.setData('k', 'A');
    let rejectFirst: (error: Error) => void = () => undefined;
    const first = client.mutate(1, {
      mutationFn: () => new Promise<string>((_resolve, reject) => { rejectFirst = reject; }),
      optimistic: { key: 'k', update: () => 'B' },
    });
    await client.mutate(2, {
      mutationFn: async () => 'ok',
      optimistic: { key: 'k', update: () => 'C' },
    });
    expect(client.getData('k')).toBe('C');
    rejectFirst(new Error('first failed'));
    await expect(first).rejects.toThrow('first failed');
    expect(client.getData('k')).toBe('C');
  });

  it('array keys distinguish undefined, null, NaN, -0, bigint, and object key order is stable', async () => {
    const client = createQueryClient();
    client.setData(['a', undefined], 'undef');
    client.setData(['a', null], 'null');
    client.setData(['a', Number.NaN], 'nan');
    client.setData(['a', -0], 'negzero');
    client.setData(['a', 0], 'zero');
    client.setData(['a', 10n], 'bigint');
    client.setData([{ x: 1, y: 2 }], 'obj');
    expect(client.getData(['a', undefined])).toBe('undef');
    expect(client.getData(['a', null])).toBe('null');
    expect(client.getData(['a', Number.NaN])).toBe('nan');
    expect(client.getData(['a', -0])).toBe('negzero');
    expect(client.getData(['a', 0])).toBe('zero');
    expect(client.getData(['a', 10n])).toBe('bigint');
    expect(client.getData([{ y: 2, x: 1 }])).toBe('obj');

    const restored = createQueryClient();
    restored.hydrate(JSON.parse(JSON.stringify(client.dehydrate())));
    expect(restored.getData(['a', undefined])).toBe('undef');
    expect(restored.getData([{ y: 2, x: 1 }])).toBe('obj');
    await expect(restored.fetch(['a', 10n], async () => 'net', { staleTime: 60_000 })).resolves.toBe('bigint');
  });

  it('settled fetches and mutations remove their abort listener from the caller signal', async () => {
    const client = createQueryClient();
    const controller = new AbortController();
    let added = 0;
    let removed = 0;
    const signal = controller.signal as AbortSignal & {
      addEventListener: typeof controller.signal.addEventListener;
      removeEventListener: typeof controller.signal.removeEventListener;
    };
    const originalAdd = signal.addEventListener.bind(signal);
    const originalRemove = signal.removeEventListener.bind(signal);
    signal.addEventListener = ((...args: Parameters<typeof originalAdd>) => { added += 1; return originalAdd(...args); }) as typeof originalAdd;
    signal.removeEventListener = ((...args: Parameters<typeof originalRemove>) => { removed += 1; return originalRemove(...args); }) as typeof originalRemove;

    for (let index = 0; index < 3; index += 1) {
      await client.fetch(`k${index}`, async () => 'v', { signal });
    }
    await client.mutate(1, { mutationFn: async () => 'done', signal });
    expect(added).toBeGreaterThan(0);
    expect(removed).toBe(added);
  });

  it('revalidate still works after the original fetch signal aborted', async () => {
    const client = createQueryClient();
    const controller = new AbortController();
    let calls = 0;
    await client.fetch('k', async () => { calls += 1; return calls; }, { signal: controller.signal });
    controller.abort();
    await client.revalidate('manual');
    expect(calls).toBe(2);
  });
});

describe('server-data mediums', () => {
  it('cache get/set/delete failures do not break load or invalidate', async () => {
    const cache = {
      get: async () => { throw new Error('cache down'); },
      set: async () => { throw new Error('cache down'); },
      delete: async () => { throw new Error('cache down'); },
      clear: async () => { throw new Error('cache down'); },
    };
    const resource = createServerData<string, string>({ load: async () => 'v', cache });
    await expect(resource.load('x')).resolves.toBe('v');
    await expect(resource.invalidate('x')).resolves.toBeUndefined();
    await expect(resource.clear()).resolves.toBeUndefined();
  });

  it('deduplicates while the cache lookup is still pending', async () => {
    let calls = 0;
    const cache = {
      get: async () => { await tick(20); return undefined; },
      set: async () => undefined,
      delete: async () => undefined,
      clear: async () => undefined,
    };
    const resource = createServerData<string, string>({
      load: async () => { calls += 1; return 'v'; },
      cache,
    });
    await expect(Promise.all([resource.load('x'), resource.load('x')])).resolves.toEqual(['v', 'v']);
    expect(calls).toBe(1);
  });

  it('invalidate during the cache lookup does not serve the pre-invalidation entry', async () => {
    let calls = 0;
    let resolveGet: (value: { data: string; updatedAt: number }) => void = () => undefined;
    const cache = {
      get: () => new Promise<{ data: string; updatedAt: number }>(resolve => { resolveGet = resolve; }),
      set: async () => undefined,
      delete: async () => undefined,
      clear: async () => undefined,
    };
    const resource = createServerData<string, string>({
      load: async () => { calls += 1; return 'fresh'; },
      cache,
    });
    const pending = resource.load('x');
    await tick();
    await resource.invalidate('x');
    resolveGet({ data: 'stale', updatedAt: Date.now() });
    await expect(pending).resolves.toBe('fresh');
    expect(calls).toBe(1);
  });

  it('one deduped caller aborting does not cancel the shared server load', async () => {
    const first = new AbortController();
    const second = new AbortController();
    let loaderSignal: AbortSignal | undefined;
    let resolveLoad: (value: string) => void = () => undefined;
    const resource = createServerData<string, string>({
      load: (_input, { signal }) => {
        loaderSignal = signal;
        return new Promise<string>(resolve => { resolveLoad = resolve; });
      },
    });
    const pendingFirst = resource.load('x', { signal: first.signal });
    const pendingSecond = resource.load('x', { signal: second.signal });
    await tick();
    first.abort();
    await expect(pendingFirst).rejects.toMatchObject({ name: 'AbortError' });
    expect(loaderSignal?.aborted).toBe(false);
    resolveLoad('v');
    await expect(pendingSecond).resolves.toBe('v');
  });

  it('default key distinguishes NaN/null/undefined and is stable for object key order', async () => {
    let calls = 0;
    const resource = createServerData<unknown, number>({ load: async () => { calls += 1; return calls; } });
    await expect(resource.load(Number.NaN)).resolves.toBe(1);
    await expect(resource.load(null)).resolves.toBe(2);
    await expect(resource.load(undefined)).resolves.toBe(3);
    await expect(resource.load({ x: 1, y: 2 })).resolves.toBe(4);
    await expect(resource.load({ y: 2, x: 1 })).resolves.toBe(4);
    expect(calls).toBe(4);
  });
});
