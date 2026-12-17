import { TransformStream } from 'node:stream/web';
import {
  addScript,
  addStyle,
  addToBody,
  addToHead,
  component,
  createSSRContext,
  createStreamingBoundary,
  h,
  hydrate,
  preloadModule,
  render,
  renderToString,
  setMeta,
  StreamingRenderer,
} from '../src/index';
import type { VNode } from '../src/modules/vdom';

(globalThis as typeof globalThis & { TransformStream?: typeof TransformStream }).TransformStream = TransformStream;

async function streamToString(renderer: StreamingRenderer, vnode: unknown, options?: Parameters<StreamingRenderer['renderToStream']>[1]): Promise<string> {
  const stream = await renderer.renderToStream(vnode as never, options);
  const reader = stream.getReader();
  let html = '';
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    html += result.value;
  }
  return html;
}

/** Render on the "server", parse the HTML like a browser, then hydrate the same tree. */
function serverRoot(vnode: VNode): Element {
  const { html } = renderToString(vnode);
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
}

describe('SSR/client parity', () => {
  it('hydrates its own SSR output with no mismatches: text, attributes, booleans, style, keyed nodes', () => {
    const clicks = jest.fn();
    const tree = h('section', { className: 'card', 'data-id': 'a"b', 'aria-label': 'A & B', tabIndex: 0 },
      h('h2', {}, 'Tom & "Jerry" <3'),
      h('p', {}, 'Hello ', 'world', ''),
      h('label', { htmlFor: 'agree' }, 'Agree'),
      h('input', { id: 'agree', type: 'checkbox', checked: true, disabled: false }),
      h('button', { disabled: true, draggable: true, 'aria-expanded': true, onClick: clicks }, 'Go'),
      h('div', { style: { backgroundColor: 'red', fontSize: '12px', '--accent': 'blue' } }, 'styled'),
      h('ul', {}, [
        h('li', { key: 'a' }, 'A'),
        h('li', { key: 'b' }, 'B'),
      ]),
    );

    const root = serverRoot(tree);
    const result = hydrate(root, tree);

    expect(result.mismatches).toEqual([]);
    // The button is disabled, so dispatch directly instead of click().
    root.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toHaveBeenCalledTimes(1);
    result.dispose();
    root.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it('drops unsafe URLs and dangerous style declarations identically on server and hydration', () => {
    const tree = h('div', {},
      h('a', { href: 'javascript:alert(1)' }, 'link'),
      h('p', { style: 'color:red;background:url(javascript:alert(1))' }, 'text'),
      h('p', { style: { backgroundImage: 'url(javascript:alert(1))', color: 'green' } }, 'more'),
    );

    const { html } = renderToString(tree);
    expect(html).not.toContain('javascript:');
    expect(html).toContain('color:red');
    expect(html).toContain('color:green');

    const root = serverRoot(tree);
    expect(hydrate(root, tree).mismatches).toEqual([]);
  });

  it('hydrates nested fragments and nested components (element, fragment, and text results)', () => {
    const Badge = (props: Record<string, unknown>) => h('strong', { className: 'badge' }, String(props.label));
    const Pair = () => h('fragment', {}, h('span', {}, 'A'), h(Badge, { label: 'B' }));
    const Label = () => 'plain text';
    const tree = h('div', {},
      h('fragment', {}, h('span', {}, 'x'), h('span', {}, 'y')),
      h(Pair, {}),
      h('p', {}, h(Label, {})),
    );

    const root = serverRoot(tree);
    const before = root.outerHTML;
    const result = hydrate(root, tree);

    expect(result.mismatches).toEqual([]);
    expect(root.outerHTML).toBe(before);
    result.dispose();
  });

  it('preserves SVG camelCase attributes through SSR and hydration', () => {
    const tree = h('svg', { viewBox: '0 0 10 10', preserveAspectRatio: 'xMidYMid' },
      h('circle', { cx: 5, cy: 5, r: 4 }));
    const { html } = renderToString(tree);
    expect(html).toContain('viewBox="0 0 10 10"');

    const root = serverRoot(tree);
    expect(hydrate(root, tree).mismatches).toEqual([]);
  });

  it('keeps raw-text style/script children intact but neutralizes closing tags', () => {
    const tree = h('div', {},
      h('style', {}, '.a > .b { color: red; }'),
      h('script', {}, 'if (a < b) { go(); }'),
    );
    const { html } = renderToString(tree);
    expect(html).toContain('.a > .b { color: red; }');
    expect(html).toContain('if (a < b) { go(); }');

    const hostile = renderToString(h('style', {}, '</style><script>alert(1)</script>')).html;
    expect(hostile).not.toContain('</style><script>');
    expect(hostile.match(/<\/style>/g)).toHaveLength(1);

    const root = serverRoot(tree);
    expect(hydrate(root, tree).mismatches).toEqual([]);
  });

  it('client render applies camelCase object styles and non-boolean true props like SSR', () => {
    const element = render(h('div', {
      draggable: true,
      style: { backgroundColor: 'red', fontSize: '12px' },
    }, 'x')) as HTMLElement;

    expect(element.getAttribute('draggable')).toBe('true');
    expect(element.style.backgroundColor).toBe('red');
    expect(element.style.fontSize).toBe('12px');
    expect(renderToString(h('div', { draggable: true }, 'x')).html).toContain('draggable="true"');
  });

  it('does not render children into void elements on either side', () => {
    const tree = h('div', {}, h('img', { src: '/x.png', alt: 'x' }, 'ignored'));
    expect(renderToString(tree).html).toBe('<div><img src="/x.png" alt="x"></div>');
    const root = serverRoot(tree);
    expect(hydrate(root, tree).mismatches).toEqual([]);
    const client = render(tree) as HTMLElement;
    expect(client.innerHTML).toBe('<img src="/x.png" alt="x">');
  });
});

describe('hydration mismatch diagnostics', () => {
  it('reports keyed-node mismatches with the key and does not mutate server DOM', () => {
    document.body.innerHTML = '<ul><li>A</li><li>B</li></ul>';
    const root = document.body.firstElementChild!;
    const before = root.outerHTML;
    const onMismatch = jest.fn();

    const result = hydrate(root, h('ul', {}, [
      h('li', { key: 'b' }, 'B'),
      h('li', { key: 'a' }, 'A'),
    ]), { onMismatch });

    expect(result.hasMismatch).toBe(true);
    expect(result.mismatches).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'text', expected: 'B', actual: 'A', key: 'b' }),
      expect.objectContaining({ kind: 'text', expected: 'A', actual: 'B', key: 'a' }),
    ]));
    expect(onMismatch).toHaveBeenCalledTimes(result.mismatches.length);
    expect(root.outerHTML).toBe(before);
    result.dispose();
  });

  it('treats boolean attribute spellings and style formatting/order as equivalent', () => {
    document.body.innerHTML = '<button disabled="disabled" style="font-size: 12px; color: red;">Go</button>';
    const root = document.body.firstElementChild!;

    const result = hydrate(root, h('button', {
      disabled: true,
      style: { color: 'red', fontSize: '12px' },
    }, 'Go'));

    expect(result.mismatches).toEqual([]);
    result.dispose();
  });

  it('only reports unexpected server attributes when strict diagnostics are opted into', () => {
    document.body.innerHTML = '<div id="app" class="server" data-extra="1">x</div>';
    const root = document.body.firstElementChild!;

    expect(hydrate(root, h('div', { id: 'app', className: 'server' }, 'x')).mismatches).toEqual([]);

    const strict = hydrate(root, h('div', { id: 'app', className: 'server' }, 'x'), {
      reportUnexpectedAttributes: true,
    });
    expect(strict.mismatches).toEqual([
      expect.objectContaining({ kind: 'attribute', path: 'root[data-extra]', expected: 'missing', actual: '1' }),
    ]);
    strict.dispose();
  });

  it('caps collected mismatches with maxMismatches while still attaching events', () => {
    document.body.innerHTML = '<div><span>1</span><span>2</span><span>3</span></div>';
    const root = document.body.firstElementChild!;
    const clicks = jest.fn();

    const result = hydrate(root, h('div', { onClick: clicks }, [
      h('span', {}, 'a'), h('span', {}, 'b'), h('span', {}, 'c'),
    ]), { maxMismatches: 2 });

    expect(result.mismatches).toHaveLength(2);
    expect(result.truncated).toBe(true);
    root.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toHaveBeenCalledTimes(1);
    result.dispose();
  });

  it('attaches case-insensitive event props like the client renderer', () => {
    document.body.innerHTML = '<button>Go</button>';
    const root = document.body.firstElementChild as HTMLButtonElement;
    const clicks = jest.fn();

    const result = hydrate(root, h('button', { ONCLICK: clicks }, 'Go'));
    root.click();
    expect(clicks).toHaveBeenCalledTimes(1);
    result.dispose();
    root.click();
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it('cleans up listeners and refs when the hydration walk throws', () => {
    document.body.innerHTML = '<div><button>Go</button><span>x</span></div>';
    const root = document.body.firstElementChild!;
    const clicks = jest.fn();
    const Boom = () => { throw new Error('boom'); };

    expect(() => hydrate(root, h('div', {},
      h('button', { onClick: clicks }, 'Go'),
      h(Boom, {}),
    ))).toThrow('boom');

    (root.querySelector('button') as HTMLButtonElement).click();
    expect(clicks).not.toHaveBeenCalled();
  });

  it('keeps a shared handler attached until the last hydration disposing it', () => {
    document.body.innerHTML = '<button>Go</button>';
    const root = document.body.firstElementChild as HTMLButtonElement;
    const clicks = jest.fn();
    const tree = h('button', { onClick: clicks }, 'Go');

    const first = hydrate(root, tree);
    const second = hydrate(root, tree);
    root.click();
    expect(clicks).toHaveBeenCalledTimes(1);

    first.dispose();
    root.click();
    expect(clicks).toHaveBeenCalledTimes(2);

    second.dispose();
    root.click();
    expect(clicks).toHaveBeenCalledTimes(2);
  });

  it('binds nested stateful components during hydration', () => {
    const NestedCounter = component({
      name: 'NestedHydratedCounter',
      data: () => ({ count: 5 }),
      template: '<article><span>{{count}}</span></article>',
    });
    const tree = h('main', {}, h('h1', {}, 'Title'), h(NestedCounter, {}));

    const root = serverRoot(tree);
    const result = hydrate(root, tree);

    expect(result.mismatches).toEqual([]);
    const article = root.querySelector('article') as HTMLElement & { _componentInstance?: unknown };
    expect(article._componentInstance).toBeDefined();
    result.dispose();
    expect(article._componentInstance).toBeUndefined();
  });

  it('rejects invalid maxMismatches values', () => {
    document.body.innerHTML = '<div>x</div>';
    const root = document.body.firstElementChild!;
    expect(() => hydrate(root, h('div', {}, 'x'), { maxMismatches: -1 })).toThrow(RangeError);
    expect(() => hydrate(root, h('div', {}, 'x'), { maxMismatches: 1.5 })).toThrow(RangeError);
  });
});

