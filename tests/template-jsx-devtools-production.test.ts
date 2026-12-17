import { Fragment, h, jsx as moduleJsx, jsxDEV as moduleJsxDEV } from '../src/modules/jsx';
import type { JSXIntrinsicElements, JSXKey } from '../src/modules/jsx';
import { jsx, jsxs, jsxDEV } from '../src/jsx-runtime';
import { compileTemplate, registerDirective } from '../src/modules/template';
import type { CompileTemplateOptions, DirectiveHandler } from '../src/modules/template';
import {
  clearDevToolsProfiler,
  devToolsSnapshot,
  emitDevToolsEvent,
  enableDevTools,
  getDevToolsProfilerSummary,
  measureDevTools,
  onDevToolsEvent,
  registerDevToolsInspector,
} from '../src/core/devtools';

// ---- type-level probes (checked by ts-jest / tsc) ----
const keyProbe: JSXKey = 'row-1';
const buttonProps: JSXIntrinsicElements['button'] = {
  type: 'submit',
  disabled: true,
  key: 1,
  onClick: (event) => event.preventDefault(),
  'aria-label': 'Save',
  'data-testid': 'save',
};
const inputProps: JSXIntrinsicElements['input'] = { type: 'email', value: 'a@b.c', onInput: () => undefined };
// @ts-expect-error key must be string | number
const badKey: JSXKey = { id: 1 };
// @ts-expect-error href is not a button attribute value type mismatch guard (disabled is boolean)
const badButton: JSXIntrinsicElements['button'] = { disabled: 'yes' };
const templateOptions: CompileTemplateOptions = { preserveServerText: true };
const typedDirective: DirectiveHandler<number, { count: number }> = {
  bind(ctx) {
    const value: number | undefined = ctx.value;
    const root: { count: number } | undefined = ctx.rootContext;
    void value; void root;
  },
};
void keyProbe; void buttonProps; void inputProps; void badKey; void badButton; void templateOptions; void typedDirective;

describe('JSX typing runtime compatibility', () => {
  it('h() accepts intrinsic tags, children, key and ref props', () => {
    const ref = { current: null as Element | null };
    const vnode = h('button', { type: 'button', key: 'save', ref, onClick: () => undefined }, 'Save');
    expect(vnode.tag).toBe('button');
    expect(vnode.key).toBe('save');
    expect(vnode.children).toEqual(['Save']);
    expect(vnode.props.ref).toBe(ref);
  });

  it('h() still supports legacy primitive child and custom tags', () => {
    expect(h('p', 'hello').children).toEqual(['hello']);
    expect(h('my-widget', { 'data-x': '1' }, 'hi').tag).toBe('my-widget');
    expect(h(Fragment, null, 'a', 'b').children).toEqual(['a', 'b']);
  });

  it('runtime jsx/jsxs extract children and narrow key', () => {
    const single = jsx('div', { id: 'a', children: 'x' }, 'k1');
    expect(single.key).toBe('k1');
    expect(single.children).toEqual(['x']);
    expect(single.props).not.toHaveProperty('children');
    const many = jsxs('ul', { children: [jsx('li', { children: 'a' }), jsx('li', { children: 'b' })] }, 2);
    expect(many.key).toBe(2);
    expect(many.children).toHaveLength(2);
    // invalid runtime key is dropped rather than stored on the VNode
    const bad = jsx('div', { children: 'x' }, { nope: true } as unknown as string);
    expect(bad.key).toBeUndefined();
    expect(bad.props).not.toHaveProperty('key');
  });

  it('jsxDEV accepts the automatic-runtime dev signature', () => {
    const vnode = jsxDEV('span', { children: 'dev' }, 'dk', false, { fileName: 'x.tsx', lineNumber: 1, columnNumber: 2 }, undefined);
    expect(vnode.key).toBe('dk');
    expect(vnode.children).toEqual(['dev']);
    const fromModule = moduleJsxDEV('span', { children: 'dev' }, 'mk', true, { fileName: 'y.tsx' }, undefined);
    expect(fromModule.key).toBe('mk');
    expect(fromModule.children).toEqual(['dev']);
  });

  it('module jsx supports both hyperscript children and runtime props.children', () => {
    expect(moduleJsx('div', { id: 'h' }, 'child').children).toEqual(['child']);
    const runtimeStyle = moduleJsx('div', { id: 'r', children: 'inner' }, 'rk');
    expect(runtimeStyle.children).toEqual(['inner']);
    expect(runtimeStyle.key).toBe('rk');
  });

  it('does not mutate caller props when extracting children/key', () => {
    const props = { id: 'a', children: 'x' };
    jsx('div', props, 'k');
    expect(props).toEqual({ id: 'a', children: 'x' });
  });
});

