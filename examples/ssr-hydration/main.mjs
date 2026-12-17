// M4 SSR + hydration example.
//
// Server (Node, after `npm run build`):
//   node examples/ssr-hydration/main.mjs
// prints a full document rendered with a per-request SSR context.
//
// Client: import { hydratePage } from this module in the browser bundle and
// call it with the server-rendered #app element. Mismatches are reported via
// onMismatch instead of silently rewriting the server DOM.
import {
  addScript,
  addStyle,
  createSSRContext,
  h,
  hydrate,
  renderToString,
  setMeta,
} from '../../dist/onekit.esm.js';

function App(props) {
  return h('main', { id: 'app' },
    h('h1', {}, props.title),
    h('fragment', {},
      h('p', {}, 'Rendered on the server, hydrated on the client.'),
      h('button', {
        disabled: props.disabled,
        onClick: props.onClick,
      }, 'Count: ', String(props.count)),
    ),
    h('ul', {}, props.items.map(item => h('li', { key: item }, item))),
  );
}

export function renderPage() {
  // One context per request: head/meta/styles/scripts never leak across renders.
  const context = createSSRContext();
  setMeta(context, 'description', 'OneKit SSR hydration example');
  addStyle(context, '.app > h1 { color: navy; }');
  addScript(context, '/app.js');

  const { html } = renderToString(
    h('html', { lang: 'en' },
      h('head', {}, h('title', {}, 'OneKit SSR')),
      h('body', { className: 'app' },
        h(App, { title: 'Hello & welcome', count: 0, disabled: false, items: ['a', 'b'] }))),
    context,
  );
  return html;
}

export function hydratePage(root) {
  let count = 0;
  return hydrate(root, h(App, {
    title: 'Hello & welcome',
    count,
    disabled: false,
    items: ['a', 'b'],
    onClick: () => { count += 1; },
  }), {
    // Diagnostics only: hydration never rewrites server DOM to hide a mismatch.
    onMismatch: mismatch => console.warn('[hydration]', mismatch.path, mismatch.kind,
      'expected', mismatch.expected, 'got', mismatch.actual),
    reportUnexpectedAttributes: false,
    maxMismatches: 20,
  });
}

if (typeof document === 'undefined') {
  console.log(renderPage());
}