describe('SSR context, head/body output, and isolation', () => {
  it('renders context styles into head and scripts/body content into body', () => {
    const context = createSSRContext();
    addToHead(context, '<title>Page</title>');
    setMeta(context, 'description', 'Desc');
    addStyle(context, '.a > .b { color: red; }');
    addToBody(context, '<div id="portal"></div>');
    addScript(context, '/app.js');

    const { html } = renderToString(
      h('html', {}, h('head'), h('body', {}, h('main', {}, 'app'))),
      context,
    );

    expect(html).toContain('<title>Page</title>');
    expect(html).toContain('<meta name="description" content="Desc">');
    expect(html).toContain('<style>.a > .b { color: red; }</style>');
    expect(html.indexOf('<style>')).toBeLessThan(html.indexOf('</head>'));
    expect(html).toContain('<div id="portal"></div>');
    expect(html).toContain('<script src="/app.js"></script>');
    expect(html.indexOf('<script src="/app.js">')).toBeGreaterThan(html.indexOf('<main>app</main>'));
  });

  it('synthesizes head/body for context content and merges duplicate head/body children', () => {
    const context = createSSRContext();
    addToHead(context, '<title>T</title>');
    addToBody(context, '<footer>F</footer>');

    const { html } = renderToString(h('html', {}, h('main', {}, 'app')), context);
    expect(html).toContain('<head><title>T</title></head>');
    expect(html).toContain('<body><main>app</main><footer>F</footer></body>');

    const merged = renderToString(h('html', {},
      h('head', {}, h('title', {}, 'One')),
      h('head', {}, h('meta', { name: 'x', content: 'y' })),
      h('body', {}, 'first'),
      h('body', {}, 'second'),
    )).html;
    expect(merged).toContain('<title>One</title>');
    expect(merged).toContain('name="x"');
    expect(merged).toContain('first');
    expect(merged).toContain('second');
  });

  it('does not share context arrays/meta between input, result, and later renders', () => {
    const context = createSSRContext();
    addToHead(context, '<title>One</title>');
    setMeta(context, 'description', 'd');

    const first = renderToString(h('html', {}, h('head'), h('body', {}, 'a')), context);
    first.context.head!.push('<title>Injected</title>');
    first.context.meta!.description = 'mutated';

    expect(context.head).toEqual(['<title>One</title>']);
    expect(context.meta).toEqual({ description: 'd' });

    const second = renderToString(h('html', {}, h('head'), h('body', {}, 'b')), context);
    expect(second.html).toContain('<title>One</title>');
    expect(second.html).not.toContain('Injected');
    expect(second.html.match(/<title>/g)).toHaveLength(1);
  });

  it('rejects unsafe script/preload URLs and neutralizes style breakouts', () => {
    const context = createSSRContext();
    addScript(context, 'javascript:alert(1)');
    addStyle(context, '</style><script>alert(1)</script>');
    const { html } = renderToString(h('html', {}, h('head'), h('body', {}, 'x')), context);

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('</style><script>');
    expect(preloadModule('javascript:alert(1)')).toBe('');
    expect(preloadModule('/app.js')).toContain('href="/app.js"');
  });
});

