/**
 * Regression tests for the 2026-12-17 production-readiness audit
 * (docs/PRODUCTION_AUDIT.md). Each test pins a bug that was reproduced
 * against the pre-audit code.
 */
import { batch, effect, h, reactive, renderToString, watch } from '../src/index';
import { createRouter } from '../src/modules/router';
import { QueryClient } from '../src/modules/query';
import { createServerData } from '../src/modules/server-data';

describe('reactive audit regressions', () => {
  it('a throwing effect does not poison the batch queue or lose siblings', async () => {
    const state = reactive({ a: 0, b: 0 });
    const seen: string[] = [];
    effect(() => {
      if (state.a === 1) throw new Error('boom');
      seen.push(`A${state.a}`);
    });
    effect(() => seen.push(`B${state.b}`));
    expect(() => batch(() => { state.a = 1; state.b = 1; })).toThrow('boom');
    expect(seen).toContain('B1');
    // Queue is not stuck: later updates still flush, no uncaught rethrow.
    state.b = 2;
    await Promise.resolve();
    expect(seen).toContain('B2');
  });

  it('delete, key addition, iteration and `in` are reactive', () => {
    const state = reactive<Record<string, number>>({ a: 1, b: 2 });
    const seen: string[] = [];
    effect(() => {
      seen.push(`${Object.keys(state).join(',')}|${'a' in state}|${state.a}`);
    });
    delete state.a;
    state.c = 3;
    expect(seen[seen.length - 1]).toBe('b,c|false|undefined');
    expect(seen.length).toBeGreaterThan(1);
  });

  it('reactive(proxy) is identity and cyclic deep watch terminates', () => {
    const state = reactive<{ a: { x: number; self?: unknown } }>({ a: { x: 1 } });
    expect(reactive(state)).toBe(state);
    state.a.self = state.a;
    expect(state.a.self).toBe(state.a);
    const stopWatch = watch(state.a, () => undefined);
    stopWatch();
  });

  it('does not wrap Map/Date built-ins', () => {
    const state = reactive({ map: new Map([['a', 1]]), date: new Date(0) });
    expect(state.map.get('a')).toBe(1);
    expect(state.date.getTime()).toBe(0);
  });

  it('NaN assignment does not retrigger', () => {
    const state = reactive({ n: 0 });
    let runs = 0;
    effect(() => { runs += 1; void state.n; });
    state.n = NaN;
    state.n = NaN;
    expect(runs).toBe(2);
  });

  it('watchers batch like effects and stopped watchers do not fire', () => {
    const state = reactive({ n: 0 });
    const calls: Array<[unknown, unknown]> = [];
    watch(() => state.n, (next, prev) => calls.push([next, prev]));
    batch(() => { state.n = 1; state.n = 2; state.n = 3; });
    expect(calls).toEqual([[3, 0]]);

    const order: string[] = [];
    let stopSecond = () => undefined;
    watch(() => state.n, () => { order.push('w1'); stopSecond(); });
    stopSecond = watch(() => state.n, () => order.push('w2'));
    state.n = 4;
    expect(order).toEqual(['w1']);
  });

  it('deep watch on a getter source and shallow watch on an object source fire', () => {
    const state = reactive({ obj: { x: 1 } });
    let deepCalls = 0;
    watch(() => state.obj, () => { deepCalls += 1; }, { deep: true });
    state.obj.x = 2;
    expect(deepCalls).toBe(1);

    let shallowCalls = 0;
    watch(state.obj, () => { shallowCalls += 1; }, { deep: false });
    state.obj.x = 3;
    expect(shallowCalls).toBe(1);
  });
});

