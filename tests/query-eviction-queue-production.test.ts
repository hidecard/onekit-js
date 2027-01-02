import { createQueryClient } from '../src/modules/query';

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

describe('query gcTime eviction', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('evicts an inactive entry after gcTime and keeps it before', async () => {
    const client = createQueryClient({ gcTime: 1000 });
    await client.fetch('a', async () => 'A');
    jest.advanceTimersByTime(999);
    expect(client.getData('a')).toBe('A');
    // The read above counts as use and restarts the window.
    jest.advanceTimersByTime(999);
    expect(client.dehydrate().queries).toHaveLength(1);
    jest.advanceTimersByTime(1000);
    expect(client.getState('a').status).toBe('idle');
    expect(client.dehydrate().queries).toHaveLength(0);
    client.dispose();
  });

  it('never evicts by default (historical unbounded cache)', async () => {
    const client = createQueryClient();
    await client.fetch('a', async () => 'A');
    jest.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(client.getData('a')).toBe('A');
    client.dispose();
  });

  it('a subscriber keeps the entry alive; the window starts at unsubscribe', async () => {
    const client = createQueryClient({ gcTime: 100 });
    await client.fetch('a', async () => 'A');
    const unsubscribe = client.subscribe('a', () => undefined);
    jest.advanceTimersByTime(10_000);
    expect(client.dehydrate().queries).toHaveLength(1);
    unsubscribe();
    jest.advanceTimersByTime(99);
    expect(client.dehydrate().queries).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(client.dehydrate().queries).toHaveLength(0);
    client.dispose();
  });

  it('does not evict an in-flight load; the window starts when it settles', async () => {
    const client = createQueryClient({ gcTime: 100 });
    let resolveLoad: (value: string) => void = () => undefined;
    const pending = client.fetch('a', () => new Promise<string>(resolve => { resolveLoad = resolve; }));
    jest.advanceTimersByTime(10_000);
    resolveLoad('A');
    await expect(pending).resolves.toBe('A');
    jest.advanceTimersByTime(99);
    expect(client.dehydrate().queries).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(client.dehydrate().queries).toHaveLength(0);
    client.dispose();
  });

  it('per-query gcTime overrides the client value and Infinity disables it', async () => {
    const client = createQueryClient({ gcTime: 100 });
    await client.fetch('short', async () => 1, { gcTime: 10 });
    await client.fetch('kept', async () => 2, { gcTime: Infinity });
    await client.fetch('default', async () => 3);
    jest.advanceTimersByTime(50);
    expect(client.getState('short').status).toBe('idle');
    expect(client.dehydrate().queries.map(query => query.key).sort()).toEqual(['s:default', 's:kept']);
    jest.advanceTimersByTime(100);
    expect(client.dehydrate().queries.map(query => query.key)).toEqual(['s:kept']);
    client.dispose();
  });

  it('gcTime 0 evicts as soon as the entry is inactive', async () => {
    const client = createQueryClient({ gcTime: 0 });
    await client.fetch('a', async () => 'A');
    jest.advanceTimersByTime(0);
    expect(client.getState('a').status).toBe('idle');
    client.dispose();
  });

  it('dispose stops pending eviction', async () => {
    const client = createQueryClient({ gcTime: 100 });
    await client.fetch('a', async () => 'A');
    client.dispose();
    jest.advanceTimersByTime(10_000);
    expect(client.dehydrate().queries).toHaveLength(1);
  });

  it('eviction is persisted so the stored cache shrinks too', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
    const client = createQueryClient({ gcTime: 100, persistence: { storage, key: 'gc-cache' } });
    client.setData('a', 'A');
    jest.advanceTimersByTime(0);
    await Promise.resolve();
    expect(JSON.parse(values.get('gc-cache') ?? '{}').queries).toHaveLength(1);
    jest.advanceTimersByTime(100);
    jest.advanceTimersByTime(1); // flush the debounced persistence write
    await Promise.resolve();
    expect(JSON.parse(values.get('gc-cache') ?? '{}').queries).toHaveLength(0);
    client.dispose();
  });

  it('rejects invalid gcTime values without running the loader', async () => {
    expect(() => createQueryClient({ gcTime: -1 })).toThrow(TypeError);
    expect(() => createQueryClient({ gcTime: Number.NaN })).toThrow(TypeError);
    const client = createQueryClient();
    let loads = 0;
    await expect(client.fetch('a', async () => { loads += 1; return 1; }, { gcTime: -5 })).rejects.toThrow(TypeError);
    expect(loads).toBe(0);
    client.dispose();
  });
});

