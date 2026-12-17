/**
 * @jest-environment node
 */
import { prerenderFilePath, createPrerenderFileMap, prerenderRoutesToFiles } from '../src/modules/prerender';
import { composeRouteMiddleware, composeRouteLayouts } from '../src/modules/file-routes';
import { createStoreRegistry } from '../src/modules/store';

describe('prerender file map (additive, app-owned write)', () => {
  it('maps paths to conventional files', () => {
    expect(prerenderFilePath('/')).toBe('index.html');
    expect(prerenderFilePath('/about')).toBe('about/index.html');
    expect(prerenderFilePath('/blog/post/')).toBe('blog/post/index.html');
    expect(prerenderFilePath('/404.html')).toBe('404.html');
    expect(() => prerenderFilePath('/../etc')).toThrow(TypeError);
  });
  it('builds a map and rejects duplicate outputs', async () => {
    const { files } = await prerenderRoutesToFiles({
      paths: ['/', '/about'],
      render: ({ path }) => `<h1>${path}</h1>`,
    });
    expect([...files.keys()].sort()).toEqual(['about/index.html', 'index.html']);
    expect(files.get('index.html')).toContain('/');
    expect(() => createPrerenderFileMap([
      { path: '/a', html: '1', context: {} as never },
      { path: '/a/', html: '2', context: {} as never },
    ])).toThrow(/Duplicate prerender output/);
  });
});

describe('layout/middleware composition (additive)', () => {
  it('middleware runs onion order and can short-circuit', async () => {
    const order: string[] = [];
    const handler = composeRouteMiddleware<{ deny?: boolean }>([
      async (_ctx, next) => { order.push('a-in'); const r = await next(); order.push('a-out'); return r; },
      async (ctx, next) => (ctx.deny ? new Response('no', { status: 403 }) : next()),
    ], async () => { order.push('handler'); return new Response('ok'); });
    expect(await (await handler({})).text()).toBe('ok');
    expect(order).toEqual(['a-in', 'handler', 'a-out']);
    expect((await handler({ deny: true })).status).toBe(403);
  });
  it('double next() throws', async () => {
    const handler = composeRouteMiddleware<unknown>([
      async (_ctx, next) => { await next(); return next(); },
    ], async () => new Response('ok'));
    await expect(handler({})).rejects.toThrow(/multiple times/);
  });
  it('layouts wrap root-to-leaf', () => {
    const html = composeRouteLayouts<string>([
      (c) => `<root>${c}</root>`,
      (c) => `<section>${c}</section>`,
    ], 'page');
    expect(html).toBe('<root><section>page</section></root>');
  });
});

describe('store SSR isolation contract (proposal A evidence)', () => {
  it('per-request registries do not share state', () => {
    const make = () => {
      const registry = createStoreRegistry();
      return registry.defineStore({ id: 'session', state: () => ({ user: '' }) });
    };
    const a = make(); const b = make();
    a.$patch({ user: 'alice' });
    expect(b.$state.user).toBe('');
  });
  it('app-owned persistence recipe: subscribe write + patch rehydrate', () => {
    const saved: string[] = [];
    const registry = createStoreRegistry();
    const store = registry.defineStore({ id: 'prefs', state: () => ({ theme: 'light' }) });
    store.$subscribe((_m, state) => saved.push(JSON.stringify({ version: 1, state })));
    store.$patch({ theme: 'dark' });
    const restored = createStoreRegistry().defineStore({ id: 'prefs', state: () => ({ theme: 'light' }) });
    restored.$patch(JSON.parse(saved[saved.length - 1]).state);
    expect(restored.$state.theme).toBe('dark');
  });
});