describe('router audit regressions', () => {
  it('optional segments and optional catch-all match the parent path', async () => {
    const router = createRouter([
      { path: '/reports/:id/:tab?' },
      { path: '/docs/*?' },
      { path: '/opt/:lang?/about' },
    ], { mode: 'memory', initialPath: '/' });
    expect((await router.navigate('/reports/1'))?.location.params).toEqual({ id: '1', tab: '' });
    expect((await router.navigate('/reports/1/settings'))?.location.params.tab).toBe('settings');
    expect(await router.navigate('/docs')).not.toBeNull();
    expect((await router.navigate('/docs/a/b'))?.location.params.wildcard).toBe('a/b');
    expect((await router.navigate('/opt/about'))?.location.params).toEqual({ lang: '' });
    expect((await router.navigate('/opt/en/about'))?.location.params.lang).toBe('en');
  });

  it('guard redirect loops terminate with an error and RouteLocation redirects work', async () => {
    const looping = createRouter([
      { path: '/a', beforeEnter: () => '/b' },
      { path: '/b', beforeEnter: () => '/a' },
    ], { mode: 'memory', initialPath: '/' });
    await expect(looping.navigate('/a')).rejects.toThrow(/redirect loop/);

    const router = createRouter([
      {
        path: '/a',
        beforeEnter: () => ({ path: '/b', fullPath: '/b', params: {}, query: {}, hash: '' }),
      },
      { path: '/b' },
    ], { mode: 'memory', initialPath: '/' });
    await router.navigate('/a');
    expect(router.getCurrentPath()).toBe('/b');
  });

  it('__proto__ query keys and malformed encoding do not corrupt or crash navigation', async () => {
    const router = createRouter([{ path: '/u/:id' }], { mode: 'memory', initialPath: '/' });
    const matched = await router.navigate('/u/1?__proto__=x&__proto__=y&constructor=c');
    expect(matched?.location.query['__proto__']).toEqual(['x', 'y']);
    expect(matched?.location.query.constructor).toBe('c');
    expect(matched?.location.fullPath).toContain('constructor=c');
    const malformed = await router.navigate('/u/%E0%A4%A');
    expect(malformed?.location.params.id).toBe('%E0%A4%A');
  });

  it('base root with query string matches', async () => {
    const router = createRouter([{ path: '/' }], { mode: 'memory', base: '/app', initialPath: '/app?x=1' });
    const matched = await router.start();
    expect(matched?.location.path).toBe('/');
    expect(matched?.location.query.x).toBe('1');
  });

  it('a throwing listener does not block other listeners', async () => {
    const router = createRouter([{ path: '/' }, { path: '/b' }], { mode: 'memory', initialPath: '/' });
    await router.start();
    const seen: string[] = [];
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    router.subscribe(() => { throw new Error('listener boom'); });
    router.subscribe(to => seen.push(to.path));
    await router.navigate('/b');
    expect(seen).toEqual(['/b']);
    spy.mockRestore();
  });
});

describe('query/server-data audit regressions', () => {
  it('mutation onSuccess failure does not retry the mutation', async () => {
    const client = new QueryClient();
    let mutationCalls = 0;
    await expect(client.mutate('vars', {
      mutationFn: async () => { mutationCalls += 1; return 'ok'; },
      retry: 1,
      onSuccess: () => { throw new Error('hook boom'); },
    })).rejects.toThrow('hook boom');
    expect(mutationCalls).toBe(1);
  });

  it('optimistic rollback with no previous data restores idle, not fake success', async () => {
    const client = new QueryClient();
    await expect(client.mutate('vars', {
      mutationFn: async () => { throw new Error('nope'); },
      optimistic: { key: 'k', update: () => 'optimistic' },
    })).rejects.toThrow('nope');
    expect(client.getState('k').status).toBe('idle');
    let loaderCalls = 0;
    const value = await client.fetch('k', async () => { loaderCalls += 1; return 'real'; }, { staleTime: 60_000 });
    expect(value).toBe('real');
    expect(loaderCalls).toBe(1);
  });

  it('fetch after cancel starts fresh instead of joining the aborted promise', async () => {
    const client = new QueryClient();
    let calls = 0;
    const first = client.fetch('k', ({ signal } = {}) => new Promise<string>((_resolve, reject) => {
      calls += 1;
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    client.cancel('k');
    await expect(first).rejects.toThrow('aborted');
    const second = await client.fetch('k', async () => { calls += 1; return 'fresh'; });
    expect(second).toBe('fresh');
    expect(calls).toBe(2);
  });

  it('server-data invalidate during a pending load does not resurrect stale data', async () => {
    let calls = 0;
    let resolveLoad: (value: string) => void = () => undefined;
    const resource = createServerData<string, string>({
      load: () => {
        calls += 1;
        if (calls === 1) return new Promise<string>(resolve => { resolveLoad = resolve; });
        return 'reloaded';
      },
    });
    const pending = resource.load('k');
    await resource.invalidate('k');
    resolveLoad('pre-invalidation');
    await expect(pending).resolves.toBe('pre-invalidation');
    await expect(resource.load('k')).resolves.toBe('reloaded');
    expect(calls).toBe(2);
  });
});

describe('SSR audit regressions', () => {
  it('fragment renders children without a wrapper element', () => {
    const { html } = renderToString(h('fragment', {}, h('span', {}, 'A')));
    expect(html).toBe('<span>A</span>');
  });

  it('attribute/tag injection, ref, htmlFor, null and camelCase style are handled', () => {
    const { html } = renderToString(
      h('label', { htmlFor: 'in1', ref: () => undefined, className: null, style: { backgroundColor: 'red' }, 'x" onclick="alert(1)': 'y' }, 'hi'),
    );
    expect(html).toContain('for="in1"');
    expect(html).toContain('style="background-color:red"');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('ref=');
    expect(html).not.toContain('class="null"');
    const bad = renderToString(h('div><script>alert(1)</script><div', {}, 'hi'));
    expect(bad.html).not.toContain('<script>');
    expect(bad.html).toBe('hi');
    expect(renderToString(h('div', { style: null }, 'x')).html).toBe('<div>x</div>');
  });
});