describe('query maxEntries LRU eviction', () => {
  it('evicts least-recently-used inactive entries; reads count as use', async () => {
    const client = createQueryClient({ maxEntries: 2 });
    await client.fetch('a', async () => 'A');
    await client.fetch('b', async () => 'B');
    expect(client.getData('a')).toBe('A'); // a is now most-recently-used
    await client.fetch('c', async () => 'C');
    expect(client.getState('b').status).toBe('idle');
    expect(client.getData('a')).toBe('A');
    expect(client.getData('c')).toBe('C');
    expect(client.dehydrate().queries).toHaveLength(2);
    client.dispose();
  });

  it('never evicts subscribed or in-flight entries; the cap is soft while they are active', async () => {
    const client = createQueryClient({ maxEntries: 1 });
    const unsubscribe = client.subscribe('pinned', () => undefined);
    client.setData('pinned', 'P');
    await client.fetch('other', async () => 'O');
    // Both survive: pinned is subscribed, other was just written.
    expect(client.getData('pinned')).toBe('P');
    expect(client.getData('other')).toBe('O');
    unsubscribe();
    // Once pinned is inactive the cap is enforced again.
    expect(client.dehydrate().queries).toHaveLength(1);
    client.dispose();
  });

  it('an in-flight entry survives inserts and the cap applies after it settles', async () => {
    const client = createQueryClient({ maxEntries: 1 });
    let resolveLoad: (value: string) => void = () => undefined;
    const pending = client.fetch('slow', () => new Promise<string>(resolve => { resolveLoad = resolve; }));
    client.setData('b', 'B');
    expect(client.getData('b')).toBe('B');
    resolveLoad('S');
    await expect(pending).resolves.toBe('S');
    expect(client.dehydrate().queries.map(query => query.key)).toEqual(['s:slow']);
    client.dispose();
  });

  it('hydrate respects the cap, evicting the oldest restored entries', () => {
    const source = createQueryClient();
    source.setData('a', 1);
    source.setData('b', 2);
    source.setData('c', 3);
    const client = createQueryClient({ maxEntries: 2 });
    client.hydrate(JSON.parse(JSON.stringify(source.dehydrate())));
    expect(client.getState('a').status).toBe('idle');
    expect(client.getData('b')).toBe(2);
    expect(client.getData('c')).toBe(3);
    source.dispose();
    client.dispose();
  });

  it('rejects invalid maxEntries values', () => {
    expect(() => createQueryClient({ maxEntries: 0 })).toThrow(TypeError);
    expect(() => createQueryClient({ maxEntries: 1.5 })).toThrow(TypeError);
    expect(() => createQueryClient({ maxEntries: -2 })).toThrow(TypeError);
    expect(() => createQueryClient({ maxEntries: Infinity })).not.toThrow();
  });
});

