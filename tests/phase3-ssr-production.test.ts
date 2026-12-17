import { TransformStream } from 'node:stream/web';
import {
  StreamingRenderer,
  createStreamingBoundary,
  h,
  hydrate,
  renderToString,
  resumeStreamingBoundary,
  resumeStreamingBoundaryChunk,
  withCache,
} from '../src/index';

(globalThis as typeof globalThis & { TransformStream?: typeof TransformStream }).TransformStream = TransformStream;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = (ms = 0) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function collectChunks(stream: ReadableStream<string>): Promise<string[]> {
  const reader = stream.getReader();
  const chunks: string[] = [];
  while (true) {
    const result = await reader.read();
    if (result.done) return chunks;
    chunks.push(result.value);
  }
}

const isBoundaryTemplate = (chunk: string) => chunk.includes('data-okjs-boundary-content=');

/**
 * Simulate a browser receiving the stream: parse the shell markup, then
 * resume each boundary template chunk in the order it arrived.
 */
function applyStream(chunks: string[], root: HTMLElement = document.body): boolean[] {
  root.innerHTML = chunks.filter(chunk => !isBoundaryTemplate(chunk)).join('');
  return chunks.filter(isBoundaryTemplate).map(chunk => resumeStreamingBoundaryChunk(root, chunk));
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('phase3 SSR streaming boundaries', () => {
  it('integrates stream chunks -> resume -> hydrate -> click', async () => {
    const clicks = jest.fn();
    const stream = await new StreamingRenderer().renderToStream(h('main', {},
      h('h1', {}, 'Profile'),
      createStreamingBoundary(
        tick(5).then(() => h('section', {}, h('button', { onClick: clicks }, 'Save'))),
        h('span', {}, 'loading-profile'),
        { id: 'phase3-profile' },
      )));
    const chunks = await collectChunks(stream);

    expect(chunks.join('')).toContain('loading-profile');
    expect(applyStream(chunks)).toEqual([true]);
    expect(document.body.textContent).toContain('Save');
    expect(document.body.textContent).not.toContain('loading-profile');

    const root = document.body.firstElementChild!;
    const result = hydrate(root, h('main', {},
      h('h1', {}, 'Profile'),
      h('section', {}, h('button', { onClick: clicks }, 'Save'))));
    expect(result.mismatches).toEqual([]);

    const button = root.querySelector('button') as HTMLButtonElement;
    button.click();
    expect(clicks).toHaveBeenCalledTimes(1);
    result.dispose();
    button.click();
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it('does not lose nested boundary content that settles before the outer boundary assembles', async () => {
    const stream = await new StreamingRenderer().renderToStream(h('main', {},
      createStreamingBoundary(
        h('section', {}, [
          createStreamingBoundary(
            Promise.resolve(h('span', {}, 'inner-ready')),
            h('span', {}, 'inner-loading'),
            { id: 'phase3-inner' },
          ),
          // Keeps the outer boundary assembling after the inner one settles,
          // so the inner template is emitted before the outer template that
          // contains the inner placeholder.
          h(async () => {
            await tick(15);
            return h('span', {}, 'outer-tail');
          }),
        ]),
        h('span', {}, 'outer-loading'),
        { id: 'phase3-outer' },
      )));
    const chunks = await collectChunks(stream);
    const templates = chunks.filter(isBoundaryTemplate);
    expect(templates).toHaveLength(2);
    expect(templates[0]).toContain('data-okjs-boundary-content="phase3-inner"');
    expect(templates[1]).toContain('data-okjs-boundary-content="phase3-outer"');

    // Inner payload arrives first: no placeholder yet, so it is retained
    // (false) and applied automatically when the outer resume lands.
    expect(applyStream(chunks)).toEqual([false, true]);
    expect(document.body.textContent).toContain('inner-ready');
    expect(document.body.textContent).toContain('outer-tail');
    expect(document.body.textContent).not.toContain('inner-loading');
    expect(document.body.textContent).not.toContain('outer-loading');

    const result = hydrate(document.body.firstElementChild!, h('main', {},
      h('section', {}, h('span', {}, 'inner-ready'), h('span', {}, 'outer-tail'))));
    expect(result.mismatches).toEqual([]);
    result.dispose();
  });

  it('retains innermost-first payloads and unwinds the chain on the outer resume', () => {
    document.body.innerHTML = '<main><div data-okjs-boundary="phase3-a"><span>fallback-a</span></div></main>';

    expect(resumeStreamingBoundaryChunk(document.body,
      '<template data-okjs-boundary-content="phase3-c"><span>deep</span></template>')).toBe(false);
    expect(resumeStreamingBoundaryChunk(document.body,
      '<template data-okjs-boundary-content="phase3-b"><section><div data-okjs-boundary="phase3-c"><span>fallback-c</span></div></section></template>')).toBe(false);
    expect(document.body.textContent).toContain('fallback-a');

    expect(resumeStreamingBoundary(document.body, 'phase3-a',
      '<article><div data-okjs-boundary="phase3-b"><span>fallback-b</span></div></article>')).toBe(true);

    expect(document.body.textContent).toContain('deep');
    expect(document.body.textContent).not.toContain('fallback');
    expect(document.body.querySelector('[data-okjs-boundary]')).toBeNull();
  });

  it('applies several boundary templates coalesced into one chunk', () => {
    document.body.innerHTML = '<main><div data-okjs-boundary="phase3-coalesced-outer"><span>outer-loading</span></div></main>';
    const chunk = '<template data-okjs-boundary-content="phase3-coalesced-inner"><span>inner-ready</span></template>'
      + '<template data-okjs-boundary-content="phase3-coalesced-outer"><section><div data-okjs-boundary="phase3-coalesced-inner"><span>inner-loading</span></div></section></template>';

    expect(resumeStreamingBoundaryChunk(document.body, chunk)).toBe(true);
    expect(document.body.textContent).toContain('inner-ready');
    expect(document.body.textContent).not.toContain('loading');
  });

  it('suffixes duplicate boundary ids per render so reversed completion cannot swap content', async () => {
    const scheduledIds: string[] = [];
    const stream = await new StreamingRenderer().renderToStream(h('main', {}, [
      createStreamingBoundary(
        tick(15).then(() => h('span', {}, 'first-content')),
        h('span', {}, 'loading-first'),
        { id: 'phase3-dup' },
      ),
      createStreamingBoundary(
        Promise.resolve(h('span', {}, 'second-content')),
        h('span', {}, 'loading-second'),
        { id: 'phase3-dup' },
      ),
    ]), {
      scheduleBoundary: async (task, boundary) => {
        scheduledIds.push(boundary.id);
        await task();
      },
    });
    const chunks = await collectChunks(stream);
    const html = chunks.join('');

    // First use keeps the id verbatim; the duplicate is suffixed, and the
    // scheduler observes the ids actually emitted.
    expect(scheduledIds).toEqual(['phase3-dup', 'phase3-dup-2']);
    expect(Array.from(html.matchAll(/data-okjs-boundary="([^"]+)"/g), match => match[1]))
      .toEqual(['phase3-dup', 'phase3-dup-2']);
    // Completion order is reversed relative to placeholder order.
    const templates = chunks.filter(isBoundaryTemplate);
    expect(templates[0]).toContain('second-content');
    expect(templates[1]).toContain('first-content');

    expect(applyStream(chunks)).toEqual([true, true]);
    expect(Array.from(document.body.querySelectorAll('span'), span => span.textContent))
      .toEqual(['first-content', 'second-content']);
    expect(document.body.textContent).not.toContain('loading');
  });

  it('keeps suffixed ids unique when an explicit id collides with a suffix', async () => {
    const stream = await new StreamingRenderer().renderToStream(h('main', {}, [
      createStreamingBoundary(Promise.resolve(h('span', {}, 'a')), h('span', {}, 'loading-a'), { id: 'phase3-collide' }),
      createStreamingBoundary(Promise.resolve(h('span', {}, 'b')), h('span', {}, 'loading-b'), { id: 'phase3-collide' }),
      createStreamingBoundary(Promise.resolve(h('span', {}, 'c')), h('span', {}, 'loading-c'), { id: 'phase3-collide-2' }),
    ]));
    const chunks = await collectChunks(stream);

    expect(Array.from(chunks.join('').matchAll(/data-okjs-boundary="([^"]+)"/g), match => match[1]))
      .toEqual(['phase3-collide', 'phase3-collide-2', 'phase3-collide-2-2']);
    expect(applyStream(chunks)).toEqual([true, true, true]);
    expect(Array.from(document.body.querySelectorAll('span'), span => span.textContent))
      .toEqual(['a', 'b', 'c']);
  });

  it('propagates a boundary error after the fallback shell, with no template', async () => {
    const failure = new Error('boundary content failed');
    const onError = jest.fn();
    const content = deferred<ReturnType<typeof h>>();
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const stream = await new StreamingRenderer().renderToStream(h('main', {},
        createStreamingBoundary(content.promise, h('span', {}, 'loading-error'), { id: 'phase3-error' })),
      { onError });
      const chunks: string[] = [];
      const consume = (async () => {
        const reader = stream.getReader();
        while (true) {
          const result = await reader.read();
          if (result.done) return;
          chunks.push(result.value);
        }
      })();

      await tick(5);
      expect(chunks.join('')).toContain('loading-error');
      content.reject(failure);

      await expect(consume).rejects.toBe(failure);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(failure);
      expect(chunks.join('')).not.toContain('data-okjs-boundary-content');
      // Let the renderer's own error logging run under the spy.
      await tick(5);
      expect(consoleError).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('aborts mid-boundary with AbortError and never emits the late template', async () => {
    const controller = new AbortController();
    const onError = jest.fn();
    const content = deferred<ReturnType<typeof h>>();
    const stream = await new StreamingRenderer().renderToStream(h('main', {},
      createStreamingBoundary(content.promise, h('span', {}, 'loading-abort'), { id: 'phase3-abort' })),
    { signal: controller.signal, onError });
    const chunks: string[] = [];
    const consume = (async () => {
      const reader = stream.getReader();
      while (true) {
        const result = await reader.read();
        if (result.done) return;
        chunks.push(result.value);
      }
    })();

    await tick(5);
    expect(chunks.join('')).toContain('loading-abort');
    controller.abort();

    await expect(consume).rejects.toMatchObject({ name: 'AbortError' });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }));

    // The boundary settling after the abort must not write its template or
    // report a second error; the fallback shell is what the client keeps.
    content.resolve(h('span', {}, 'late-content'));
    await tick(15);
    expect(chunks.join('')).not.toContain('late-content');
    expect(chunks.join('')).not.toContain('data-okjs-boundary-content');
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('phase3 hydration parity', () => {
  it('skips comment nodes instead of indexing them as children', () => {
    document.body.innerHTML = '<div><!--server--><span>A</span><!--separator-->tail<!--trailing--></div>';
    const first = hydrate(document.body.firstElementChild!,
      h('div', {}, h('span', {}, 'A'), 'tail'));
    expect(first.mismatches).toEqual([]);
    first.dispose();

    // A comment splitting one logical text node is not a mismatch either.
    document.body.innerHTML = '<p>Hello<!-- -->world</p>';
    const second = hydrate(document.body.firstElementChild!, h('p', {}, 'Helloworld'));
    expect(second.mismatches).toEqual([]);
    second.dispose();

    // Skipping comments must not hide a real mismatch behind one.
    document.body.innerHTML = '<div><!--server--><span>A</span></div>';
    const third = hydrate(document.body.firstElementChild!,
      h('div', {}, h('span', {}, 'B')));
    expect(third.mismatches).toEqual([
      expect.objectContaining({ kind: 'text', expected: 'B', actual: 'A' }),
    ]);
    third.dispose();
  });

  it('keeps a shared object ref until the last live hydration is disposed', () => {
    document.body.innerHTML = '<button>Go</button>';
    const root = document.body.firstElementChild as HTMLButtonElement;
    const clicks = jest.fn();
    const ref: { current?: Element | null } = {};
    const tree = h('button', { ref, onClick: clicks }, 'Go');

    const first = hydrate(root, tree);
    const second = hydrate(root, tree);
    expect(ref.current).toBe(root);
    root.click();
    expect(clicks).toHaveBeenCalledTimes(1);

    first.dispose();
    expect(ref.current).toBe(root);
    root.click();
    expect(clicks).toHaveBeenCalledTimes(2);

    second.dispose();
    expect(ref.current).toBeNull();
    root.click();
    expect(clicks).toHaveBeenCalledTimes(2);
  });

  it('keeps a shared callback ref until the last live hydration is disposed', () => {
    document.body.innerHTML = '<button>Go</button>';
    const root = document.body.firstElementChild as HTMLButtonElement;
    const callbackRef = jest.fn();
    const tree = h('button', { ref: callbackRef }, 'Go');

    const first = hydrate(root, tree);
    const second = hydrate(root, tree);
    expect(callbackRef).toHaveBeenCalledTimes(2);
    expect(callbackRef).toHaveBeenLastCalledWith(root);

    first.dispose();
    expect(callbackRef).toHaveBeenCalledTimes(2);

    second.dispose();
    expect(callbackRef).toHaveBeenCalledTimes(3);
    expect(callbackRef).toHaveBeenLastCalledWith(null);
  });

  it('does not clear a ref that a later hydration moved to another element', () => {
    document.body.innerHTML = '<button id="a">A</button><button id="b">B</button>';
    const ref: { current?: Element | null } = {};
    const first = hydrate(document.querySelector('#a')!, h('button', { id: 'a', ref }, 'A'));
    const second = hydrate(document.querySelector('#b')!, h('button', { id: 'b', ref }, 'B'));
    expect(ref.current).toBe(document.querySelector('#b'));

    first.dispose();
    expect(ref.current).toBe(document.querySelector('#b'));

    second.dispose();
    expect(ref.current).toBeNull();
  });
});

describe('phase3 duplicate attribute aliases', () => {
  it('emits one attribute per resolved name, last prop wins', () => {
    const label = renderToString(h('label', {
      for: 'first-field',
      htmlFor: 'second-field',
      class: 'first-class',
      className: 'second-class',
      id: 'label',
    }, 'Name'));
    expect(label.html).toBe('<label for="second-field" class="second-class" id="label">Name</label>');
    expect(label.html.match(/class=/g)).toHaveLength(1);
    expect(label.html.match(/for=/g)).toHaveLength(1);

    // Order decides, not which alias spelling was used.
    expect(renderToString(h('div', { className: 'alias', class: 'plain' }, 'x')).html)
      .toBe('<div class="plain">x</div>');
    expect(renderToString(h('div', { tabIndex: 1, tabindex: 2 }, 'x')).html)
      .toBe('<div tabindex="2">x</div>');

    // A trailing null/false/unsafe alias removes the attribute rather than
    // reviving the earlier one.
    expect(renderToString(h('div', { class: 'kept?', className: null }, 'x')).html)
      .toBe('<div>x</div>');
    expect(renderToString(h('a', { href: '/safe', HREF: 'javascript:alert(1)' }, 'x')).html)
      .toBe('<a>x</a>');
    expect(renderToString(h('a', { HREF: 'javascript:alert(1)', href: '/safe' }, 'x')).html)
      .toBe('<a href="/safe">x</a>');
  });

  it('hydrates its own duplicate-alias SSR output with no mismatches', () => {
    const tree = h('div', {},
      h('label', { for: 'old-field', htmlFor: 'field', class: 'old', className: 'new' }, 'Name'),
      h('input', { id: 'field', type: 'text' }));
    document.body.innerHTML = renderToString(tree).html;

    const result = hydrate(document.body.firstElementChild!, tree);
    expect(result.mismatches).toEqual([]);
    result.dispose();
  });
});

describe('phase3 withCache consistency', () => {
  it('returns the same VNode shape on a hit as on the first call', () => {
    const renderFn = jest.fn(() => h('div', { className: 'card' }, 'cached'));

    const first = withCache('phase3-cache-vnode', renderFn);
    const second = withCache('phase3-cache-vnode', renderFn);

    expect(renderFn).toHaveBeenCalledTimes(1);
    expect(typeof first).toBe('object');
    expect(second).toBe(first);
    expect(renderToString(second).html).toBe('<div class="card">cached</div>');
  });

  it('returns the same string on a hit instead of escaped HTML', () => {
    const renderFn = jest.fn(() => 'a<b');

    expect(withCache('phase3-cache-string', renderFn)).toBe('a<b');
    expect(withCache('phase3-cache-string', renderFn)).toBe('a<b');
    expect(renderFn).toHaveBeenCalledTimes(1);
  });

  it('re-runs renderFn once the TTL has expired', () => {
    const renderFn = jest.fn(() => h('div', {}, 'fresh'));

    const first = withCache('phase3-cache-ttl', renderFn, 0);
    const second = withCache('phase3-cache-ttl', renderFn, 0);

    expect(renderFn).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
    expect(renderToString(second).html).toBe('<div>fresh</div>');
  });

  it('fails fast on an unrenderable tree instead of caching it', () => {
    const renderFn = jest.fn(() => h(async () => h('div', {}, 'late')));

    expect(() => withCache('phase3-cache-async', renderFn)).toThrow(/StreamingRenderer/);
    expect(() => withCache('phase3-cache-async', renderFn)).toThrow(/StreamingRenderer/);
    expect(renderFn).toHaveBeenCalledTimes(2);
  });
});