describe('async SSR contracts', () => {
  it('fails renderToString async components with a clear streaming hint', () => {
    const Async = async () => h('div', {}, 'late');
    expect(() => renderToString(h(Async, {}))).toThrow(/StreamingRenderer/);
  });

  it('streams a full document with context head/body and exactly one doctype', async () => {
    const context = createSSRContext();
    addToHead(context, '<title>Streamed</title>');
    addStyle(context, '.x { color: blue; }');
    addScript(context, '/app.js');
    const renderer = new StreamingRenderer(context);

    const html = await streamToString(renderer,
      h('html', {}, h('head'), h('body', {}, h('main', {}, 'app'))));

    expect(html.match(/<!DOCTYPE html>/g)).toHaveLength(1);
    expect(html).toContain('<title>Streamed</title>');
    expect(html).toContain('<style>.x { color: blue; }</style>');
    expect(html).toContain('<script src="/app.js"></script>');
    expect(renderer.getContext().head).toEqual(['<title>Streamed</title>']);
    renderer.getContext().head!.push('<title>Mutated</title>');
    expect(context.head).toEqual(['<title>Streamed</title>']);
  });

  it('streams fragments without a doctype and stateful components like sync SSR', async () => {
    const StreamCounter = component({
      name: 'StreamParityCounter',
      data: () => ({ count: 3 }),
      template: '<article><span>{{count}}</span></article>',
    });

    const html = await streamToString(new StreamingRenderer(),
      h('fragment', {}, h('p', {}, 'before'), h(StreamCounter, {})));

    expect(html).not.toContain('<!DOCTYPE');
    expect(html).toContain('<p>before</p>');
    expect(html).toContain('<article><span>3</span></article>');
    expect(renderToString(h(StreamCounter, {})).html).toContain('<article><span>3</span></article>');
  });

  it('emits nested streaming boundary content instead of dropping it', async () => {
    const html = await streamToString(new StreamingRenderer(), h('main', {},
      createStreamingBoundary(
        Promise.resolve(h('section', {},
          createStreamingBoundary(
            Promise.resolve(h('span', {}, 'inner-ready')),
            h('span', {}, 'inner-loading'),
            { id: 'inner' },
          ))),
        h('span', {}, 'outer-loading'),
        { id: 'outer' },
      )));

    expect(html).toContain('outer-loading');
    expect(html).toContain('inner-loading');
    expect(html).toContain('inner-ready');
    expect(html).toContain('data-okjs-boundary-content="inner"');
  });

  it('keeps concurrent streaming renders isolated per renderer context', async () => {
    const make = (label: string, delay: number) => {
      const context = createSSRContext();
      addToHead(context, `<title>${label}</title>`);
      return streamToString(new StreamingRenderer(context),
        h('html', {}, h('head'), h('body', {},
          h(async () => {
            await new Promise(resolve => setTimeout(resolve, delay));
            return h('main', {}, label);
          }))));
    };

    const [a, b] = await Promise.all([make('Alpha', 10), make('Beta', 0)]);
    expect(a).toContain('<title>Alpha</title>');
    expect(a).toContain('<main>Alpha</main>');
    expect(a).not.toContain('Beta');
    expect(b).toContain('<title>Beta</title>');
    expect(b).toContain('<main>Beta</main>');
    expect(b).not.toContain('Alpha');
  });
});