describe('mutation queue', () => {
  it('queue: true runs mutations serially including hooks and optimistic updates', async () => {
    const client = createQueryClient();
    client.setData('k', 0);
    const events: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const first = client.mutate(1, {
      queue: true,
      onMutate: () => { events.push('first:onMutate'); },
      optimistic: { key: 'k', update: () => 1 },
      mutationFn: () => new Promise<string>(resolve => { releaseFirst = () => resolve('one'); }),
      onSettled: () => { events.push('first:settled'); },
    });
    const second = client.mutate(2, {
      queue: true,
      onMutate: () => { events.push('second:onMutate'); },
      optimistic: { key: 'k', update: current => (current as number) + 10 },
      mutationFn: async () => { events.push('second:fn'); return 'two'; },
    });
    await tick(5);
    // Second has not started: no hooks, no optimistic write over the first.
    expect(events).toEqual(['first:onMutate']);
    expect(client.getData('k')).toBe(1);
    releaseFirst();
    await expect(first).resolves.toBe('one');
    await expect(second).resolves.toBe('two');
    expect(events).toEqual(['first:onMutate', 'first:settled', 'second:onMutate', 'second:fn']);
    expect(client.getData('k')).toBe(11);
    client.dispose();
  });

  it('named scopes are serial within a scope and parallel across scopes', async () => {
    const client = createQueryClient();
    const events: string[] = [];
    let release: () => void = () => undefined;
    const blocker = client.mutate(1, {
      queue: 'a',
      mutationFn: () => new Promise<string>(resolve => { release = () => resolve('a1'); }),
    });
    const sameScope = client.mutate(2, {
      queue: 'a',
      mutationFn: async () => { events.push('a2'); return 'a2'; },
    });
    const otherScope = client.mutate(3, {
      queue: 'b',
      mutationFn: async () => { events.push('b1'); return 'b1'; },
    });
    await expect(otherScope).resolves.toBe('b1');
    expect(events).toEqual(['b1']);
    release();
    await expect(blocker).resolves.toBe('a1');
    await expect(sameScope).resolves.toBe('a2');
    expect(events).toEqual(['b1', 'a2']);
    client.dispose();
  });

  it('client mutationQueue serializes by default and queue: false opts out', async () => {
    const client = createQueryClient({ mutationQueue: true });
    const events: string[] = [];
    let release: () => void = () => undefined;
    const first = client.mutate(1, {
      mutationFn: () => new Promise<string>(resolve => { release = () => resolve('one'); }),
    });
    const queued = client.mutate(2, {
      mutationFn: async () => { events.push('queued'); return 'two'; },
    });
    const unqueued = client.mutate(3, {
      queue: false,
      mutationFn: async () => { events.push('unqueued'); return 'three'; },
    });
    await expect(unqueued).resolves.toBe('three');
    expect(events).toEqual(['unqueued']);
    release();
    await expect(first).resolves.toBe('one');
    await expect(queued).resolves.toBe('two');
    expect(events).toEqual(['unqueued', 'queued']);
    client.dispose();
  });

  it('mutations run concurrently by default (historical behavior)', async () => {
    const client = createQueryClient();
    let release: () => void = () => undefined;
    const first = client.mutate(1, {
      mutationFn: () => new Promise<string>(resolve => { release = () => resolve('one'); }),
    });
    await expect(client.mutate(2, { mutationFn: async () => 'two' })).resolves.toBe('two');
    release();
    await expect(first).resolves.toBe('one');
    client.dispose();
  });

  it('a failing queued mutation rolls back before the next one starts and does not block it', async () => {
    const client = createQueryClient();
    client.setData('k', 'base');
    const seenBySecond: unknown[] = [];
    const first = client.mutate(1, {
      queue: true,
      optimistic: { key: 'k', update: () => 'optimistic' },
      mutationFn: async () => { throw new Error('nope'); },
    });
    const second = client.mutate(2, {
      queue: true,
      onMutate: () => { seenBySecond.push(client.getData('k')); },
      mutationFn: async () => 'ok',
    });
    await expect(first).rejects.toThrow('nope');
    await expect(second).resolves.toBe('ok');
    expect(seenBySecond).toEqual(['base']);
    client.dispose();
  });

  it('aborting while queued rejects promptly, runs nothing, and the queue moves on', async () => {
    const client = createQueryClient();
    client.setData('k', 'base');
    let release: () => void = () => undefined;
    const first = client.mutate(1, {
      queue: true,
      mutationFn: () => new Promise<string>(resolve => { release = () => resolve('one'); }),
    });
    const controller = new AbortController();
    let secondRan = false;
    const second = client.mutate(2, {
      queue: true,
      signal: controller.signal,
      onMutate: () => { secondRan = true; },
      optimistic: { key: 'k', update: () => 'changed' },
      mutationFn: async () => { secondRan = true; return 'two'; },
    });
    const third = client.mutate(3, {
      queue: true,
      mutationFn: async () => 'three',
    });
    await tick(5);
    controller.abort();
    // Rejects before the first mutation finishes.
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    expect(secondRan).toBe(false);
    expect(client.getData('k')).toBe('base');
    release();
    await expect(first).resolves.toBe('one');
    await expect(third).resolves.toBe('three');
    expect(secondRan).toBe(false);
    client.dispose();
  });

  it('a pre-aborted queued mutation does not hold a slot; empty scope is rejected', async () => {
    const client = createQueryClient();
    const controller = new AbortController();
    controller.abort();
    await expect(client.mutate(1, {
      queue: true,
      signal: controller.signal,
      mutationFn: async () => 'never',
    })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(client.mutate(2, { queue: true, mutationFn: async () => 'ok' })).resolves.toBe('ok');
    await expect(client.mutate(3, { queue: '', mutationFn: async () => 'never' })).rejects.toThrow(TypeError);
    client.dispose();
  });
});
