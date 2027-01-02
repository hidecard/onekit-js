import { createRouter, type Router } from '../src/modules/router';

// Deadline-based polling: jsdom history traversals are queued tasks and can
// take far longer than a fixed attempt count on slow CI runners (Windows).
// The per-test timeouts below are set above this deadline so a genuine
// failure surfaces with the label/pathname instead of a bare Jest timeout.
const waitFor = async (condition: () => boolean, label: string): Promise<void> => {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() >= deadline) {
      throw new Error(`timed out waiting for ${label}; pathname=${window.location.pathname}`);
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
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
  }, 15000);

  it('cancelled multi-step traversal rolls back the full delta', async () => {
    const blocked = new Set<string>();
    const guardCalls: string[] = [];
    const router = createRouter([
      { path: '/a' },
      { path: '/b' },
      { path: '/c' },
      { path: '/d' },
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
    await router.navigate('/d');
    const lengthAtD = window.history.length;
    const guardCallsAtD = guardCalls.length;

    blocked.add('/b');
    window.history.go(-2);
    // The guard-call requirement is load-bearing, not decoration: pathname
    // and current path are already /d before the queued traversal runs, so
    // without it this wait returns immediately and the retry go(-2) below
    // queues behind the still-pending cancelled traversal — on a slow
    // runner it then applies from /b and lands on / instead of /b.
    await waitFor(
      () => window.location.pathname === '/d' && router.getCurrentPath() === '/d'
        && guardCalls.length > guardCallsAtD,
      'cancelled go(-2) to roll back to /d',
    );
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(window.history.length).toBe(lengthAtD);
    // Exactly one guard run (for /b): the rollback traversal must not loop
    // back through the guards for /d.
    expect(guardCalls.slice(guardCallsAtD)).toEqual(['/b']);

    blocked.delete('/b');
    window.history.go(-2);
    await waitFor(
      () => router.getCurrentPath() === '/b' && window.location.pathname === '/b',
      'retry go(-2) to commit /b',
    );
    expect(window.history.length).toBe(lengthAtD);
  }, 15000);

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
  }, 15000);
});
