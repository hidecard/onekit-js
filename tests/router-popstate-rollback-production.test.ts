import { createRouter, type Router } from '../src/modules/router';

const waitFor = async (condition: () => boolean, label: string): Promise<void> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}; pathname=${window.location.pathname}`);
};

describe('router guard-cancelled browser traversal rollback', () => {
  let routers: Router[] = [];

  beforeEach(() => {
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    for (const router of routers) router.stop();
    routers = [];
    window.history.pushState({}, '', '/');
  });

  it('cancelled Back rolls history back to the current route, preserving the stack for a retry', async () => {
    const blocked = new Set<string>();
    const guardCalls: string[] = [];
    const router = createRouter([
      { path: '/a' },
      { path: '/b' },
      { path: '/c' },
    ], {
      beforeEach: ({ to }) => {
        guardCalls.push(to.path);
        return !blocked.has(to.path);
      },
    });
    routers.push(router as Router);

    window.history.pushState({}, '', '/a');
    await router.start();
    await router.navigate('/b');
    await router.navigate('/c');
    expect(window.location.pathname).toBe('/c');
    const lengthAtC = window.history.length;
    const guardCallsAtC = guardCalls.length;

    // Real Back traversal to /b; the guard cancels it.
    blocked.add('/b');
    window.history.back();
    await waitFor(
      () => window.location.pathname === '/c' && router.getCurrentPath() === '/c'
        && guardCalls.length > guardCallsAtC,
      'cancelled Back to restore /c',
    );
    // Give any rollback popstate a chance to (incorrectly) re-run guards.
    await new Promise(resolve => setTimeout(resolve, 25));

    expect(router.getCurrentPath()).toBe('/c');
    expect(window.location.pathname).toBe('/c');
    expect(window.history.length).toBe(lengthAtC);
    // Exactly one guard run (for /b): the rollback traversal must not loop
    // back through the guards for /c.
    expect(guardCalls.slice(guardCallsAtC)).toEqual(['/b']);

    // The stack must be intact: once unblocked, Back reaches the original
    // /b entry (a replaceState restore would have overwritten it with /c,
    // so this Back would skip to /a).
    blocked.delete('/b');
    window.history.back();
    await waitFor(
      () => router.getCurrentPath() === '/b' && window.location.pathname === '/b',
      'retry Back to commit /b',
    );
    expect(window.history.length).toBe(lengthAtC);

    // Same contract in the Forward direction: cancelled Forward to /c
    // rolls back to /b, and a retry after unblocking still reaches /c.
    blocked.add('/c');
    const guardCallsAtB = guardCalls.length;
    window.history.forward();
    await waitFor(
      () => window.location.pathname === '/b' && router.getCurrentPath() === '/b'
        && guardCalls.length > guardCallsAtB,
      'cancelled Forward to restore /b',
    );
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(window.history.length).toBe(lengthAtC);
    expect(guardCalls.slice(guardCallsAtB)).toEqual(['/c']);

    blocked.delete('/c');
    window.history.forward();
    await waitFor(
      () => router.getCurrentPath() === '/c' && window.location.pathname === '/c',
      'retry Forward to commit /c',
    );
    expect(window.history.length).toBe(lengthAtC);
  });

  it('cancelled multi-step traversal rolls back the full delta', async () => {
    const blocked = new Set<string>();
    const router = createRouter([
      { path: '/a' },
      { path: '/b' },
      { path: '/c' },
      { path: '/d' },
    ], { beforeEach: ({ to }) => !blocked.has(to.path) });
    routers.push(router as Router);

    window.history.pushState({}, '', '/a');
    await router.start();
    await router.navigate('/b');
    await router.navigate('/c');
    await router.navigate('/d');
    const lengthAtD = window.history.length;

    blocked.add('/b');
    window.history.go(-2);
    await waitFor(
      () => window.location.pathname === '/d' && router.getCurrentPath() === '/d',
      'cancelled go(-2) to roll back to /d',
    );
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(window.history.length).toBe(lengthAtD);

    blocked.delete('/b');
    window.history.go(-2);
    await waitFor(
      () => router.getCurrentPath() === '/b' && window.location.pathname === '/b',
      'retry go(-2) to commit /b',
    );
    expect(window.history.length).toBe(lengthAtD);
  });

  it('cancelled Back in hash mode rolls back without overwriting the hash entry', async () => {
    const blocked = new Set<string>();
    const guardCalls: string[] = [];
    const router = createRouter([
      { path: '/a' },
      { path: '/b' },
      { path: '/c' },
    ], {
      mode: 'hash',
      beforeEach: ({ to }) => {
        guardCalls.push(to.path);
        return !blocked.has(to.path);
      },
    });
    routers.push(router as Router);

    window.history.pushState({}, '', '#/a');
    await router.start();
    await router.navigate('/b');
    await router.navigate('/c');
    expect(window.location.hash).toBe('#/c');
    const lengthAtC = window.history.length;
    const guardCallsAtC = guardCalls.length;

    blocked.add('/b');
    window.history.back();
    await waitFor(
      () => window.location.hash === '#/c' && router.getCurrentPath() === '/c'
        && guardCalls.length > guardCallsAtC,
      'cancelled hash Back to restore #/c',
    );
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(window.history.length).toBe(lengthAtC);
    expect(guardCalls.slice(guardCallsAtC)).toEqual(['/b']);

    blocked.delete('/b');
    window.history.back();
    await waitFor(
      () => router.getCurrentPath() === '/b' && window.location.hash === '#/b',
      'retry hash Back to commit /b',
    );
    expect(window.history.length).toBe(lengthAtC);
  });
});
