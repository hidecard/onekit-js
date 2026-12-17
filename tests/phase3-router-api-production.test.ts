import { createErrorBoundary } from '../src/core/error-handler';
import { API, get, post, request } from '../src/modules/api';
import { createRouter, type Router } from '../src/modules/router';

const tick = async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
};

type XhrBehavior =
  | { status: number; body?: string; headers?: string }
  | 'network'
  | 'hang'
  | 'throw';

class MockXHR {
  static instances: MockXHR[] = [];
  static behaviors: XhrBehavior[] = [];

  status = 0;
  statusText = '';
  responseText = '';
  responseURL = 'https://example.test/';
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  method = '';
  url = '';
  sentBody: unknown;
  headers = new Map<string, string>();
  abort = jest.fn(() => { this.onabort?.(); });
  addEventListener = jest.fn();
  setRequestHeader = jest.fn((name: string, value: string) => {
    this.headers.set(name.toLowerCase(), value);
  });
  private responseHeaders = '';

  constructor() {
    MockXHR.instances.push(this);
  }

  open = jest.fn((method: string, url: string) => {
    this.method = method;
    this.url = url;
    this.responseURL = url;
  });

  getAllResponseHeaders = jest.fn(() => this.responseHeaders);

  send = jest.fn((body?: unknown) => {
    this.sentBody = body;
    const behavior = MockXHR.behaviors.shift() ?? 'hang';
    if (behavior === 'throw') throw new Error('sync send boom');
    if (behavior === 'hang') return;
    if (behavior === 'network') {
      this.onerror?.();
      return;
    }
    this.status = behavior.status;
    this.statusText = behavior.status === 200 ? 'OK' : `Status ${behavior.status}`;
    this.responseText = behavior.body ?? '';
    this.responseHeaders = behavior.headers ?? '';
    this.onload?.();
  });
}