describe('template generics and directive registration', () => {
  // Note: kebab-case directive names (ok-my-directive) parse in template.ts
  // but are still stripped by the sanitizeHTML allowlist in core/security.ts.
  it('registerDirective returns an unregister function that only removes its own handler', () => {
    const seen: string[] = [];
    const unregister = registerDirective('probemark', {
      bind(ctx) { seen.push(String(ctx.value)); ctx.element.setAttribute('data-probe', String(ctx.value)); },
    });
    expect(typeof unregister).toBe('function');
    const el = compileTemplate('<div><span ok-probemark="label">x</span></div>', { label: 'yes' });
    expect(el?.querySelector('span')?.getAttribute('data-probe')).toBe('yes');
    unregister();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    compileTemplate('<div><span ok-probemark="label">x</span></div>', { label: 'no' });
    expect(seen).toEqual(['yes']);
    warn.mockRestore();
  });

  it('compileTemplate is generic over its context', () => {
    const el = compileTemplate<{ name: string }>('<p>Hello {{name}}</p>', { name: 'Smith' });
    expect(el?.textContent).toBe('Hello Smith');
  });
});

describe('DevTools safe snapshot', () => {
  afterEach(() => { enableDevTools().dispose(); });

  it('marks cycles instead of aliasing and stays JSON-serializable', () => {
    const value: Record<string, unknown> = { name: 'root' };
    value.self = value;
    const snap = devToolsSnapshot(value) as Record<string, unknown>;
    expect(snap.self).toBe('[Circular]');
    expect(() => JSON.stringify(snap)).not.toThrow();
    // shared (non-circular) references are duplicated, not aliased
    const shared = { n: 1 };
    const pair = devToolsSnapshot({ a: shared, b: shared }) as { a: unknown; b: unknown };
    expect(pair.a).toEqual({ n: 1 });
    expect(pair.a).not.toBe(pair.b);
  });

  it('redacts secret-looking keys at any depth', () => {
    const snap = devToolsSnapshot({
      user: 'smith',
      password: 'hunter2',
      nested: { apiKey: 'k', access_token: 't', authorization: 'Bearer x', note: 'ok' },
      key: 'ready',
    }) as Record<string, any>;
    expect(snap.password).toBe('[Redacted]');
    expect(snap.nested.apiKey).toBe('[Redacted]');
    expect(snap.nested.access_token).toBe('[Redacted]');
    expect(snap.nested.authorization).toBe('[Redacted]');
    expect(snap.nested.note).toBe('ok');
    expect(snap.key).toBe('ready');
    expect(JSON.stringify(snap)).not.toContain('hunter2');
  });

  it('bounds depth, breadth and string length', () => {
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 30; i += 1) deep = { next: deep };
    const snap = devToolsSnapshot(deep, { maxDepth: 3, maxEntries: 2, maxStringLength: 5 }) as any;
    expect(snap.next.next.next).toBe('[MaxDepth]');
    const wide = devToolsSnapshot({ a: 1, b: 2, c: 3 }, { maxEntries: 2 }) as Record<string, unknown>;
    expect(Object.keys(wide)).toHaveLength(3); // 2 entries + truncation marker
    expect(Object.values(wide)).toContain('[Truncated 1 more]');
    const long = devToolsSnapshot('1234567890', { maxStringLength: 4 }) as string;
    expect(long.startsWith('1234')).toBe(true);
    expect(long).toContain('truncated');
    const arr = devToolsSnapshot([1, 2, 3, 4], { maxEntries: 2 }) as unknown[];
    expect(arr).toEqual([1, 2, '[Truncated 2 more]']);
  });

  it('represents non-plain values instead of empty objects', () => {
    const snap = devToolsSnapshot({
      when: new Date('2026-12-17T00:00:00.000Z'),
      map: new Map([['a', 1]]),
      set: new Set([1, 2]),
      err: new Error('boom'),
      fn: function myFn() { return 1; },
      big: 10n,
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      re: /ab+c/gi,
    }) as Record<string, any>;
    expect(snap.when).toEqual({ __onekitType: 'Date', value: '2026-12-17T00:00:00.000Z' });
    expect(snap.map).toEqual({ __onekitType: 'Map', entries: [['a', 1]] });
    expect(snap.set).toEqual({ __onekitType: 'Set', values: [1, 2] });
    expect(snap.err).toMatchObject({ __onekitType: 'Error', name: 'Error', message: 'boom' });
    expect(snap.fn).toBe('[Function myFn]');
    expect(snap.big).toEqual({ __onekitType: 'BigInt', value: '10' });
    expect(snap.nan).toBe('[NaN]');
    expect(snap.inf).toBe('[Infinity]');
    expect(snap.re).toEqual({ __onekitType: 'RegExp', value: '/ab+c/gi' });
    expect(() => JSON.stringify(snap)).not.toThrow();
  });

  it('survives throwing getters and __proto__ keys', () => {
    const evil: Record<string, unknown> = {};
    Object.defineProperty(evil, 'boom', { enumerable: true, get() { throw new Error('no'); } });
    const parsed = JSON.parse('{"__proto__":{"polluted":true},"ok":1}') as Record<string, unknown>;
    const snap = devToolsSnapshot({ evil, parsed }) as Record<string, any>;
    expect(snap.evil.boom).toBe('[Unreadable]');
    expect(snap.parsed.ok).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(snap.parsed)).toBe(Object.prototype);
  });

  it('sanitizes listener events and history; listeners cannot mutate each other', () => {
    const bridge = enableDevTools();
    const received: any[] = [];
    bridge.subscribe((event) => { received.push(event); (event as any).newValue = 'mutated'; });
    const second: any[] = [];
    bridge.subscribe((event) => second.push(event));
    emitDevToolsEvent({
      type: 'reactive:trigger', targetId: 1, key: 'state',
      oldValue: { password: 'old-secret' }, newValue: { token: 'new-secret' },
    });
    expect(received[0].oldValue.password).toBe('[Redacted]');
    expect(second[0].newValue.token).toBe('[Redacted]');
    const history = bridge.getHistory() as any[];
    expect(history[0].newValue).toEqual({ token: '[Redacted]' });
    bridge.dispose();
  });

  it('clamps non-finite and oversized historySize', () => {
    expect(enableDevTools({ historySize: Number.NaN }).getMetadata().historySize).toBe(100);
    expect(enableDevTools({ historySize: Number.POSITIVE_INFINITY }).getMetadata().historySize).toBe(100);
    expect(enableDevTools({ historySize: 0 }).getMetadata().historySize).toBe(1);
    expect(enableDevTools({ historySize: 10 ** 9 }).getMetadata().historySize).toBeLessThanOrEqual(10000);
  });

  it('dispose clears session inspectors but keeps pre-registered ones', () => {
    registerDevToolsInspector('probe-permanent', () => ({ ok: true }));
    const bridge = enableDevTools();
    registerDevToolsInspector('probe-session', () => ({ secret: 'x' }));
    expect(bridge.getInspectors()).toMatchObject({
      'probe-permanent': { ok: true },
      'probe-session': { secret: '[Redacted]' },
    });
    bridge.dispose();
    const again = enableDevTools();
    expect(again.getInspectors()).toHaveProperty('probe-permanent');
    expect(again.getInspectors()).not.toHaveProperty('probe-session');
    again.dispose();
  });

  it('supports filtered subscriptions', () => {
    const bridge = enableDevTools();
    const types: string[] = [];
    const off = bridge.subscribe((event) => types.push(event.type), { types: ['performance:measure'] });
    const all: string[] = [];
    onDevToolsEvent((event) => all.push(event.type), { types: ['runtime:error'] });
    measureDevTools('filtered-work', () => 1);
    emitDevToolsEvent({ type: 'runtime:error', context: 'test', error: { name: 'Error', message: 'x' } });
    expect(types).toEqual(['performance:measure']);
    expect(all).toEqual(['runtime:error']);
    off();
    measureDevTools('filtered-work', () => 2);
    expect(types).toEqual(['performance:measure']);
    bridge.dispose();
  });

  it('summarizes profiler measures per name and can clear them', async () => {
    const bridge = enableDevTools();
    clearDevToolsProfiler();
    measureDevTools('work', () => 1);
    measureDevTools('work', () => 2);
    expect(() => measureDevTools('work', () => { throw new Error('bad'); })).toThrow('bad');
    await bridge.measure('async-work', async () => 'ok');
    const summary = bridge.getProfilerSummary();
    const work = summary.find((entry) => entry.name === 'work');
    expect(work).toMatchObject({ count: 3, successCount: 2, errorCount: 1, lastStatus: 'error' });
    expect(work!.totalDuration).toBeGreaterThanOrEqual(0);
    expect(work!.minDuration).toBeLessThanOrEqual(work!.averageDuration);
    expect(work!.averageDuration).toBeLessThanOrEqual(work!.maxDuration);
    expect(work!.lastDuration).toBeGreaterThanOrEqual(0);
    expect(getDevToolsProfilerSummary().map((e) => e.name)).toEqual(expect.arrayContaining(['work', 'async-work']));
    bridge.clearProfiler();
    expect(bridge.getProfilerSummary()).toEqual([]);
    bridge.dispose();
  });
});
