import { OneKit } from '../src/core/index';
import { animations } from '../src/modules/animation';
import {
  createLandmarks,
  skipToContent,
  trapFocus,
  validateAccessibility,
} from '../src/modules/a11y';
import {
  cache,
  createStorage,
  sessionStorage as okSessionStorage,
} from '../src/modules/storage';
import { registerWebComponent } from '../src/modules/web-components';

let elementCounter = 0;
function uniqueTag(prefix: string): string {
  elementCounter += 1;
  return `${prefix}-${elementCounter}`;
}

function tabEvent(shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
}

afterEach(() => {
  document.body.innerHTML = '';
  jest.useRealTimers();
  jest.restoreAllMocks();
  okSessionStorage.clear();
  cache.clear();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('web components', () => {
  it('recreates and remounts on reconnect instead of going blank when moved', () => {
    const tag = uniqueTag('ok-move');
    registerWebComponent(tag, {
      name: tag,
      props: { label: { type: 'string', default: 'hello' } },
      render() {
        return `<span>${this.props.label}</span>`;
      },
    });
    const first = document.createElement('div');
    const second = document.createElement('div');
    document.body.append(first, second);

    const element = document.createElement(tag);
    element.setAttribute('label', 'moved');
    first.append(element);
    expect(element.shadowRoot?.querySelector('span')?.textContent).toBe('moved');

    // Moving in the DOM fires disconnected + connected.
    second.append(element);
    expect(element.shadowRoot?.querySelector('span')?.textContent).toBe('moved');
    expect(element.shadowRoot?.querySelectorAll('span')).toHaveLength(1);

    element.remove();
    document.body.append(element);
    expect(element.shadowRoot?.querySelector('span')?.textContent).toBe('moved');

    // Attribute changed while disconnected is reflected on reconnect.
    element.remove();
    element.setAttribute('label', 'back again');
    document.body.append(element);
    expect(element.shadowRoot?.querySelector('span')?.textContent).toBe('back again');
  });

  it('renders anonymous definitions with no component name', () => {
    const tag = uniqueTag('ok-anon');
    registerWebComponent(tag, {
      render() {
        return '<span>anonymous</span>';
      },
    });
    const element = document.createElement(tag);
    document.body.append(element);
    expect(element.shadowRoot?.querySelector('span')?.textContent).toBe('anonymous');

  });

  it('rejects the extends option with a clear error', () => {
    const tag = uniqueTag('ok-extends');
    expect(() =>
      registerWebComponent(tag, { render: () => '<span>x</span>' }, { extends: 'button' })
    ).toThrow(/does not support the "extends" option/);
    expect(customElements.get(tag)).toBeUndefined();
  });

  it('warns on duplicate registration and keeps the first definition', () => {
    const tag = uniqueTag('ok-dupe');
    registerWebComponent(tag, {
      name: tag,
      render: () => '<span>v1</span>',
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    registerWebComponent(tag, {
      name: tag,
      render: () => '<span>v2</span>',
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('already registered'));

    const element = document.createElement(tag);
    document.body.append(element);
    expect(element.shadowRoot?.querySelector('span')?.textContent).toBe('v1');
  });

  it('coerces attributes per prop type and restores defaults on removal', () => {
    const tag = uniqueTag('ok-coerce');
    registerWebComponent(tag, {
      name: tag,
      props: {
        active: { type: 'boolean', default: true },
        count: { type: 'number', default: 7 },
        label: { type: 'string', default: 'hi' },
        items: { type: 'array', default: () => [] as unknown[] },
        userName: { type: 'string', default: 'anon' },
      },
      render() {
        const items = this.props.items as unknown[];
        return `<span>${String(this.props.active)}|${typeof this.props.count}:${String(this.props.count)}|` +
          `${String(this.props.label)}|${String(this.props.userName)}|${items.join(',')}|` +
          `${String(this.props['extra-attr'])}</span>`;
      },
    }, { observedAttributes: ['extra-attr'] });

    // observedAttributes is the union of prop keys (incl. kebab-case) and options.
    const observed = (customElements.get(tag) as unknown as { observedAttributes: string[] }).observedAttributes;
    expect(observed).toEqual(expect.arrayContaining(['active', 'count', 'userName', 'user-name', 'extra-attr']));

    const element = document.createElement(tag);
    document.body.append(element);
    const text = () => element.shadowRoot?.querySelector('span')?.textContent;
    expect(text()).toBe('true|number:7|hi|anon||undefined');

    element.setAttribute('active', 'false');
    expect(text()).toContain('false|');
    element.setAttribute('active', '');
    expect(text()).toContain('true|');

    element.setAttribute('count', '42');
    expect(text()).toContain('number:42');
    element.setAttribute('count', 'not-a-number');
    expect(text()).toContain('number:7');
    element.setAttribute('count', '3');
    element.removeAttribute('count');
    expect(text()).toContain('number:7');

    element.setAttribute('user-name', 'Ada');
    element.setAttribute('items', '[1,2]');
    element.setAttribute('extra-attr', 'zz');
    expect(text()).toBe('true|number:7|hi|Ada|1,2|zz');

    element.removeAttribute('active');
    expect(text()).toContain('true|');
    element.removeAttribute('label');
    expect(text()).toContain('|hi|');
  });
});

describe('storage', () => {
  it('does not crash on import when the localStorage/sessionStorage getters throw', () => {
    const throwing = {
      configurable: true,
      get() {
        throw new Error('storage blocked');
      },
    };
    const originalLocal = window.localStorage;
    const originalSession = window.sessionStorage;
    Object.defineProperty(window, 'localStorage', throwing);
    Object.defineProperty(window, 'sessionStorage', throwing);
    try {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fresh = require('../src/modules/storage');
        expect(fresh.localStorage.set('k', 'v')).toBe(true);
        expect(fresh.localStorage.get('k')).toBe('v');
        expect(fresh.sessionStorage.set('k', 's')).toBe(true);
        expect(fresh.sessionStorage.get('k')).toBe('s');
        expect(fresh.cache.set('k', 'c')).toBe(true);
        expect(fresh.cache.get('k')).toBe('c');
      });
    } finally {
      Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: originalLocal });
      Object.defineProperty(window, 'sessionStorage', { configurable: true, writable: true, value: originalSession });
    }
  });

  it('isolates session storage from the cache namespace', () => {
    cache.set('shared', 'cached');
    okSessionStorage.set('shared', 'session');
    expect(cache.get('shared')).toBe('cached');
    expect(okSessionStorage.get('shared')).toBe('session');
    expect(okSessionStorage.keys()).toEqual(['shared']);

    okSessionStorage.clear();
    expect(okSessionStorage.get('shared')).toBeUndefined();
    expect(cache.get('shared')).toBe('cached');
  });

  it('reads and migrates legacy onekit_ session entries without touching cache entries', () => {
    const envelope = (value: unknown) =>
      JSON.stringify({ value: JSON.stringify(value), timestamp: Date.now() });
    window.sessionStorage.setItem('onekit_legacy', envelope('old-value'));
    window.sessionStorage.setItem('onekit_cache_keep', envelope('cache-value'));

    expect(okSessionStorage.keys()).toContain('legacy');
    expect(okSessionStorage.keys()).not.toContain('cache_keep');
    expect(okSessionStorage.get('legacy')).toBe('old-value');
    // Migrated to the new prefix; the cache entry is untouched.
    expect(window.sessionStorage.getItem('onekit_legacy')).toBeNull();
    expect(window.sessionStorage.getItem('onekit_session_legacy')).not.toBeNull();
    expect(cache.get('keep')).toBe('cache-value');

    okSessionStorage.clear();
    expect(cache.get('keep')).toBe('cache-value');
  });

  it('empty-prefix clear/keys do not wipe foreign keys', () => {
    const values = new Map<string, string>([
      ['foreign', 'plain-text'],
      ['foreign-json', JSON.stringify({ a: 1 })],
    ]);
    const backing = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => Array.from(values.keys())[index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    } as Storage;
    const storage = createStorage(backing);

    expect(storage.set('mine', 1)).toBe(true);
    expect(storage.keys()).toEqual(['mine']);
    expect(storage.clear()).toBe(true);
    expect(storage.get('mine')).toBeUndefined();
    expect(values.get('foreign')).toBe('plain-text');
    expect(values.get('foreign-json')).toBe(JSON.stringify({ a: 1 }));
  });

  it('rejects set(key, undefined) instead of writing an unreadable entry', () => {
    const values = new Map<string, string>();
    const backing = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => Array.from(values.keys())[index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    } as Storage;
    const storage = createStorage(backing, { prefix: 'test_' });

    expect(storage.set('k', undefined)).toBe(false);
    expect(values.has('test_k')).toBe(false);
    expect(storage.get('k', 'fallback')).toBe('fallback');

    expect(storage.set('k', 1)).toBe(true);
    expect(storage.set('k', undefined)).toBe(false);
    expect(storage.get('k')).toBe(1);

    // Legacy envelope left by the old bug (no value) reads as the default
    // and is cleaned up.
    values.set('test_broken', JSON.stringify({ timestamp: Date.now() }));
    expect(storage.get('broken', 'fallback')).toBe('fallback');
    expect(values.has('test_broken')).toBe(false);
  });
});

describe('a11y', () => {
  it('trapFocus re-queries on each Tab and skips disabled/hidden controls', () => {
    document.body.innerHTML = `
      <div id="dialog">
        <button id="a">A</button>
        <button id="disabled" disabled>Disabled</button>
        <button id="hidden-attr" hidden>Hidden</button>
        <button id="display-none" style="display:none">None</button>
        <span aria-hidden="true"><button id="aria-hidden">Aria</button></span>
        <input id="hidden-input" type="hidden" />
        <button id="mid">Mid</button>
        <button id="last">Last</button>
      </div>`;
    const dialog = document.getElementById('dialog')!;
    const a = document.getElementById('a')!;
    const mid = document.getElementById('mid')!;
    const last = document.getElementById('last')!;

    const release = trapFocus(dialog);
    expect(document.activeElement).toBe(a);

    last.focus();
    dialog.dispatchEvent(tabEvent());
    expect(document.activeElement).toBe(a);

    // Added after the trap was created: now part of the cycle.
    const extra = document.createElement('button');
    extra.textContent = 'Extra';
    dialog.append(extra);
    last.focus();
    const toExtra = tabEvent();
    dialog.dispatchEvent(toExtra);
    expect(toExtra.defaultPrevented).toBe(false);
    extra.focus();
    dialog.dispatchEvent(tabEvent());
    expect(document.activeElement).toBe(a);

    // Disabled after the fact: excluded again.
    (extra as HTMLButtonElement).disabled = true;
    a.focus();
    dialog.dispatchEvent(tabEvent(true));
    expect(document.activeElement).toBe(last);

    // Hidden after the fact: excluded too.
    last.style.visibility = 'hidden';
    a.focus();
    dialog.dispatchEvent(tabEvent(true));
    expect(document.activeElement).toBe(mid);

    release();
  });

  it('trapFocus pulls focus back from outside the container', () => {
    document.body.innerHTML = `
      <button id="outside">Outside</button>
      <div id="dialog"><button id="first">First</button><button id="last">Last</button></div>`;
    const dialog = document.getElementById('dialog')!;
    const outside = document.getElementById('outside')!;
    const first = document.getElementById('first')!;
    const last = document.getElementById('last')!;

    const release = trapFocus(dialog);
    outside.focus();
    outside.dispatchEvent(tabEvent());
    expect(document.activeElement).toBe(first);

    outside.focus();
    outside.dispatchEvent(tabEvent(true));
    expect(document.activeElement).toBe(last);

    release();
  });

  it('trapFocus with no focusable elements focuses the container and cleans up', () => {
    const previous = document.createElement('button');
    const container = document.createElement('div');
    container.textContent = 'Nothing focusable';
    document.body.append(previous, container);
    previous.focus();

    const release = trapFocus(container);
    expect(document.activeElement).toBe(container);
    expect(container.getAttribute('tabindex')).toBe('-1');
    const event = tabEvent();
    container.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    release();
    expect(container.hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement).toBe(previous);
  });

  it('validateAccessibility includes the root element and handles quoted ids', () => {
    const img = document.createElement('img');
    expect(validateAccessibility(img).errors).toContain('Image missing alt attribute');

    const input = document.createElement('input');
    input.id = 'a"b';
    let result: ReturnType<typeof validateAccessibility> | undefined;
    expect(() => {
      result = validateAccessibility(input);
    }).not.toThrow();
    expect(result!.warnings).toContain('Form input may be missing a label');

    const wrapper = document.createElement('div');
    wrapper.innerHTML = '<label for=\'a"b\'>Name</label>';
    wrapper.append(input);
    expect(validateAccessibility(wrapper).warnings).not.toContain(
      'Form input may be missing a label'
    );

    const heading = document.createElement('h3');
    expect(validateAccessibility(heading).warnings).toContain(
      'Heading hierarchy may be broken'
    );

    const styled = document.createElement('div');
    styled.style.color = 'red';
    expect(validateAccessibility(styled).warnings).toContain(
      'Manual color contrast check recommended for styled elements'
    );
  });

  it('createLandmarks preserves existing ids', () => {
    document.body.innerHTML =
      '<header id="site-head"></header><nav></nav><main id="content"></main><footer></footer>';
    createLandmarks();
    expect(document.querySelector('header')?.id).toBe('site-head');
    expect(document.querySelector('header')?.getAttribute('role')).toBe('banner');
    expect(document.querySelector('nav')?.id).toBe('navigation');
    expect(document.querySelector('main')?.id).toBe('content');
    expect(document.querySelector('main')?.getAttribute('role')).toBe('main');
    expect(document.querySelector('footer')?.id).toBe('contentinfo');

    // An id already owned by another element is not duplicated.
    document.body.innerHTML = '<div id="navigation"></div><nav></nav>';
    createLandmarks();
    expect(document.querySelector('nav')?.id).toBe('');
    expect(document.querySelector('nav')?.getAttribute('role')).toBe('navigation');
  });

  it('skipToContent makes a non-focusable target focusable', () => {
    document.body.innerHTML = '<main id="content">Content</main><button id="btn">B</button>';
    const main = document.getElementById('content')!;
    main.scrollIntoView = jest.fn();
    skipToContent('content');
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(main);
    expect(main.scrollIntoView).toHaveBeenCalled();

    const button = document.getElementById('btn')!;
    button.scrollIntoView = jest.fn();
    skipToContent('btn');
    expect(button.hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement).toBe(button);
  });
});

describe('animation', () => {
  function setupElement(): { element: HTMLElement; kit: OneKit } {
    const element = document.createElement('div');
    document.body.append(element);
    return { element, kit: new OneKit(element) };
  }

  it('restores original inline styles when an animation finishes', () => {
    jest.useFakeTimers();
    const { element, kit } = setupElement();
    element.style.transform = 'rotate(5deg)';
    element.style.opacity = '0.5';
    element.style.transition = 'color 1s';

    animations.scaleIn.call(kit, 100);
    expect(element.style.transform).toBe('scale(1)');
    jest.advanceTimersByTime(100);
    expect(element.style.transform).toBe('rotate(5deg)');
    expect(element.style.opacity).toBe('0.5');
    expect(element.style.transition).toBe('color 1s');
  });

  it('a stale timer does not clobber a newer animation', () => {
    jest.useFakeTimers();
    const { element, kit } = setupElement();

    animations.scaleIn.call(kit, 1000);
    jest.advanceTimersByTime(100);
    animations.scaleOut.call(kit, 100);
    jest.advanceTimersByTime(100);
    expect(element.style.transform).toBe('scale(0)');
    expect(element.style.opacity).toBe('0');
    expect(element.style.transition).toBe('');

    // The first animation's cleanup timer would have fired here.
    jest.advanceTimersByTime(2000);
    expect(element.style.transform).toBe('scale(0)');
    expect(element.style.opacity).toBe('0');
  });

  it('scaleOut then scaleIn ends back at the authored styles', () => {
    jest.useFakeTimers();
    const { element, kit } = setupElement();
    element.style.transform = 'rotate(5deg)';

    animations.scaleOut.call(kit, 10);
    jest.advanceTimersByTime(10);
    expect(element.style.transform).toBe('scale(0)');

    animations.scaleIn.call(kit, 10);
    jest.advanceTimersByTime(10);
    expect(element.style.transform).toBe('rotate(5deg)');
    expect(element.style.opacity).toBe('');
  });

  it('re-calling bounce restarts it instead of letting the first timer clear it', () => {
    jest.useFakeTimers();
    const { element, kit } = setupElement();

    animations.bounce.call(kit, 1000);
    expect(element.style.animation).toContain('bounce');
    jest.advanceTimersByTime(500);
    animations.bounce.call(kit, 1000);
    expect(element.style.animation).toContain('bounce');

    // Past the first call's deadline, before the second's.
    jest.advanceTimersByTime(600);
    expect(element.style.animation).toContain('bounce');
    jest.advanceTimersByTime(400);
    expect(element.style.animation).toBe('');
  });

  it('restores an author animation style after keyframe animations', () => {
    jest.useFakeTimers();
    const { element, kit } = setupElement();
    element.style.animation = 'wiggle 2s ease';
    const original = element.style.animation;

    animations.shake.call(kit, 100);
    jest.advanceTimersByTime(100);
    expect(element.style.animation).toBe(original);
  });

  it('glow restores box-shadow and is not clobbered by a newer animation', () => {
    jest.useFakeTimers();
    const { element, kit } = setupElement();
    element.style.boxShadow = '0 0 1px red';
    const originalShadow = element.style.boxShadow;

    animations.glow.call(kit, 100);
    jest.advanceTimersByTime(50);
    animations.scaleIn.call(kit, 10);
    jest.advanceTimersByTime(1000);
    expect(element.style.transform).toBe('');
    // Glow was superseded: its timers must not run, and the shadow it
    // applied is restored to the authored value.
    expect(element.style.boxShadow).toBe(originalShadow);

    animations.glow.call(kit, 100);
    jest.advanceTimersByTime(200);
    expect(element.style.boxShadow).toBe(originalShadow);
    expect(element.style.transition).toBe('');
  });

  it('prefers-reduced-motion jumps straight to the end state', () => {
    jest.useFakeTimers();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
    try {
      const { element, kit } = setupElement();
      element.style.transform = 'rotate(5deg)';
      element.style.opacity = '0.5';

      animations.scaleIn.call(kit, 1000);
      expect(element.style.transform).toBe('rotate(5deg)');
      expect(element.style.opacity).toBe('0.5');
      expect(element.style.transition).toBe('');

      animations.bounce.call(kit, 1000);
      expect(element.style.animation).toBe('');

      animations.scaleOut.call(kit, 1000);
      expect(element.style.transform).toBe('scale(0)');
      expect(element.style.opacity).toBe('0');
      expect(element.style.transition).toBe('');

      // No timers pending that could change anything later.
      jest.advanceTimersByTime(5000);
      expect(element.style.transform).toBe('scale(0)');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