describe('phase3 router + api production regressions', () => {
  const originalXHR = globalThis.XMLHttpRequest;
  let consoleError: jest.SpyInstance;
  let routers: Router[] = [];

  const track = <T extends Router>(router: T): T => {
    routers.push(router as Router);
    return router;
  };

  beforeEach(() => {
    MockXHR.instances = [];
    MockXHR.behaviors = [];
    Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true, value: MockXHR });
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    for (const router of routers) router.stop();
    routers = [];
    jest.useRealTimers();
    consoleError.mockRestore();
    Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true, value: originalXHR });
    window.history.pushState({}, '', '/');
  });

  describe('router browser-navigation restore', () => {
    it('guard-cancelled popstate restores the committed URL without a new history entry', async () => {
      let blockA = false;
      const router = track(createRouter([
        { path: '/a', beforeEnter: () => !blockA },
        { path: '/b' },
      ]));
      window.history.pushState({}, '', '/a');
      await router.start();
      await router.navigate('/b');
      expect(window.location.pathname).toBe('/b');

      blockA = true;
      window.history.pushState({}, '', '/a'); // simulate Back landing on /a
      const lengthBefore = window.history.length;
      window.dispatchEvent(new PopStateEvent('popstate'));
      await tick();

      expect(router.getCurrentPath()).toBe('/b');
      expect(window.location.pathname).toBe('/b');
      expect(window.history.length).toBe(lengthBefore);
    });

    it('loader-failed popstate restores the committed URL and reports instead of unhandled rejection', async () => {
      let failA = false;
      const router = track(createRouter([
        { path: '/a', loader: () => { if (failA) throw new Error('loader boom'); return { a: true }; } },
        { path: '/b' },
      ]));
      window.history.pushState({}, '', '/a');
      await router.start();
      await router.navigate('/b');

      failA = true;
      window.history.pushState({}, '', '/a');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await tick();

      expect(router.getCurrentPath()).toBe('/b');
      expect(window.location.pathname).toBe('/b');
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('router:browser-navigation'),
        expect.objectContaining({ message: 'loader boom' }),
      );
    });

    it('guard-throwing popstate restores the committed URL and reports the error', async () => {
      let throwOnA = false;
      const router = track(createRouter([
        { path: '/a', beforeEnter: () => { if (throwOnA) throw new Error('guard boom'); return true; } },
        { path: '/b' },
      ]));
      window.history.pushState({}, '', '/a');
      await router.start();
      await router.navigate('/b');

      throwOnA = true;
      window.history.pushState({}, '', '/a');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await tick();

      expect(router.getCurrentPath()).toBe('/b');
      expect(window.location.pathname).toBe('/b');
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('router:browser-navigation'),
        expect.objectContaining({ message: 'guard boom' }),
      );
    });

    it('loader failure on popstate with an error boundary commits the fallback at the target URL', async () => {
      let failA = false;
      const onError = jest.fn();
      const boundary = createErrorBoundary<unknown>({ fallback: () => ({ fallback: true }), onError });
      const router = track(createRouter([
        { path: '/a', loader: () => { if (failA) throw new Error('loader boom'); return { a: true }; } },
        { path: '/b' },
      ], { errorBoundary: boundary }));
      window.history.pushState({}, '', '/a');
      await router.start();
      await router.navigate('/b');

      failA = true;
      window.history.pushState({}, '', '/a');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await tick();

      expect(router.getCurrentPath()).toBe('/a');
      expect(window.location.pathname).toBe('/a');
      expect(router.getCurrentRoute()?.data).toEqual({ fallback: true });
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'loader boom' }), 'route-loader');
    });

    it('guard-cancelled hashchange restores the committed hash', async () => {
      let blockA = false;
      const router = track(createRouter([
        { path: '/a', beforeEnter: () => !blockA },
        { path: '/b' },
      ], { mode: 'hash' }));
      window.history.pushState({}, '', '#/a');
      await router.start();
      await router.navigate('/b');
      expect(window.location.hash).toBe('#/b');

      blockA = true;
      window.history.pushState({}, '', '#/a');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await tick();

      expect(router.getCurrentPath()).toBe('/b');
      expect(window.location.hash).toBe('#/b');
    });

    it('memory back() loader failure is reported, keeps state, and can be retried', async () => {
      let failA = false;
      const router = track(createRouter([
        { path: '/a', loader: () => { if (failA) throw new Error('memory loader boom'); return { a: true }; } },
        { path: '/b' },
      ], { mode: 'memory', initialPath: '/a' }));
      await router.start();
      await router.navigate('/b');

      failA = true;
      router.back();
      await tick();
      expect(router.getCurrentPath()).toBe('/b');
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('router:memory-navigation'),
        expect.objectContaining({ message: 'memory loader boom' }),
      );

      failA = false;
      router.back();
      await tick();
      expect(router.getCurrentPath()).toBe('/a');
    });
  });

  describe('router guard redirects and history intent', () => {
    it('redirect from start() replaces the initial entry instead of pushing', async () => {
      const router = track(createRouter([
        { path: '/old', beforeEnter: () => '/new' },
        { path: '/new' },
      ]));
      window.history.pushState({}, '', '/old');
      const lengthBefore = window.history.length;
      const result = await router.start();

      expect(result?.route.path).toBe('/new');
      expect(window.location.pathname).toBe('/new');
      expect(window.history.length).toBe(lengthBefore);
    });

    it('redirect from popstate replaces instead of pushing (no Back trap)', async () => {
      let redirect = false;
      const router = track(createRouter([
        { path: '/old', beforeEnter: () => (redirect ? '/new' : true) },
        { path: '/new' },
        { path: '/a' },
      ]));
      window.history.pushState({}, '', '/old');
      await router.start();
      await router.navigate('/a');

      redirect = true;
      window.history.pushState({}, '', '/old'); // simulate Back landing on /old
      const lengthBefore = window.history.length;
      window.dispatchEvent(new PopStateEvent('popstate'));
      await tick();

      expect(router.getCurrentPath()).toBe('/new');
      expect(window.location.pathname).toBe('/new');
      expect(window.history.length).toBe(lengthBefore);
    });

    it('redirect from navigate() still pushes a new entry', async () => {
      const router = track(createRouter([
        { path: '/a' },
        { path: '/old', beforeEnter: () => '/new' },
        { path: '/new' },
      ]));
      window.history.pushState({}, '', '/a');
      await router.start();
      const lengthBefore = window.history.length;
      await router.navigate('/old');

      expect(router.getCurrentPath()).toBe('/new');
      expect(window.location.pathname).toBe('/new');
      expect(window.history.length).toBe(lengthBefore + 1);
    });
  });

  describe('router prefetch cancellation', () => {
    it('prefetch guards and loaders receive a signal that aborts with the caller signal', async () => {
      let guardSignal: AbortSignal | undefined;
      let loaderSignal: AbortSignal | undefined;
      const router = track(createRouter([
        {
          path: '/slow',
          beforeEnter: ({ signal }) => { guardSignal = signal; return true; },
          loader: ({ signal }) => new Promise((_resolve, reject) => {
            loaderSignal = signal;
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
        },
      ], { mode: 'memory' }));

      const controller = new AbortController();
      const pending = router.prefetch('/slow', { signal: controller.signal });
      const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await tick();
      controller.abort();
      await assertion;

      expect(guardSignal?.aborted).toBe(true);
      expect(loaderSignal?.aborted).toBe(true);
      expect(router.getCurrentLocation()).toBeNull();
    });

    it('prefetch rejects promptly on abort even when the loader ignores its signal', async () => {
      const router = track(createRouter([
        { path: '/slow', loader: () => new Promise(() => {}) },
      ], { mode: 'memory' }));
      const controller = new AbortController();
      const pending = router.prefetch('/slow', { signal: controller.signal });
      const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await tick();
      controller.abort();
      await assertion;
    });

    it('pre-aborted prefetch signal rejects before guards or loaders run', async () => {
      const guard = jest.fn(() => true);
      const loader = jest.fn(() => ({ ok: true }));
      const router = track(createRouter([
        { path: '/x', beforeEnter: guard, loader },
      ], { mode: 'memory' }));
      const controller = new AbortController();
      controller.abort();

      await expect(router.prefetch('/x', { signal: controller.signal }))
        .rejects.toMatchObject({ name: 'AbortError' });
      expect(guard).not.toHaveBeenCalled();
      expect(loader).not.toHaveBeenCalled();
    });

    it('prefetch without a caller signal still gets a live signal, and stop() aborts it', async () => {
      let loaderSignal: AbortSignal | undefined;
      const router = track(createRouter([
        { path: '/ready', loader: ({ signal }) => { loaderSignal = signal; return { ready: true }; } },
        { path: '/slow', loader: () => new Promise(() => {}) },
      ], { mode: 'memory' }));

      await expect(router.prefetch('/ready')).resolves.toMatchObject({ data: { ready: true } });
      expect(loaderSignal).toBeInstanceOf(AbortSignal);
      expect(loaderSignal?.aborted).toBe(false);

      const pending = router.prefetch('/slow');
      const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await tick();
      router.stop();
      await assertion;
    });
  });

  describe('api cancellation and sync-throw safety', () => {
    it('sync throw on a retry attempt rejects instead of hanging or escaping', async () => {
      MockXHR.behaviors = [{ status: 503, body: '{}' }, 'throw'];
      await expect(get('https://example.test/flaky', { retries: 1, retryDelay: 0 }))
        .rejects.toThrow('sync send boom');
      expect(MockXHR.instances).toHaveLength(2);
    });

    it('sync throw on the first attempt is retried like a network failure', async () => {
      MockXHR.behaviors = ['throw', { status: 200, body: '{"ok":true}' }];
      await expect(get('https://example.test/flaky', { retries: 1, retryDelay: 0 }))
        .resolves.toMatchObject({ status: 200, data: { ok: true } });
      expect(MockXHR.instances).toHaveLength(2);
    });

    it('abort during a request aborts the XHR, rejects AbortError, and never retries', async () => {
      jest.useFakeTimers();
      MockXHR.behaviors = ['hang'];
      const controller = new AbortController();
      const pending = get('https://example.test/slow', { signal: controller.signal, retries: 3, retryDelay: 10 });
      const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      controller.abort();
      await assertion;
      expect(MockXHR.instances).toHaveLength(1);
      expect(MockXHR.instances[0].abort).toHaveBeenCalled();
      jest.advanceTimersByTime(10_000);
      expect(MockXHR.instances).toHaveLength(1);
    });

    it('pre-aborted signal rejects without opening a request', async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(get('https://example.test/x', { signal: controller.signal }))
        .rejects.toMatchObject({ name: 'AbortError' });
      expect(MockXHR.instances).toHaveLength(0);
    });

    it('abort during retry backoff cancels the pending retry', async () => {
      jest.useFakeTimers();
      MockXHR.behaviors = [{ status: 503, body: '{}' }, { status: 200, body: '{}' }];
      const controller = new AbortController();
      const pending = get('https://example.test/flaky', {
        signal: controller.signal, retries: 2, retryDelay: 1000,
      });
      const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(MockXHR.instances).toHaveLength(1); // first attempt already failed, backing off
      controller.abort();
      await assertion;
      jest.advanceTimersByTime(10_000);
      expect(MockXHR.instances).toHaveLength(1);
    });
  });

  describe('api bodies and headers', () => {
    it.each([
      ['FormData', () => { const f = new FormData(); f.append('a', '1'); return f; }],
      ['Blob', () => new Blob(['hello'], { type: 'text/plain' })],
      ['URLSearchParams', () => new URLSearchParams({ a: '1' })],
      ['ArrayBuffer', () => new ArrayBuffer(4)],
      ['Uint8Array', () => new Uint8Array([1, 2, 3])],
    ])('%s body passes through untouched with no forced JSON Content-Type', async (_name, makeBody) => {
      MockXHR.behaviors = [{ status: 200, body: '{}' }];
      const body = makeBody();
      await post('https://example.test/upload', body, { headers: { Authorization: 'Bearer x' } });
      const xhr = MockXHR.instances[0];
      expect(xhr.sentBody).toBe(body);
      expect(xhr.headers.has('content-type')).toBe(false);
      expect(xhr.headers.get('authorization')).toBe('Bearer x');
      expect(xhr.headers.get('x-requested-with')).toBe('XMLHttpRequest');
    });

    it('plain-object body is JSON-stringified and custom headers merge over defaults', async () => {
      MockXHR.behaviors = [{ status: 200, body: '{}' }];
      await post('https://example.test/items', { a: 1 }, { headers: { Authorization: 'Bearer x' } });
      const xhr = MockXHR.instances[0];
      expect(xhr.sentBody).toBe('{"a":1}');
      expect(xhr.headers.get('content-type')).toBe('application/json');
      expect(xhr.headers.get('x-requested-with')).toBe('XMLHttpRequest');
      expect(xhr.headers.get('authorization')).toBe('Bearer x');
    });

    it('explicit user Content-Type wins over the default, case-insensitively, exactly once', async () => {
      MockXHR.behaviors = [{ status: 200, body: '{}' }];
      await post('https://example.test/items', { a: 1 }, { headers: { 'content-type': 'application/vnd.api+json' } });
      const xhr = MockXHR.instances[0];
      expect(xhr.headers.get('content-type')).toBe('application/vnd.api+json');
      expect(xhr.setRequestHeader.mock.calls.filter(([name]) => name.toLowerCase() === 'content-type')).toHaveLength(1);
    });

    it('string body passes through without a forced JSON Content-Type', async () => {
      MockXHR.behaviors = [{ status: 200, body: '{}' }];
      await post('https://example.test/raw', 'plain text');
      const xhr = MockXHR.instances[0];
      expect(xhr.sentBody).toBe('plain text');
      expect(xhr.headers.has('content-type')).toBe(false);
    });
  });

  describe('api retry policy', () => {
    it('does not retry POST 400 or GET 404', async () => {
      MockXHR.behaviors = [{ status: 400, body: '{"error":"bad"}' }];
      await expect(post('https://example.test/items', { a: 1 }, { retries: 3, retryDelay: 0 }))
        .rejects.toThrow('HTTP 400');
      expect(MockXHR.instances).toHaveLength(1);

      MockXHR.instances = [];
      MockXHR.behaviors = [{ status: 404, body: '{}' }];
      await expect(get('https://example.test/missing', { retries: 3, retryDelay: 0 }))
        .rejects.toThrow('HTTP 404');
      expect(MockXHR.instances).toHaveLength(1);
    });

    it('does not retry non-idempotent methods by default, but retryNonIdempotent opts in', async () => {
      MockXHR.behaviors = [{ status: 503, body: '{}' }];
      await expect(post('https://example.test/items', { a: 1 }, { retries: 3, retryDelay: 0 }))
        .rejects.toThrow('HTTP 503');
      expect(MockXHR.instances).toHaveLength(1);

      MockXHR.instances = [];
      MockXHR.behaviors = [{ status: 503, body: '{}' }, { status: 200, body: '{"ok":true}' }];
      await expect(post('https://example.test/items', { a: 1 }, {
        retries: 3, retryDelay: 0, retryNonIdempotent: true,
      })).resolves.toMatchObject({ status: 200, data: { ok: true } });
      expect(MockXHR.instances).toHaveLength(2);
    });

    it('retries idempotent methods on network errors and 5xx', async () => {
      MockXHR.behaviors = ['network', { status: 503, body: '{}' }, { status: 200, body: '{"ok":true}' }];
      await expect(get('https://example.test/flaky', { retries: 2, retryDelay: 0 }))
        .resolves.toMatchObject({ status: 200, data: { ok: true } });
      expect(MockXHR.instances).toHaveLength(3);
    });

    it('respects Retry-After on 429 before retrying', async () => {
      jest.useFakeTimers();
      MockXHR.behaviors = [
        { status: 429, body: '{}', headers: 'Retry-After: 2\r\n' },
        { status: 200, body: '{"ok":true}' },
      ];
      const pending = get('https://example.test/limited', { retries: 1, retryDelay: 10 });
      expect(MockXHR.instances).toHaveLength(1);
      jest.advanceTimersByTime(1999);
      expect(MockXHR.instances).toHaveLength(1);
      jest.advanceTimersByTime(1);
      await expect(pending).resolves.toMatchObject({ status: 200, data: { ok: true } });
      expect(MockXHR.instances).toHaveLength(2);
    });
  });

  describe('api undefined options', () => {
    it('explicit timeout: undefined keeps the 30s default', async () => {
      jest.useFakeTimers();
      MockXHR.behaviors = ['hang'];
      const pending = request('https://example.test/slow', { timeout: undefined });
      const assertion = expect(pending).rejects.toThrow('Request timeout');
      jest.advanceTimersByTime(29_999);
      expect(MockXHR.instances[0].abort).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      await assertion;
      expect(MockXHR.instances[0].abort).toHaveBeenCalled();
    });

    it('explicit retries/retryDelay: undefined keep their defaults', async () => {
      MockXHR.behaviors = [{ status: 503, body: '{}' }];
      await expect(get('https://example.test/flaky', { retries: undefined, retryDelay: undefined }))
        .rejects.toThrow('HTTP 503');
      expect(MockXHR.instances).toHaveLength(1); // default retries: 0

      jest.useFakeTimers();
      MockXHR.instances = [];
      MockXHR.behaviors = [{ status: 503, body: '{}' }, { status: 200, body: '{"ok":true}' }];
      const pending = get('https://example.test/flaky', { retries: 1, retryDelay: undefined });
      jest.advanceTimersByTime(999);
      expect(MockXHR.instances).toHaveLength(1);
      jest.advanceTimersByTime(1); // default retryDelay: 1000
      await expect(pending).resolves.toMatchObject({ status: 200 });
      expect(MockXHR.instances).toHaveLength(2);
    });

    it('API instance defaults survive per-call undefined and headers merge', async () => {
      jest.useFakeTimers();
      const client = new API('https://example.test', {
        timeout: 10,
        headers: { Authorization: 'Bearer instance' },
      });
      MockXHR.behaviors = ['hang'];
      const pending = client.get('/slow', { timeout: undefined, headers: { 'X-Foo': 'bar' } });
      const assertion = expect(pending).rejects.toThrow('Request timeout');
      const xhr = MockXHR.instances[0];
      expect(xhr.headers.get('authorization')).toBe('Bearer instance');
      expect(xhr.headers.get('x-foo')).toBe('bar');
      expect(xhr.headers.get('content-type')).toBe('application/json');
      jest.advanceTimersByTime(10);
      await assertion;
    });
  });

  describe('router + api integration', () => {
    it('superseding a navigation aborts the loader api.request XHR', async () => {
      MockXHR.behaviors = ['hang'];
      let loaderStarted!: () => void;
      const started = new Promise<void>(resolve => { loaderStarted = resolve; });
      const router = track(createRouter([
        {
          path: '/slow',
          loader: ({ signal }) => {
            loaderStarted();
            return request('https://example.test/slow', { signal });
          },
        },
        { path: '/fast' },
      ], { mode: 'memory' }));

      const slowNavigation = router.navigate('/slow');
      await started;
      await tick();
      expect(MockXHR.instances).toHaveLength(1);

      const fast = await router.navigate('/fast');
      expect(fast?.route.path).toBe('/fast');
      await expect(slowNavigation).resolves.toBeNull();
      expect(MockXHR.instances[0].abort).toHaveBeenCalled();
      expect(router.getCurrentPath()).toBe('/fast');
    });

    it('route loader api.request retries a 503 and commits the later success', async () => {
      MockXHR.behaviors = [
        { status: 503, body: '{"error":"unavailable"}' },
        { status: 200, body: '{"title":"Recovered"}' },
      ];
      const router = track(createRouter([
        {
          path: '/report',
          loader: async ({ signal }) => {
            const response = await request('https://example.test/report', {
              signal, retries: 1, retryDelay: 0,
            });
            return response.data;
          },
        },
      ], { mode: 'memory' }));

      const result = await router.navigate('/report');
      expect(result?.data).toEqual({ title: 'Recovered' });
      expect(MockXHR.instances).toHaveLength(2);
      expect(router.getCurrentPath()).toBe('/report');
    });

    it('prefetch abort cancels the loader api.request XHR', async () => {
      MockXHR.behaviors = ['hang'];
      const router = track(createRouter([
        {
          path: '/warm',
          loader: ({ signal }) => request('https://example.test/warm', { signal }),
        },
      ], { mode: 'memory' }));

      const controller = new AbortController();
      const pending = router.prefetch('/warm', { signal: controller.signal });
      const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await tick();
      expect(MockXHR.instances).toHaveLength(1);
      controller.abort();
      await assertion;
      expect(MockXHR.instances[0].abort).toHaveBeenCalled();
      expect(router.getCurrentLocation()).toBeNull();
    });
  });
});
