import { test, expect } from '@playwright/test';

// Phase 3 real-browser contracts: history-mode router traversal and
// guard-cancel URL restore, dynamic focus trapping, and custom-element
// move/reconnect with attribute coercion. These need a real history stack,
// real Tab focus navigation, and real custom-element lifecycle callbacks,
// none of which jsdom reproduces faithfully.
test.describe('OneKit Phase 3 real-browser contracts', () => {
  test('router follows real history back/forward across committed routes', async ({ page }) => {
    await page.goto('/tests/browser/phase3-fixture.html');

    const started = await page.evaluate(() => window.OneKitPhase3.startRouter());
    expect(started.currentPath).toBe('/phase3/a');
    expect(started.urlPath).toBe('/phase3/a');
    expect(started.view).toBe('a');

    await page.evaluate(() => window.OneKitPhase3.navigate('/phase3/b'));
    const atC = await page.evaluate(() => window.OneKitPhase3.navigate('/phase3/c'));
    expect(atC.currentPath).toBe('/phase3/c');
    expect(atC.urlPath).toBe('/phase3/c');
    expect(atC.view).toBe('c');
    expect(atC.historyLength).toBe(started.historyLength + 2);

    await page.goBack();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/b', urlPath: '/phase3/b', view: 'b' });

    await page.goBack();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/a', urlPath: '/phase3/a', view: 'a' });

    await page.goForward();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/b', urlPath: '/phase3/b', view: 'b' });

    await page.goForward();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/c', urlPath: '/phase3/c', view: 'c' });
    const backAtC = await page.evaluate(() => window.OneKitPhase3.routerSnapshot());
    expect(backAtC.commits).toEqual([
      '/phase3/a', '/phase3/b', '/phase3/c',
      '/phase3/b', '/phase3/a', '/phase3/b', '/phase3/c',
    ]);
    // Traversal never pushes: the stack is exactly the three committed entries.
    expect(backAtC.historyLength).toBe(started.historyLength + 2);
  });

  test('guard-cancelled Back rolls history back without trapping Forward', async ({ page }) => {
    await page.goto('/tests/browser/phase3-fixture.html');

    await page.evaluate(() => window.OneKitPhase3.startRouter());
    await page.evaluate(() => window.OneKitPhase3.navigate('/phase3/b'));
    await page.evaluate(() => window.OneKitPhase3.navigate('/phase3/c'));
    await page.goBack();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/b', urlPath: '/phase3/b', view: 'b' });

    const before = await page.evaluate(() => window.OneKitPhase3.routerSnapshot());
    await page.evaluate(() => window.OneKitPhase3.setBlockA(true));

    // Real Back lands on /phase3/a; its guard cancels, so the router must
    // roll history forward to the committed /phase3/b entry: same history
    // length, same view, router state untouched, and the /phase3/a entry
    // itself is not overwritten.
    await page.goBack();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/b', urlPath: '/phase3/b', view: 'b' });
    const restored = await page.evaluate(() => window.OneKitPhase3.routerSnapshot());
    expect(restored.historyLength).toBe(before.historyLength);
    expect(restored.commits).toEqual(before.commits);

    // The stack is intact: once unblocked, Back reaches the original
    // /phase3/a entry, and Forward walks b then c again.
    await page.evaluate(() => window.OneKitPhase3.setBlockA(false));
    await page.goBack();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/a', urlPath: '/phase3/a', view: 'a' });
    await page.goForward();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/b', urlPath: '/phase3/b', view: 'b' });
    await page.goForward();
    await expect.poll(async () => page.evaluate(() => window.OneKitPhase3.routerSnapshot()))
      .toMatchObject({ currentPath: '/phase3/c', urlPath: '/phase3/c', view: 'c' });
  });

  test('focus trap cycles dynamically, pulls focus back, and restores on release', async ({ page }) => {
    await page.goto('/tests/browser/phase3-fixture.html');

    await page.locator('#open-dialog').click();
    await expect(page.locator('#open-dialog')).toBeFocused();

    await page.evaluate(() => window.OneKitPhase3.openTrap());
    await expect(page.locator('#trap-first')).toBeFocused();

    // Disabled and hidden controls are skipped by real Tab navigation.
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-mid')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-last')).toBeFocused();
    // Wrap at both ends.
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-first')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#trap-last')).toBeFocused();

    // A control added after the trap was created joins the cycle.
    await page.evaluate(() => window.OneKitPhase3.addTrapButton());
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-extra')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-first')).toBeFocused();

    // Focus forced outside the dialog is pulled back in on Tab/Shift+Tab.
    await page.locator('#open-dialog').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-first')).toBeFocused();
    await page.locator('#open-dialog').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#trap-extra')).toBeFocused();

    // Controls disabled/hidden after creation leave the cycle immediately.
    await page.evaluate(() => {
      window.OneKitPhase3.setTrapExtraDisabled(true);
      window.OneKitPhase3.setTrapLastVisibility('hidden');
    });
    await page.locator('#trap-first').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#trap-mid')).toBeFocused();

    // Removing the remaining middle control leaves a single stop that wraps
    // onto itself instead of escaping.
    await page.evaluate(() => window.OneKitPhase3.removeTrapMid());
    await page.locator('#trap-first').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#trap-first')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#trap-first')).toBeFocused();

    // Release restores focus to the element focused before the trap opened,
    // and Tab is natural again afterwards.
    await page.evaluate(() => window.OneKitPhase3.closeTrap());
    await expect(page.locator('#open-dialog')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#before-trap')).toBeFocused();
  });

  test('custom element survives move/reconnect and coerces attributes by prop type', async ({ page }) => {
    await page.goto('/tests/browser/phase3-fixture.html');

    const snapshot = () => page.evaluate(() => {
      const element = document.querySelector('#phase3-card');
      return {
        text: element.shadowRoot.querySelector('span')?.textContent ?? null,
        spanCount: element.shadowRoot.querySelectorAll('span').length,
        parentId: element.parentElement?.id ?? null,
        connected: element.isConnected,
      };
    });

    await page.evaluate(() => {
      const element = document.createElement('ok-phase3-card');
      element.id = 'phase3-card';
      element.setAttribute('active', 'false');
      element.setAttribute('count', '42');
      element.setAttribute('label', 'moved');
      element.setAttribute('user-name', 'Ada');
      element.setAttribute('items', '[1,2]');
      document.querySelector('#ce-first-home').append(element);
    });
    // Boolean/number/array attributes arrive coerced, kebab-case maps to the
    // camelCase prop, and state starts at the first mount.
    expect(await snapshot()).toEqual({
      text: 'false|number:42|moved|Ada|1,2|mounts:1',
      spanCount: 1,
      parentId: 'ce-first-home',
      connected: true,
    });

    // Moving in the DOM fires disconnected + connected: the element must
    // remount (mounts:2 proves state was carried, not reset) without
    // duplicating shadow content.
    await page.evaluate(() => {
      document.querySelector('#ce-second-home').append(document.querySelector('#phase3-card'));
    });
    expect(await snapshot()).toEqual({
      text: 'false|number:42|moved|Ada|1,2|mounts:2',
      spanCount: 1,
      parentId: 'ce-second-home',
      connected: true,
    });

    // Full remove + re-append reconnects the same way.
    await page.evaluate(() => {
      const element = document.querySelector('#phase3-card');
      element.remove();
      document.querySelector('#ce-first-home').append(element);
    });
    expect((await snapshot()).text).toBe('false|number:42|moved|Ada|1,2|mounts:3');

    // Live attribute coercion: empty boolean attribute is true, an
    // unparseable number falls back to the declared default.
    await page.evaluate(() => {
      const element = document.querySelector('#phase3-card');
      element.setAttribute('active', '');
      element.setAttribute('count', 'not-a-number');
    });
    expect((await snapshot()).text).toBe('true|number:7|moved|Ada|1,2|mounts:3');

    // Removing attributes restores declared defaults.
    await page.evaluate(() => {
      const element = document.querySelector('#phase3-card');
      element.setAttribute('count', '3');
      element.removeAttribute('count');
      element.removeAttribute('active');
      element.removeAttribute('label');
    });
    expect((await snapshot()).text).toBe('true|number:7|hi|Ada|1,2|mounts:3');

    // Attributes changed while disconnected are reflected (coerced) on
    // reconnect, with state still carried across.
    await page.evaluate(() => {
      const element = document.querySelector('#phase3-card');
      element.remove();
      element.setAttribute('label', 'back again');
      element.setAttribute('count', '5');
      document.querySelector('#ce-second-home').append(element);
    });
    expect(await snapshot()).toEqual({
      text: 'true|number:5|back again|Ada|1,2|mounts:4',
      spanCount: 1,
      parentId: 'ce-second-home',
      connected: true,
    });
  });
});
