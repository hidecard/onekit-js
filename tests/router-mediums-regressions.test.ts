import {
  createApp,
  createErrorBoundary,
  createLoadingBoundary,
  createRouter,
} from '../src/index';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('router mediums regressions (PRODUCTION_AUDIT item 3)', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
    window.history.pushState({}, '', '/');
    document.body.innerHTML = '';
  });

  it('hash mode reacts to hashchange (manual hash edit / anchor) once, and stop() detaches it', async () => {
    const loader = jest.fn(({ to }: any) => ({ path: to.path }));
    const router = createRouter([
      { path: '/one', loader },
      { path: '/two', loader },
      { path: '/three', loader },
    ], { mode: 'hash', initialPath: '/one' });
    const seen: string[] = [];
    router.subscribe(to => seen.push(to.path));
    window.history.pushState({}, '', '#/one');
    await router.start();
    expect(router.getCurrentPath()).toBe('/one');

    // Setting location.hash / clicking an anchor fires hashchange, not popstate.
    window.history.pushState({}, '', '#/two');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await tick();
    expect(router.getCurrentPath()).toBe('/two');

    // Browser back/forward across hash entries fires BOTH popstate and
    // hashchange for the same target; it must navigate only once.
    window.history.pushState({}, '', '#/three');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await tick();
    expect(router.getCurrentPath()).toBe('/three');
    expect(seen).toEqual(['/one', '/two', '/three']);

    router.stop();
    window.history.pushState({}, '', '#/one');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await tick();
    expect(router.getCurrentPath()).toBe('/three');
  });

  it('memory mode keeps a back/forward stack, truncates forward entries on navigate', async () => {
    const router = createRouter([
      { path: '/a' }, { path: '/b' }, { path: '/c' }, { path: '/d' },
    ], { mode: 'memory', initialPath: '/a' });
    const seen: string[] = [];
    router.subscribe(to => seen.push(to.path));
    await router.start();
    await router.navigate('/b');
    await router.navigate('/c');

    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/b');
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/a');
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/a');
    router.forward(); await tick();
    expect(router.getCurrentPath()).toBe('/b');

    await router.navigate('/d');
    router.forward(); await tick();
    expect(router.getCurrentPath()).toBe('/d');
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/b');
    expect(seen).toEqual(['/a', '/b', '/c', '/b', '/a', '/b', '/d', '/b']);
  });

  it('memory back() cancelled by a guard does not consume the stack entry', async () => {
    let blockA = false;
    const router = createRouter([
      { path: '/a', beforeEnter: () => !blockA },
      { path: '/b' },
    ], { mode: 'memory', initialPath: '/a' });
    await router.start();
    await router.navigate('/b');

    blockA = true;
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/b');

    blockA = false;
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/a');
    router.forward(); await tick();
    expect(router.getCurrentPath()).toBe('/b');
  });

  it('memory stack records redirects and unmatched commits as single entries', async () => {
    const router = createRouter([
      { path: '/a' },
      { path: '/old', beforeEnter: () => '/new' },
      { path: '/new' },
    ], { mode: 'memory', initialPath: '/a' });
    await router.start();
    await router.navigate('/old');
    expect(router.getCurrentPath()).toBe('/new');
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/a');
    router.forward(); await tick();
    expect(router.getCurrentPath()).toBe('/new');

    await router.navigate('/missing');
    expect(router.getCurrentPath()).toBe('/missing');
    expect(router.getCurrentRoute()).toBeNull();
    router.back(); await tick();
    expect(router.getCurrentPath()).toBe('/new');
  });

  it('prefetch does not drive the loading/error boundaries of the committed route', async () => {
    const loading = createLoadingBoundary<unknown>();
    const onError = jest.fn();
    const errors = createErrorBoundary<unknown>({
      fallback: () => ({ fallback: true }),
      onError,
    });
    let release!: (value: unknown) => void;
    const router = createRouter([
      { path: '/', loader: () => ({ home: true }) },
      { path: '/slow', loader: () => new Promise(resolve => { release = resolve; }) },
      { path: '/broken', loader: async () => { throw new Error('prefetch boom'); } },
    ], { mode: 'memory', initialPath: '/', loadingBoundary: loading, errorBoundary: errors });
    await router.start();
    expect(loading.render('loading', 'ready')).toEqual({ home: true });

    const pending = router.prefetch('/slow');
    await tick();
    expect(loading.state.pending).toBe(false);
    expect(loading.render('loading', 'ready')).toEqual({ home: true });
    release({ slow: true });
    await expect(pending).resolves.toMatchObject({ data: { slow: true } });
    expect(loading.render('loading', 'ready')).toEqual({ home: true });
    expect(router.getCurrentPath()).toBe('/');

    await expect(router.prefetch('/broken')).rejects.toThrow('prefetch boom');
    expect(errors.state.error).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(router.getCurrentPath()).toBe('/');
  });

  it('prefetch honours a guard redirect returned as a RouteLocation', async () => {
    const loader = jest.fn(() => ({ secret: true }));
    const router = createRouter([
      {
        path: '/private',
        beforeEnter: () => ({ path: '/login', fullPath: '/login', params: {}, query: {}, hash: '' }),
        loader,
      },
      { path: '/login' },
    ], { mode: 'memory', initialPath: '/login' });
    await router.start();

    await expect(router.prefetch('/private')).resolves.toBeNull();
    expect(loader).not.toHaveBeenCalled();
  });

  it('loading boundary stays pending across nested parent/child loaders (no flicker)', async () => {
    const loading = createLoadingBoundary<unknown>();
    let releaseParent!: (value: unknown) => void;
    let releaseChild!: (value: unknown) => void;
    const router = createRouter([{
      path: '/app',
      loader: () => new Promise(resolve => { releaseParent = resolve; }),
      children: [{
        path: '/page',
        loader: () => new Promise(resolve => { releaseChild = resolve; }),
      }],
    }], { mode: 'memory', loadingBoundary: loading });

    const navigation = router.navigate('/app/page');
    await tick();
    expect(loading.state.pending).toBe(true);

    releaseParent({ parent: true });
    // Poll every microtask while the child loader is still blocked: pending
    // must never drop and the boundary must never expose the parent result
    // as "ready" before the leaf loader settles.
    const observed: unknown[] = [];
    for (let i = 0; i < 30; i += 1) {
      await Promise.resolve();
      observed.push(loading.state.pending ? 'pending' : loading.render('loading', 'ready'));
    }
    expect(observed).toEqual(Array(30).fill('pending'));

    releaseChild({ child: true });
    const result = await navigation;
    expect(result?.data).toEqual({ child: true });
    expect(loading.state.pending).toBe(false);
    expect(loading.render('loading', 'ready')).toEqual({ child: true });
  });

  it('createApp double-mount destroys the previous instance instead of leaking it', () => {
    const beforeUnmount = jest.fn();
    const app = createApp({
      name: 'DoubleMountApp',
      setup: (props) => ({ message: String(props.message ?? 'hi') }),
      template: '<article><h1>{{message}}</h1></article>',
      beforeUnmount,
    });
    const target = document.createElement('main');
    document.body.appendChild(target);

    const first = app.mount(target, { message: 'first' });
    expect(target.querySelectorAll('article')).toHaveLength(1);

    const second = app.mount(target, { message: 'second' });
    expect(second).not.toBe(first);
    expect(first?.mounted).toBe(false);
    expect(beforeUnmount).toHaveBeenCalledTimes(1);
    expect(target.querySelectorAll('article')).toHaveLength(1);
    expect(target.querySelector('h1')?.textContent).toBe('second');

    app.unmount();
    expect(beforeUnmount).toHaveBeenCalledTimes(2);
    expect(target.querySelectorAll('article')).toHaveLength(0);

    const third = app.mount(target, { message: 'third' });
    expect(third?.mounted).toBe(true);
    expect(target.querySelector('h1')?.textContent).toBe('third');
    app.unmount();
    expect(beforeUnmount).toHaveBeenCalledTimes(3);
  });

  it('createApp failed remount keeps the live instance and does not leak the new one', () => {
    const beforeUnmount = jest.fn();
    const app = createApp({
      name: 'FailedRemountApp',
      template: '<article>live</article>',
      beforeUnmount,
    });
    const target = document.createElement('main');
    document.body.appendChild(target);
    const first = app.mount(target);
    expect(first?.mounted).toBe(true);

    expect(app.mount('#onekit-missing-target')).toBeNull();
    expect(first?.mounted).toBe(true);
    expect(target.querySelectorAll('article')).toHaveLength(1);
    // The instance created for the failed mount was destroyed, not stored.
    expect(beforeUnmount).toHaveBeenCalledTimes(1);

    app.unmount();
    expect(first?.mounted).toBe(false);
    expect(target.querySelectorAll('article')).toHaveLength(0);
    expect(beforeUnmount).toHaveBeenCalledTimes(2);
  });

  it('post-commit handler failure still notifies, scrolls, runs afterEach and resolves', async () => {
    const scroll = jest.fn();
    const afterEach = jest.fn();
    const router = createRouter([
      { path: '/boom', handler: () => { throw new Error('handler boom'); } },
    ], { mode: 'memory', scrollBehavior: scroll, afterEach });
    const seen: string[] = [];
    const matchedSeen: string[] = [];
    router.subscribe(to => seen.push(to.path));
    router.subscribeMatched(matched => matchedSeen.push(matched?.route.path ?? 'null'));

    const result = await router.navigate('/boom');
    expect(result?.route.path).toBe('/boom');
    expect(router.getCurrentPath()).toBe('/boom');
    expect(seen).toEqual(['/boom']);
    expect(matchedSeen).toEqual(['/boom']);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(afterEach).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();
  });

  it('post-commit scroll/afterEach/head failures do not reject or skip notification', async () => {
    const afterEach = jest.fn(() => { throw new Error('afterEach boom'); });
    const head = { set: jest.fn(() => { throw new Error('head boom'); }) };
    const router = createRouter([
      { path: '/page', head: { title: 'Page' } },
    ], {
      mode: 'memory',
      scrollBehavior: () => { throw new Error('scroll boom'); },
      afterEach,
      head: head as any,
    });
    const seen: string[] = [];
    router.subscribe(to => seen.push(to.path));

    const result = await router.navigate('/page');
    expect(result?.route.path).toBe('/page');
    expect(router.getCurrentPath()).toBe('/page');
    expect(seen).toEqual(['/page']);
    expect(afterEach).toHaveBeenCalledTimes(1);
  });

  it('a throwing listener does not block other listeners or afterEach', async () => {
    const afterEach = jest.fn();
    const router = createRouter([{ path: '/x' }], { mode: 'memory', afterEach });
    const seen: string[] = [];
    router.subscribe(() => { throw new Error('listener boom'); });
    router.subscribe(to => seen.push(to.path));
    router.subscribeMatched(() => { throw new Error('matched listener boom'); });

    const result = await router.navigate('/x');
    expect(result?.route.path).toBe('/x');
    expect(seen).toEqual(['/x']);
    expect(afterEach).toHaveBeenCalledTimes(1);
  });
});
