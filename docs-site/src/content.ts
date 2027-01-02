// Documentation content for the OneKit JS docs site.
// Every API name and example here is taken from the repository docs
// (docs/GETTING_STARTED.md, docs/V3_USAGE.md, docs/FRAMEWORK_GUIDE.md,
// docs/POSITIONING.md, docs/V3_OFFICIAL_INTEGRATIONS.md,
// docs/V3_PRERENDER_SSG.md, docs/API_REFERENCE.md) and src/ exports of
// getonekit@3.2.1 — no invented APIs.

export type Block =
  | { kind: 'h2'; id: string; text: string }
  | { kind: 'h3'; id: string; text: string }
  | { kind: 'p'; html: string }
  | { kind: 'list'; items: string[]; ordered?: boolean }
  | { kind: 'code'; lang: string; title?: string; code: string }
  | { kind: 'callout'; tone: 'note' | 'warn' | 'tip'; title: string; html: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'playground'; id: 'counter' | 'todo' | 'cart' | 'form' | 'query'; title: string; blurb: string }
  | { kind: 'cards'; cards: { title: string; html: string; href: string }[] };

export interface Page {
  /** Route path, e.g. "/reactive" (history routing) */
  path: string;
  title: string;
  section: string;
  description: string;
  keywords: string;
  blocks: Block[];
}

const h2 = (id: string, text: string): Block => ({ kind: 'h2', id, text });
const h3 = (id: string, text: string): Block => ({ kind: 'h3', id, text });
const p = (html: string): Block => ({ kind: 'p', html });
const list = (items: string[], ordered = false): Block => ({ kind: 'list', items, ordered });
const code = (lang: string, text: string, title?: string): Block => ({ kind: 'code', lang, title, code: text.trim() });
const note = (title: string, html: string): Block => ({ kind: 'callout', tone: 'note', title, html });
const warn = (title: string, html: string): Block => ({ kind: 'callout', tone: 'warn', title, html });
const tip = (title: string, html: string): Block => ({ kind: 'callout', tone: 'tip', title, html });
const table = (head: string[], rows: string[][]): Block => ({ kind: 'table', head, rows });
const play = (id: 'counter' | 'todo' | 'cart' | 'form' | 'query', title: string, blurb: string): Block => ({ kind: 'playground', id, title, blurb });

export const SECTIONS = ['Get Started', 'Core Concepts', 'Data & Forms', 'Server', 'Reference'] as const;

export const PAGES: Page[] = [
  {
    path: '/',
    title: 'Introduction',
    section: 'Get Started',
    description: 'OneKit JS is a TypeScript-first reactive UI runtime — router, store, query and forms in one package, with SSR and deployment adapters labelled Experimental.',
    keywords: 'onekit introduction overview framework reactive typescript getonekit',
    blocks: [
      p('<strong>OneKit JS</strong> is a TypeScript-first reactive UI runtime with router, store, QueryClient, forms and security helpers in <strong>one package</strong> with granular entrypoints, plus a Fetch-compatible server API. SSR string rendering has a Stable baseline; streaming SSR, prerender/SSG, ISR, RSC-style records and edge/deployment adapters are <strong>Experimental</strong>. There is no React, Vue or Svelte dependency underneath, and it is not a drop-in React, Next.js or NestJS replacement.'),
      p('You can start with a single <code>reactive</code> object and grow into component-, route- and server-based projects without adopting a large runtime or a prescribed architecture. This documentation site is itself built with OneKit + Tailwind CSS — the counter below, the routing, the search and the theme toggle are all live OneKit state.'),
      code('bash', 'npm i getonekit', 'Install'),
      play('counter', 'Live: reactive counter', 'Powered by <code>reactive()</code> + <code>effect()</code> from <code>getonekit/reactive</code>, running on this page right now.'),
      h2('what-is-included', 'What is included'),
      table(['Area', 'What you get', 'Entrypoint'], [
        ['Reactivity', '<code>reactive</code>, <code>effect</code>, <code>computed</code>, <code>watch</code>, <code>batch</code>, <code>nextTick</code>', '<code>getonekit/reactive</code>'],
        ['Components', '<code>defineComponent</code>, <code>register</code>, <code>create</code>, <code>mount</code>, lifecycle hooks, props validation', '<code>getonekit/components</code>'],
        ['Templates & JSX', 'Interpolation, <code>ok-if</code>/<code>ok-for</code>/<code>ok-model</code> directives, <code>.okjs</code> SFCs, automatic JSX runtime, VDOM <code>h()</code>', '<code>getonekit/template</code>, <code>getonekit/jsx</code>'],
        ['Router', 'History/hash/memory modes, params, guards, async loaders, nested layouts, file routes', '<code>getonekit/router</code>'],
        ['Store', '<code>defineStore</code> with state, getters, actions, <code>$patch</code>/<code>$reset</code>/<code>$subscribe</code>', '<code>getonekit/store</code>'],
        ['Data fetching', '<code>QueryClient</code>: dedupe, stale-time, tags, opt-in eviction and serial mutation queue', '<code>getonekit/query</code>'],
        ['Forms', '<code>createForm</code>: typed values, touched state, sync/async validation, guarded submit', '<code>getonekit/forms</code>'],
        ['Server', 'Fetch-compatible <code>createApi()</code>, SSR, streaming, prerender/SSG, ISR, edge adapters', '<code>getonekit/ssr</code>, <code>getonekit/prerender</code>, <code>getonekit/isr</code>, <code>getonekit/edge</code>'],
        ['Tooling', 'CLI (<code>create</code>/<code>dev</code>/<code>build</code>/<code>preview</code>/<code>test</code>), Vite plugin, testing helpers', '<code>getonekit/vite</code>, <code>getonekit/testing</code>'],
      ]),
      p('The package exposes <strong>27 public entrypoints</strong> (the root plus 26 feature subpaths) with <strong>950 documented exports</strong>. Import from the root for normal applications, or from a subpath when you want the intent — and the tree-shaking boundary — to be explicit. See the <a href="/api">API reference overview</a>.'),
      h2('design-principles', 'Design principles'),
      list([
        '<strong>Progressive adoption.</strong> Add OneKit to one widget, or build the whole app — frontend and Fetch-compatible backend — with it.',
        '<strong>Auto-tracked reactivity.</strong> Proxy-based, like Vue: no dependency arrays, no memo/callback bookkeeping. DOM, events and cleanup stay transparent.',
        '<strong>All-in-one, still granular.</strong> Router, store, query, forms and security helpers ship in the package, but each has its own entrypoint so unused code tree-shakes away.',
        '<strong>Honest stability labels.</strong> The core is Stable; streaming SSR, prerender/SSG, ISR, file-route composition, RSC-style records and edge adapters are labelled Experimental. See <a href="/positioning">Positioning</a> for the gaps, stated plainly.',
        '<strong>Myanmar-first learning path.</strong> OneKit ships with Myanmar documentation and a course ladder (AtuThin + Mm Code) that global frameworks do not have.',
      ]),
      h2('requirements', 'Requirements'),
      p('Node.js floor is split: the library and CLI need <strong>&gt;= 20.19</strong> (<code>engines: &gt;=20.19</code>), while generated starter projects use Vite 7 and declare <code>engines: ^20.19.0 || &gt;=22.12.0</code> — so starter development/build needs Node 20.19+ on the 20 line, or 22.12+ (Node 18/21 and 22.0–22.11 are not supported for the starter toolchain). TypeScript declarations ship in the package — no separate <code>@types</code> package is needed. OneKit is MIT licensed.'),
      tip('New here?', 'Follow <a href="/installation">Installation</a>, the <a href="/quick-start">Quick Start</a>, then the <a href="/recommended-path">Recommended Path</a> — the minimal API set and default workflow, with Stable vs Experimental labels.'),
    ],
  },
  {
    path: '/installation',
    title: 'Installation',
    section: 'Get Started',
    description: 'Install getonekit from npm, scaffold a new app with the creator, or load the browser build from a CDN.',
    keywords: 'install npm getonekit create-onekit cdn unpkg setup node',
    blocks: [
      h2('existing-project', 'Add to an existing project'),
      code('bash', 'npm i getonekit'),
      p('Import only the features you use. The root entrypoint is tree-shakeable, and feature subpaths make the boundary explicit:'),
      code('ts', `import { reactive, effect, defineComponent, mount } from 'getonekit';
import { defineStore } from 'getonekit/store';
import { renderToString } from 'getonekit/ssr';`),
      h2('new-project', 'Create a new project'),
      p('The official creator scaffolds a Vite + TypeScript starter (use <code>--javascript</code> or <code>--template js</code> for JavaScript):'),
      code('bash', `npx @zepalang/create-onekit my-app
cd my-app
npm install
npm run dev`),
      p('The CLI is also included in the <code>getonekit</code> package itself. Its executable is named <code>onekit</code>, so with <code>npx</code> use the explicit package form:'),
      code('bash', `# Equivalent ways to scaffold:
npx --yes --package=getonekit onekit create my-app

# Or install the CLI globally:
npm install --global getonekit
onekit create my-app`),
      warn('Why not npx onekit?', '<code>npx onekit create my-app</code> searches for a package named <code>onekit</code>, not the <code>onekit</code> binary shipped by <code>getonekit</code>, and may fail with <em>could not determine executable to run</em>. Use <code>npx @zepalang/create-onekit</code> or the <code>--package=getonekit</code> form above.'),
      h2('cdn', 'Browser CDN build'),
      p('For a quick experiment without a bundler, load the browser build — it exposes a global <code>OneKit</code>:'),
      code('html', `<script src="https://unpkg.com/getonekit/dist/onekit.js"></script>
<script>
  const state = OneKit.reactive({ count: 0 });
  OneKit.effect(() => {
    document.querySelector('#app').textContent = String(state.count);
  });
</script>`),
      p('The renderer filters user-controlled URL/event/style values by policy, but never pass untrusted input to raw-markup helpers.'),
      h2('bundle-size', 'Bundle size, honestly'),
      p('The full root bundle is not small: <code>dist/onekit.esm.min.js</code> is about 188 KB (~58 KB gzip). ESM consumers get per-module output with a truthful <code>sideEffects</code> allowlist, so tree-shaking works — importing only <code>{ reactive, effect }</code> measures roughly <strong>4.0 KB minified / 1.7 KB gzip</strong> (Rollup). Prefer subpath imports such as <code>getonekit/reactive</code> in size-sensitive code.'),
      p('Install footprint, measured: a clean <code>npm i getonekit</code> installs <strong>2 packages, ~12 MB</strong> of <code>node_modules</code> (from 3.2.2; Rollup + TypeScript for CLI library builds are optional peers). The runtime bundle is tree-shaken: reactive-only imports measure <strong>~4 KB minified</strong>.'),
      h2('version', 'Version'),
      p('This documentation covers <strong>getonekit 3.2.1</strong>. Pin the exact version you tested. Release notes are on the <a href="/changelog">Changelog</a> page.'),
    ],
  },
  {
    path: '/quick-start',
    title: 'Quick Start',
    section: 'Get Started',
    description: 'Build your first OneKit app: reactive state, a component, and a store-backed todo list.',
    keywords: 'quick start tutorial counter todo first app createApp state derive',
    blocks: [
      h2('scaffold', '1. Scaffold and run'),
      code('bash', `npx @zepalang/create-onekit my-app
cd my-app
npm install
npm run dev`),
      p('The generated project is a Vite app — OneKit needs no global runtime and no custom compiler. A typical shape:'),
      code('text', `my-app/
├── index.html
├── src/
│   ├── main.ts
│   ├── components/
│   ├── stores/
│   └── styles.css
├── package.json
└── vite.config.ts`),
      h2('first-reactive-ui', '2. Your first reactive UI'),
      p('The smallest useful OneKit program is a reactive object plus an effect. <code>reactive()</code> wraps the object in a Proxy; <code>effect()</code> re-runs whenever a property it read changes:'),
      code('ts', `import { reactive, effect } from 'getonekit';

const state = reactive({ count: 0 });
const app = document.querySelector<HTMLButtonElement>('#counter')!;

effect(() => {
  app.textContent = 'Count: ' + state.count;
});

app.addEventListener('click', () => {
  state.count += 1;
});`, 'src/main.ts'),
      play('counter', 'Try it live', 'The same pattern, running here: a reactive count, an effect that renders it, and buttons that mutate state.'),
      h2('beginner-api', '3. The beginner-first app API'),
      p('For a new application, the ergonomic layer keeps the concepts small: <code>state()</code> for state (objects become reactive proxies, primitives become explicit <code>.value</code> refs), <code>derive()</code> for derived values, <code>watchEffect()</code> for effects, and <code>createApp()</code> to mount:'),
      code('ts', `import { createApp, state, derive, watchEffect } from 'getonekit';

const todos = state({ items: [] as { id: number; title: string; done: boolean }[] });
const openCount = derive(() => todos.items.filter((todo) => !todo.done).length);

const stopLogging = watchEffect(() => {
  console.log(openCount.value + ' open tasks');
});

const app = createApp({
  setup: () => ({ todos, openCount }),
  template: \`
    <section>
      <p>{{openCount.value}} open tasks</p>
      <ul ok-for="todo in todos.items">
        <li>{{todo.title}}</li>
      </ul>
    </section>
  \`,
});

app.mount('#app');
// Call stopLogging() when the application scope is disposed.`),
      p('The lower-level APIs (<code>reactive</code>, <code>effect</code>, <code>watch</code>, <code>register</code>, <code>create</code>, <code>mount</code>) remain fully supported for advanced applications.'),
      h2('todo', '4. A store-backed todo list'),
      p('Global state lives in a <a href="/store">store</a>. This is the shape of the repository todo example — actions mutate <code>this.$state</code>, and an effect renders from it:'),
      code('ts', `import { defineStore, effect } from 'getonekit';

const todos = defineStore('todos', () => ({
  state: () => ({ items: [] as { id: number; title: string; done: boolean }[] }),
  actions: {
    add(title: unknown) {
      const text = String(title).trim();
      if (text) this.$state.items.push({ id: Date.now(), title: text, done: false });
    },
  },
}));

effect(() => {
  const remaining = todos.$state.items.filter((item) => !item.done).length;
  document.querySelector('#summary')!.textContent = remaining + ' remaining';
});`),
      play('todo', 'Live: todo mini-app', 'A reactive list with a <code>computed()</code> remaining count. Add, toggle and remove items — the summary updates itself.'),
      h2('next-steps', 'Next steps'),
      list([
        '<a href="/recommended-path">Recommended Path</a> — the minimal API set and default workflow from here.',
        '<a href="/reactive">Reactive State</a> — the model underneath everything.',
        '<a href="/components">Components</a> and <a href="/templates">Templates &amp; Directives</a> — structure your UI.',
        '<a href="/router">Router</a>, <a href="/store">Store</a> and <a href="/data-fetching">Data Fetching</a> — grow into a full app.',
      ]),
    ],
  },
  {
    path: '/recommended-path',
    title: 'Recommended Path',
    section: 'Get Started',
    description: 'The minimal OneKit API set and the default workflow: install, create, reactive state, component/template, router with loaders, store, then build and test.',
    keywords: 'recommended path minimal api workflow install create reactive component template router loader loading error store build test stable experimental',
    blocks: [
      p('OneKit has 27 entrypoints and 950 documented exports — you do not need most of them. This page is the opinionated default: a small API set, in the order you would normally adopt it, with each piece labelled <strong>Stable</strong> or <strong>Experimental</strong>. Every example is copied from the existing guides on this site.'),
      h2('minimal-api-set', 'The minimal API set'),
      table(['Step', 'Learn these', 'Label'], [
        ['Reactive state', '<code>reactive</code>, <code>effect</code>, <code>computed</code> (or the beginner layer: <code>state</code>, <code>derive</code>, <code>watchEffect</code>)', '<strong>Stable</strong>'],
        ['Component + template', '<code>createApp</code> with a <code>template</code>, or <code>defineComponent</code> / <code>register</code> / <code>create</code> / <code>mount</code>; <code>{{…}}</code>, <code>ok-if</code>, <code>ok-for</code>, <code>ok-model</code>, <code>ok-on</code>', '<strong>Stable</strong>'],
        ['Router + data', '<code>createRouter</code>, route <code>loader</code>, <code>createRouterView</code>, <code>createLoadingBoundary</code>, <code>createErrorBoundary</code>', '<strong>Stable</strong> baseline'],
        ['Shared state', '<code>defineStore</code> (state, getters, actions, <code>$patch</code>/<code>$reset</code>/<code>$subscribe</code>)', '<strong>Stable</strong>'],
        ['Server data cache', '<code>createQueryClient</code> — only when loaders/direct fetches need dedupe, stale-time or invalidation', '<strong>Stable</strong> baseline'],
        ['Forms', '<code>createForm</code> — only when a form needs typed values and validation', '<strong>Stable</strong>'],
        ['SSR / prerender / ISR / edge', '<code>renderToString</code> + hydration (Stable baseline); streaming, prerender/SSG, ISR, file-route composition, RSC-style records, edge adapters', '<strong>Experimental</strong> — adopt deliberately, see <a href="/ssr">SSR &amp; Prerender</a>'],
      ]),
      p('Import from the root (<code>getonekit</code>) for normal applications; use a subpath (<code>getonekit/reactive</code>, <code>getonekit/router</code>, <code>getonekit/store</code>…) when you want the tree-shaking boundary explicit.'),
      h2('step-1-install-create', '1. Install and create — Stable'),
      p('New app (Vite + TypeScript starter; Node <code>^20.19.0 || &gt;=22.12.0</code> for the starter toolchain, library/CLI <code>&gt;=20.19</code>):'),
      code('bash', `npx @zepalang/create-onekit my-app
cd my-app
npm install
npm run dev`),
      p('Existing project: <code>npm i getonekit</code> and import only what you use. A clean install is 2 packages / ~12 MB of <code>node_modules</code> (from 3.2.2; Rollup + TypeScript are optional peers for CLI library builds); reactive-only runtime code tree-shakes to ~4 KB minified. See <a href="/installation">Installation</a>.'),
      h2('step-2-reactive', '2. Reactive state first — Stable'),
      p('Start with one reactive object and an effect; add <code>computed()</code> for derived values instead of recomputing by hand:'),
      code('ts', `import { reactive, effect } from 'getonekit';

const state = reactive({ count: 0 });
const app = document.querySelector<HTMLButtonElement>('#counter')!;

effect(() => {
  app.textContent = 'Count: ' + state.count;
});

app.addEventListener('click', () => {
  state.count += 1;
});`, 'src/main.ts'),
      h2('step-3-component-template', '3. Component and template — Stable'),
      p('When the UI needs structure, mount one root component with a template. <code>state()</code>/<code>derive()</code> are the beginner layer over the same reactivity:'),
      code('ts', `import { createApp, state, derive, watchEffect } from 'getonekit';

const todos = state({ items: [] as { id: number; title: string; done: boolean }[] });
const openCount = derive(() => todos.items.filter((todo) => !todo.done).length);

const stopLogging = watchEffect(() => {
  console.log(openCount.value + ' open tasks');
});

const app = createApp({
  setup: () => ({ todos, openCount }),
  template: \`
    <section>
      <p>{{openCount.value}} open tasks</p>
      <ul ok-for="todo in todos.items">
        <li>{{todo.title}}</li>
      </ul>
    </section>
  \`,
});

app.mount('#app');
// Call stopLogging() when the application scope is disposed.`),
      p('Split into named components with <code>defineComponent</code>/<code>register</code>/<code>create</code>/<code>mount</code> only when reuse or props demand it — see <a href="/components">Components</a> and <a href="/templates">Templates &amp; Directives</a>.'),
      h2('step-4-router-loader', '4. Router with a loader, loading and error states — Stable baseline'),
      p('Add routing when the app has more than one screen. Load data in the route <code>loader</code> (not in the component), render committed matches with <code>createRouterView()</code>, and track pending/failed loaders with the boundary primitives:'),
      code('ts', `import { createElement, createRouter, createRouterView } from 'getonekit';

const router = createRouter([
  { path: '/', loader: () => ({ title: 'Home' }) },
  { path: '/settings' },
], { mode: 'history' });

const view = createRouterView(router, {
  target: document.querySelector('#app')!,
  render: ({ route, data }) => createElement(
    'main',
    { 'data-route': route.path },
    typeof data === 'object' && data !== null && 'title' in data
      ? String(data.title)
      : route.path,
  ),
});

await router.start();
// Call view.dispose() and router.stop() with the application scope.`),
      code('ts', `import { createErrorBoundary, createLoadingBoundary, createQueryClient } from 'getonekit';
import { createRouter } from 'getonekit/router';

const queries = createQueryClient();
const loading = createLoadingBoundary<unknown>();
const errors = createErrorBoundary({
  fallback: (error, reset) => ({ kind: 'error', message: error.message, reset }),
});

const router = createRouter([
  {
    path: '/reports',
    queryKey: ['reports'],
    queryOptions: { staleTime: 30_000 },
    loader: () => loadReports(),
  },
], { queryClient: queries, loadingBoundary: loading, errorBoundary: errors });

const navigation = router.navigate('/reports');
// Bind loading.render(loadingView, readyView) to the application renderer.
await navigation;`),
      p('The loading boundary tracks only the latest loader attempt, so stale completions do not replace current data; the error boundary receives the loader error and exposes <code>reset()</code> to retry. Routes without <code>queryKey</code> keep normal uncached loader behaviour. File-based route composition is <strong>Experimental</strong> — the explicit route array above is the default. See <a href="/router">Router</a>.'),
      h2('step-5-store', '5. Store for shared state — Stable'),
      p('Keep state local until two screens need it; then move it into a store. Actions mutate <code>this.$state</code>, getters are computed refs read via <code>.value</code>:'),
      code('ts', `import { defineStore } from 'getonekit';

const cart = defineStore('cart', () => ({
  state: () => ({ items: [] as string[] }),
  getters: {
    total: (state) => state.items.length,
  },
  actions: {
    add(item: unknown) {
      (this.$state.items as string[]).push(String(item));
    },
  },
}));

cart.add('Keyboard');
console.log(cart.total.value);`),
      p('Server data does not belong in a store by default — keep it in route loaders / <code>QueryClient</code> and put only client-owned state (cart, session UI, preferences) in stores. See <a href="/store">Store</a> and <a href="/data-fetching">Data Fetching</a>.'),
      h2('step-6-build-test', '6. Build and test — Stable'),
      p('The CLI delegates to your project scripts and preserves exit codes, so CI can call either form:'),
      code('bash', `onekit build   # Vite apps: delegates to the project build script
onekit test    # delegates to the project test script
onekit preview # validates dist exists, then delegates to preview`),
      p('Pin the exact <code>getonekit</code> version you tested. Before adopting any <strong>Experimental</strong> surface (streaming SSR, prerender/SSG, ISR, file routes, RSC-style records, edge/provider adapters), read its page and the <a href="/positioning">Positioning</a> gaps — those APIs may still change shape.'),
      tip('The whole path in one line', 'Install → create → <code>reactive</code>/<code>effect</code> → <code>createApp</code> + template → <code>createRouter</code> + loader with loading/error boundaries → <code>defineStore</code> for shared state → <code>onekit build</code> / <code>onekit test</code>. Everything else is opt-in.'),
    ],
  },
  {
    path: '/reactive',
    title: 'Reactive State',
    section: 'Core Concepts',
    description: 'reactive, effect, computed, watch, batch and nextTick — OneKit auto-tracked Proxy reactivity.',
    keywords: 'reactive effect computed watch batch nextTick snapshot bind proxy state derive',
    blocks: [
      p('OneKit reactivity is Proxy-based and auto-tracked, in the Vue tradition: effects record exactly which properties they read, and re-run only when those change. There are no dependency arrays to maintain.'),
      h2('reactive', 'reactive()'),
      p('<code>reactive</code> wraps an object in a Proxy and tracks reads made by effects. Nested objects are wrapped when accessed, repeated access preserves proxy identity, and effects clean up stale conditional dependencies before each rerun.'),
      code('ts', `import { reactive, effect } from 'getonekit';

const state = reactive({ count: 0, label: 'Clicks' });

const stop = effect(() => {
  const output = document.querySelector('#output');
  if (output) output.textContent = state.label + ': ' + state.count;
});

state.count += 1;
// The effect runs again and updates #output.
// Keep the returned function when you need an explicit effect handle.
void stop;`),
      h2('effect', 'effect()'),
      p('<code>effect(fn)</code> runs <code>fn</code> immediately, tracks its reactive reads, and re-runs it on change. It returns a disposer; <code>stop(runner)</code> also stops an effect explicitly. Effects can register cleanup callbacks for teardown work. <code>autorun</code> is an alias, and the ergonomic <code>watchEffect()</code> returns the same kind of disposer.'),
      h2('computed', 'computed()'),
      p('<code>computed</code> creates a lazy derived value with a <code>.value</code> property. It recalculates only after a dependency changes, and effects that read it are notified only when the value actually changes. <code>derive()</code> is the beginner-layer name for the same idea.'),
      code('ts', `import { reactive, computed, effect } from 'getonekit';

const cart = reactive({ price: 20, quantity: 2 });
const total = computed(() => cart.price * cart.quantity);

effect(() => console.log(total.value));
cart.quantity = 3; // logs 60`),
      play('cart', 'Live: computed cart', 'Change quantities — line totals, the subtotal, tax and grand total are all <code>computed()</code> values derived from one reactive cart.'),
      h2('watch', 'watch()'),
      p('<code>watch</code> observes a property name, a getter, or an object. The callback receives the new and previous values. Object sources are deeply traversed by default; pass <code>deep: false</code> for shallow behavior. The returned disposer stops tracking.'),
      code('ts', `import { reactive, watch } from 'getonekit';

const state = reactive({ count: 0 });

const stop = watch(
  () => state.count,
  (next, previous) => console.log({ next, previous }),
  { immediate: true }
);

state.count += 1;
stop();`),
      h2('batch-nexttick', 'batch(), nextTick(), snapshot(), bind()'),
      list([
        '<code>batch(fn)</code> — group multiple mutations into one update flush.',
        '<code>nextTick()</code> — run work in the next microtask, after the current reactive flush (use it when code must observe the post-update DOM).',
        '<code>snapshot(obj)</code> — a safe deep clone of reactive state.',
        '<code>bind(element, state, property, attribute?)</code> — connect a DOM property to reactive state.',
      ]),
      code('ts', `import { batch, nextTick, snapshot, bind } from 'getonekit';

batch(() => {
  state.count = 10;
  state.label = 'Updated';
});

await nextTick();
const plainState = snapshot(state);

bind('#name', state, 'label', 'value');`),
      h2('primitive-state', 'Primitive state'),
      p('JavaScript cannot make an ordinary <code>count++</code> binding update a runtime signal without a compiler transform, so OneKit stays explicit: <code>state(0)</code> returns a ref with a <code>.value</code> property, while <code>state({...})</code> returns the normal reactive proxy. Predictable and type-safe beats magic syntax.'),
      note('Granular import', 'Everything on this page is available from <code>getonekit/reactive</code> if you want the smallest possible bundle.'),
    ],
  },
  {
    path: '/components',
    title: 'Components',
    section: 'Core Concepts',
    description: 'defineComponent, register, create and mount — props, data, methods and lifecycle hooks.',
    keywords: 'components defineComponent register create mount props lifecycle data methods unmount destroy',
    blocks: [
      p('A component definition declares props, local state, a template or render function, methods, dependency injection, and lifecycle hooks. Definitions are plain objects — no class hierarchy, no compiler required.'),
      h2('define-register-mount', 'Define, register, create, mount'),
      code('ts', `import { defineComponent, register, create, mount, unmount } from 'getonekit';

const Counter = defineComponent({
  name: 'Counter',
  props: {
    step: { type: 'number', default: 1 },
  },
  data: () => ({ count: 0 }),
  template: \`
    <section>
      <strong>{{count}}</strong>
      <button data-on-increment>Increment</button>
    </section>
  \`,
  methods: {
    increment(this: any) {
      this.state.count += this.props.step;
      this.update();
    },
  },
  mounted() {
    console.log('Counter mounted');
  },
});

register('Counter', Counter);
const instance = create('Counter', { step: 2 });
if (instance) {
  mount(instance, '#app');
  // Later: unmount(instance);
}`),
      list([
        '<code>defineComponent(def)</code> — a typed identity helper; no registration side effects.',
        '<code>register(name, def)</code> — stores a named definition.',
        '<code>create(name, props?, slots?)</code> — returns a component instance, or <code>null</code> for an unknown name.',
        '<code>mount(instanceOrName, target)</code> — target may be a selector, Element, or ShadowRoot.',
        '<code>unmount(instance)</code> — alias of <code>destroy</code>; cleans up listeners and DOM references.',
      ]),
      h2('props', 'Props'),
      p('A prop is declared with a type string or a definition object. Supported type names are <code>string</code>, <code>number</code>, <code>boolean</code>, <code>object</code>, <code>array</code>, <code>function</code> and <code>symbol</code>. Definitions can include <code>required</code>, <code>default</code>, and <code>validator</code>; props are validated and instance state is kept separate per instance.'),
      code('ts', `const UserCard = defineComponent({
  name: 'UserCard',
  props: {
    name: { type: 'string', required: true },
    active: { type: 'boolean', default: false },
    score: {
      type: 'number',
      validator: (value) => Number(value) >= 0,
    },
  },
  render() {
    return '<article>' + this.props.name + '</article>';
  },
});`),
      h2('lifecycle', 'Lifecycle'),
      p('The lifecycle sequence is <code>beforeCreate</code>, <code>created</code>, <code>beforeMount</code>, <code>mounted</code>, <code>beforeUpdate</code>, <code>updated</code>, <code>beforeUnmount</code>, and <code>unmounted</code>. Composition-style helpers — <code>setupComponent</code>, <code>onMounted</code>, <code>onUpdated</code>, <code>onDestroyed</code>, <code>onPropsChanged</code> — are available inside a component setup flow:'),
      code('ts', `const instance = create('Counter');
if (instance) {
  const state = setupComponent(instance, (props) => {
    onMounted(() => console.log('ready', props));
    onDestroyed(() => console.log('removed'));
    return { ready: true };
  });
  console.log(state.ready);
}`),
      h2('app-api', 'The createApp shortcut'),
      p('For the root of an application, <code>createApp(definition).mount(target)</code> combines definition and mounting — see the <a href="/quick-start">Quick Start</a> example. Remounting destroys the previous instance instead of leaking it.'),
      h2('web-components', 'Web Components'),
      p('OneKit components can also be exposed as native custom elements via <code>registerWebComponent</code> / <code>OneKitWebComponent</code> from <code>getonekit/web-components</code>, with attribute coercion per prop type (boolean/number/JSON; removing an attribute restores defaults) and move/reconnect survival.'),
      note('Templates or render functions', 'Use a <code>template</code> string with directives (next page), a <code>render()</code> function, JSX, or the VDOM <code>h()</code> helper — they compose in one app.'),
    ],
  },
  {
    path: '/templates',
    title: 'Templates & Directives',
    section: 'Core Concepts',
    description: 'Interpolation, ok-if, ok-for, ok-model, ok-bind, ok-on, custom directives, .okjs SFCs and JSX.',
    keywords: 'templates directives ok-if ok-for ok-model ok-bind ok-on compileTemplate registerDirective okjs jsx h vdom',
    blocks: [
      p('Component definitions normally use the <code>template</code> property; standalone templates can be compiled directly with <code>compileTemplate</code>. Interpolation uses <code>{{expression}}</code>, and directives are <code>ok-*</code> attributes.'),
      code('ts', `import { compileTemplate } from 'getonekit';

const element = compileTemplate(
  '<button ok-on.click="increment">{{label}}</button>',
  { label: 'Add', increment: () => console.log('clicked') }
);

document.querySelector('#app')?.appendChild(element);`),
      h2('built-in-directives', 'Built-in directives'),
      table(['Directive', 'Purpose', 'Example'], [
        ['<code>ok-if</code>', 'Render the element only when the expression is truthy', '<code>&lt;p ok-if="user"&gt;Hello&lt;/p&gt;</code>'],
        ['<code>ok-show</code>', 'Toggle visibility without removing the element', '<code>&lt;p ok-show="open"&gt;…&lt;/p&gt;</code>'],
        ['<code>ok-for</code>', 'Repeat for each item in an array (keyed)', '<code>&lt;li ok-for="todo in todos.items"&gt;{{todo.title}}&lt;/li&gt;</code>'],
        ['<code>ok-bind.&lt;attr&gt;</code>', 'Bind an attribute to an expression', '<code>&lt;a ok-bind.href="url"&gt;Link&lt;/a&gt;</code>'],
        ['<code>ok-model</code>', 'Two-way bind an input to an assignable property path', '<code>&lt;input ok-model="user.name"&gt;</code>'],
        ['<code>ok-on.&lt;event&gt;</code>', 'Attach an event handler (<code>.prevent</code> / <code>.stop</code> modifiers)', '<code>&lt;button ok-on.click="increment()"&gt;+&lt;/button&gt;</code>'],
      ]),
      h2('custom-directives', 'Custom directives'),
      p('<code>registerDirective(name, handler)</code> registers (or replaces) a directive usable as <code>ok-&lt;name&gt;</code> in templates, and returns an unregister function. Kebab-case directive names are supported; <code>unregisterDirective</code> and <code>hasDirective</code> complete the API. Handlers receive a typed <code>DirectiveContext</code> with <code>bind</code>/<code>update</code>/<code>unbind</code> phases.'),
      h2('okjs-sfc', '.okjs single-file components'),
      p('With the Vite plugin, <code>.okjs</code> files combine script and template in one file, with HMR support:'),
      code('html', `<script lang="ts">
import { state } from 'getonekit';

export default {
  name: 'Counter',
  setup: () => ({
    count: state(0),
    increment() {
      this.count.value += 1;
    },
  }),
};
</script>

<template>
  <button ok-on.click="increment()">Count: {{count.value}}</button>
</template>`, 'Counter.okjs'),
      h2('jsx-vdom', 'JSX and the VDOM'),
      p('Prefer JSX? OneKit ships an automatic JSX runtime — set <code>"jsx": "react-jsx"</code> and <code>"jsxImportSource": "getonekit"</code> in TypeScript, or import <code>jsx</code>/<code>jsxs</code>/<code>Fragment</code> from <code>getonekit/jsx-runtime</code>. Intrinsic elements are typed (~110 HTML/SVG tags with attributes, event handlers, <code>children</code>, <code>key</code> and refs), so unknown tags and wrong attribute types are compile errors. The VDOM helpers are <code>h</code>, <code>createElement</code>, <code>render</code> and <code>patch</code>, with keyed children, prop removal, event-handler replacement, style diffing and refs:'),
      code('ts', `import { h, render, Fragment } from 'getonekit';

const view = h('main', { class: 'shell' },
  h('h1', null, 'OneKit'),
  h('p', null, 'Small runtime, direct control.'),
  h(Fragment, null, 'More content')
);

document.querySelector('#app')?.appendChild(render(view));`),
      warn('Keep untrusted HTML out of templates', 'OneKit sanitizes component HTML, filters unsafe URL/event/CSS values at VDOM and SSR boundaries, and restricts dynamic template evaluation — but applications must still validate external content and never pass untrusted data to raw-markup helpers. Configure a Content Security Policy in production.'),
    ],
  },
  {
    path: '/router',
    title: 'Router',
    section: 'Core Concepts',
    description: 'createRouter with history/hash/memory modes, params, guards, loaders, nested layouts and file routes.',
    keywords: 'router createRouter routes params guards loader navigate hash history memory file routes prefetch layouts',
    blocks: [
      p('The router is factory-based and renderer-agnostic: it resolves navigation and data first, then your application decides how a matched route becomes UI. This documentation site itself runs on <code>createRouter</code> in history mode — every page is a real OneKit route (e.g. /router).'),
      h2('basic-routing', 'Basic routing'),
      code('ts', `import { createRouter } from 'getonekit';

const appRouter = createRouter([
  { path: '/', handler: () => { document.title = 'Home'; } },
  {
    path: '/users/:id',
    loader: ({ to }) => fetch('/api/users/' + to.params.id).then((r) => r.json()),
  },
  { path: '/login', beforeEnter: () => '/' },
], { mode: 'history' });

await appRouter.start();
const match = await appRouter.navigate('/users/42?tab=posts');
console.log(match?.location.params.id, appRouter.getCurrentPath());

const unsubscribe = appRouter.subscribe((to, from) => {
  console.log('navigated', from?.fullPath, to.fullPath);
});
unsubscribe();`),
      p('Modes are <code>history</code>, <code>hash</code> and <code>memory</code> (the last is ideal for tests and SSR). Static and dynamic paths, optional segments (<code>:tab?</code>, <code>*?</code>), query parsing, redirects, 404 routes, guards (<code>beforeEach</code>/<code>beforeEnter</code>/<code>afterEach</code>) and browser back/forward are all supported. A guard-cancelled navigation restores the committed URL.'),
      h2('rendering-matches', 'Rendering matches'),
      p('Subscribe to matches and connect them to any renderer, or use <code>createRouterView()</code> to bind committed matches to the VDOM patcher. The helper owns subscription, target patching and disposal; you still decide how a <code>MatchedRoute</code> becomes a VNode or text:'),
      code('ts', `import { createElement, createRouter, createRouterView } from 'getonekit';

const router = createRouter([
  { path: '/', loader: () => ({ title: 'Home' }) },
  { path: '/settings' },
], { mode: 'history' });

const view = createRouterView(router, {
  target: document.querySelector('#app')!,
  render: ({ route, data }) => createElement(
    'main',
    { 'data-route': route.path },
    typeof data === 'object' && data !== null && 'title' in data
      ? String(data.title)
      : route.path,
  ),
});

await router.start();
// Call view.dispose() and router.stop() with the application scope.`),
      h2('loaders-and-query', 'Loaders, prefetch and QueryClient'),
      list([
        '<code>router.prefetch(path)</code> runs guards and the loader without changing the current route, history, handlers or subscribers — use it for hover/focus data warming. A prefetch failure rejects to the caller.',
        'Give a route a <code>queryKey</code> (and optional <code>queryOptions.staleTime</code>) and pass a <code>queryClient</code> to the router, so prefetched, hydrated and previously loaded data is reused under the query freshness policy.',
        'Loader callbacks receive a typed <code>RouteContext</code>: <code>to.params</code> is derived from the path literal, and <code>signal</code> aborts when a newer navigation supersedes the current one — pass it to cancellable work.',
        '<code>RouterOptions.context</code> is passed unchanged to guards, loaders and handlers: explicit dependency injection for browser and SSR, no module-level mutable state.',
        'Router-level <code>loadingBoundary</code> / <code>errorBoundary</code> (from <code>createLoadingBoundary</code> / <code>createErrorBoundary</code>) track the latest loader attempt without flicker from stale completions.',
      ]),
      h2('nested-layouts', 'Nested layouts'),
      p('Routes may declare <code>children</code> to form a parent-to-leaf matched chain, or use <code>defineLayoutRoute</code> to keep a layout and its child route literals together. Navigation resolves guards, lazy components and loaders parent-to-leaf:'),
      code('ts', `const router = createRouter([
  {
    path: '/workspace/:workspaceId',
    component: WorkspaceLayout,
    loader: ({ to }) => loadWorkspace(to.params.workspaceId),
    children: [
      {
        path: '/settings',
        component: SettingsPage,
        loader: ({ to }) => loadSettings(to.params.workspaceId),
      },
    ],
  },
]);

const result = await router.navigate('/workspace/acme/settings');
result?.components;  // [WorkspaceLayout, SettingsPage]
result?.dataByRoute; // parent and leaf loader values
result?.matched;     // parent-to-leaf route records`),
      h2('file-routes', 'File-based routes'),
      p('OneKit does not require a specific bundler, but it adapts import maps (such as Vite <code>import.meta.glob</code>) into normal <code>Route[]</code> without filesystem access in the runtime. <code>index.tsx</code>/<code>page.tsx</code> become the parent path, <code>[id].tsx</code> becomes <code>:id</code>, <code>[...slug].tsx</code> becomes <code>*</code>, route-group directories like <code>(marketing)</code> are omitted from the URL, and files starting with <code>_</code> are ignored:'),
      code('ts', `import { createFileRoutes, createRouteManifest, routeHref } from 'getonekit';

const modules = import.meta.glob('/src/pages/**/*.{ts,tsx}', { eager: true });
const routes = createFileRoutes(modules, { root: '/src/pages' });
const manifest = createRouteManifest(routes);
const href = routeHref('/users/:id', { id: 42 }); // /users/42`),
      p('Use <code>defineRoute(path, options)</code> to retain a route literal TypeScript type, and <code>routeHref</code> with <code>RouteParamsFor&lt;Path&gt;</code> for typed parameters. The Vite plugin can also generate a declaration-only <code>virtual:onekit/routes.d.ts</code> module with the route-path union and per-path loader/component types. File-route composition is labelled Experimental.'),
      note('SSR handoff', '<code>Router.dehydrate()</code>/<code>hydrate()</code> carry a versioned route-data snapshot so a trusted SSR match can be reused once by the client without rerunning loaders. See <a href="/ssr">SSR &amp; Prerender</a>.'),
    ],
  },
  {
    path: '/store',
    title: 'Store',
    section: 'Core Concepts',
    description: 'defineStore and createStore — state, getters, actions, plugins, and per-request registries for SSR.',
    keywords: 'store defineStore createStore useStore state getters actions patch reset subscribe plugins registry',
    blocks: [
      p('Stores hold global state with actions and getters. Define one with a setup callback or a definition object; retrieve it anywhere with <code>useStore</code>.'),
      h2('define-a-store', 'Define a store'),
      code('ts', `import { defineStore } from 'getonekit';

const cart = defineStore('cart', () => ({
  state: () => ({ items: [] as string[] }),
  getters: {
    total: (state) => state.items.length,
  },
  actions: {
    add(item: unknown) {
      (this.$state.items as string[]).push(String(item));
    },
  },
}));

cart.add('Keyboard');
console.log(cart.total.value);`),
      code('ts', `import { defineStore, useStore } from 'getonekit';

const counter = defineStore('counter', () => ({
  state: () => ({ count: 0 }),
  actions: {
    increment() {
      this.$state.count = Number(this.$state.count) + 1;
    },
  },
}));

const sameCounter = useStore<typeof counter>('counter');
sameCounter.increment();
sameCounter.$reset();
// Use counter.$dispose() when this application scope is destroyed.`),
      h2('store-api', 'Store API'),
      table(['Member', 'Purpose'], [
        ['<code>$state</code>', 'The reactive state object actions mutate.'],
        ['<code>$patch(partial)</code>', 'Merge a partial update into state.'],
        ['<code>$reset()</code>', 'Restore the initial state shape (keys absent from the initial state are removed).'],
        ['<code>$subscribe(listener)</code>', 'Observe state changes; returns an unsubscribe function.'],
        ['<code>$dispose()</code>', 'Explicit registry and subscription cleanup for disposable scopes.'],
        ['Getters', 'Exposed as computed refs — read them via <code>.value</code>.'],
      ]),
      p('Also available: <code>createStore(id, setup?)</code>, <code>getAllStores()</code> and <code>removeStore(id)</code>. Store state is reactive, so <code>effect()</code> and templates update automatically — the <a href="/quick-start">todo example</a> renders from a store this way.'),
      h2('plugins-di', 'Plugins and dependency injection'),
      code('ts', `import { pluginManager, di } from 'getonekit';

pluginManager.use({
  name: 'logger',
  install() {
    console.log('logger installed');
  },
});

di.provide('apiBase', 'https://api.example.com');
const base = di.get('apiBase');`),
      p('Store plugins register with <code>addStorePlugin(plugin)</code>. The <code>DependencyInjector</code> and singleton <code>di</code> provide service registration and resolution, and the same injector is reused through each server request context.'),
      h2('ssr-isolation', 'SSR isolation'),
      p('For SSR or concurrent requests, create a separate registry per request so state and plugins never cross request boundaries:'),
      code('ts', `import { createStoreRegistry } from 'getonekit';

const requestStores = createStoreRegistry();
const requestUser = requestStores.defineStore('request-user', () => ({
  state: () => ({ id: null as string | null }),
}));
// Dispose the registry at the end of the request.
requestStores.dispose();`),
    ],
  },
  {
    path: '/data-fetching',
    title: 'Data Fetching',
    section: 'Data & Forms',
    description: 'QueryClient: dedupe, stale-time, tags, mutations with optimistic updates, opt-in gcTime/maxEntries eviction and serial mutation queues.',
    keywords: 'query QueryClient fetch mutation optimistic gcTime maxEntries LRU queue staleTime invalidate tags persistence',
    blocks: [
      p('The <code>getonekit/query</code> entrypoint provides a framework-neutral <code>QueryClient</code>: request deduplication, stale-time reads, subscribers, manual <code>setData()</code>, invalidation, retry, cancellation, mutation lifecycle hooks, shared cache tags, opt-in cache eviction, and an opt-in serial mutation queue. It is intentionally a small primitive rather than a replacement for a whole server-state ecosystem.'),
      h2('fetching', 'Fetching'),
      code('ts', `import { createQueryClient } from 'getonekit';

const queries = createQueryClient();
const todos = await queries.fetch(
  ['todos', userId],
  ({ signal }) => api.listTodos(userId, signal),
  { staleTime: 30_000, retry: 2, retryDelay: 100 }
);

queries.invalidateQueries(['todos', userId]);
queries.cancel(['todos', userId]);

// Tags let route loaders and direct queries share one invalidation policy.
queries.invalidateTag('user:' + userId);
await queries.revalidateTag('user:' + userId);`),
      p('Query keys are type-tagged, so <code>["a"]</code> and <code>\'["a"]\'</code> never collide, and deep keys distinguish <code>undefined</code>/<code>null</code>/<code>NaN</code>/<code>-0</code> with stable object ordering. The HTTP helpers <code>request</code>, <code>get</code>, <code>post</code>, <code>put</code>, <code>del</code> and the <code>API</code> class (from <code>getonekit/api</code>) pair naturally with query loaders.'),
      play('query', 'Live: QueryClient cache', 'A real <code>QueryClient</code> with a simulated slow loader. Fetch twice — the second read is served from cache inside <code>staleTime</code>; invalidate to force a refetch.'),
      h2('mutations', 'Mutations and optimistic updates'),
      p('Mutations support success/error/settled callbacks and optional optimistic updates. If the mutation fails, the previous cached value is restored unless a custom rollback function is supplied:'),
      code('ts', `await queries.mutate(
  { id: userId },
  {
    mutationFn: ({ id }, { signal }) => api.archiveUser(id, signal),
    optimistic: {
      key: ['users'],
      update: (current, variables) => removeUser(current, variables.id),
    },
    onSuccess: () => queries.invalidateQueries(['users']),
  },
);`),
      h2('eviction', 'Cache eviction: gcTime and maxEntries'),
      p('Cache growth is <strong>unbounded by default</strong> for compatibility. Opt in to eviction with <code>gcTime</code> (evict an entry after it has had no subscribers and no in-flight load for that many milliseconds; reads, writes and fetches restart the window) and/or <code>maxEntries</code> (a soft cap that evicts least-recently-used inactive entries first). Subscribed and in-flight entries are never evicted, so the cache can temporarily exceed <code>maxEntries</code> while entries are active. A per-query <code>gcTime</code> overrides the client value, and <code>gcTime: Infinity</code> pins an entry:'),
      code('ts', `const bounded = createQueryClient({ gcTime: 5 * 60_000, maxEntries: 200 });
await bounded.fetch(['report', id], loadReport, { gcTime: 30_000 });
await bounded.fetch(['settings'], loadSettings, { gcTime: Infinity });`),
      h2('mutation-queue', 'Serial mutation queue'),
      p('Mutations run concurrently by default. Pass <code>queue: true</code> to run a mutation serially behind earlier queued mutations, or <code>queue: "&lt;scope&gt;"</code> to serialize only within a named scope (different scopes run in parallel). The whole pipeline — <code>onMutate</code>, the optimistic update, retries, settled callbacks — holds the queue slot, so a queued mutation applies on top of the previous mutation committed or rolled-back value. <code>createQueryClient({ mutationQueue: true })</code> makes serial execution the client default; <code>queue: false</code> opts a single mutation out:'),
      code('ts', `await queries.mutate({ id }, { queue: 'todos', mutationFn: saveTodo });
await queries.mutate({ id }, { queue: 'todos', mutationFn: publishTodo });`),
      warn('Queue limits, stated plainly', 'The mutation queue is <strong>in-memory only</strong> — not persisted, not shared across tabs. Aborting a mutation while it is still queued rejects it without running hooks or its optimistic update.'),
      h2('persistence', 'Persistence and cross-tab sync'),
      p('A client can persist settled query state through a storage adapter and revalidate remembered loaders after window focus or network reconnect (<code>revalidateOnWindowFocus</code>, <code>revalidateOnReconnect</code>). <code>createIndexedDBQueryStorage()</code> avoids competing for Web Storage quota and is safe to construct during SSR (reads return <code>null</code> without IndexedDB). <code>createQueryBroadcastSync()</code> is an opt-in cross-tab invalidation bridge that broadcasts only the normalized query key — never cached data or errors.'),
      code('ts', `import { createIndexedDBQueryStorage, createQueryClient } from 'getonekit';

const queries = createQueryClient({
  persistence: {
    storage: createIndexedDBQueryStorage({ databaseName: 'my-app-cache', storeName: 'query-state' }),
    key: 'my-app-query-cache',
    maxAge: 24 * 60 * 60 * 1000,
  },
  revalidateOnWindowFocus: true,
  revalidateOnReconnect: true,
});

await queries.fetch(['account'], loadAccount, { tags: ['account'], revalidate: 30_000 });
// Call queries.dispose() when the application scope is destroyed.`),
      p('Never persist authentication tokens or other sensitive data in browser storage, and use one client per SSR request.'),
    ],
  },
  {
    path: '/forms',
    title: 'Forms',
    section: 'Data & Forms',
    description: 'createForm: typed values, touched state, sync/async validation, guarded submit and reset.',
    keywords: 'forms createForm validation touched submit reset FormValidator errors',
    blocks: [
      p('The <code>getonekit/forms</code> entrypoint provides typed values, touched state, synchronous or asynchronous validation, guarded submit, reset, and subscriptions. Schema adapters can be layered on top without coupling the framework to a validation library.'),
      h2('create-form', 'createForm()'),
      code('ts', `import { createForm } from 'getonekit/forms';

const form = createForm({ email: '' }, (values) =>
  values.email.includes('@') ? {} : { email: 'Enter a valid email' },
);

form.setField('email', 'user@example.com');
await form.submit((values) => saveUser(values));`),
      h2('form-api', 'Form API'),
      table(['Member', 'Purpose'], [
        ['<code>form.state</code>', '<code>{ values, errors, touched, submitting, valid }</code> — the live form state.'],
        ['<code>setField(field, value)</code>', 'Update one typed field and notify subscribers.'],
        ['<code>touch(field)</code>', 'Mark a field touched (show its error only after interaction).'],
        ['<code>validate()</code>', 'Run the validator; resolves <code>true</code> when valid.'],
        ['<code>submit(handler)</code>', 'Validate first; only then run <code>handler(values)</code> with <code>submitting</code> set. Resolves whether it submitted.'],
        ['<code>reset(values?)</code>', 'Restore initial (or given) values and clear errors/touched.'],
        ['<code>subscribe(listener)</code>', 'Observe state changes; returns an unsubscribe function.'],
      ]),
      p('The validator returns a <code>FormErrors&lt;T&gt;</code> map (field → message) or a promise of one, so server-side checks fit the same shape. In templates, <code>ok-model</code> two-way binds inputs to state.'),
      play('form', 'Live: validated form', 'A real <code>createForm()</code> from <code>getonekit/forms</code>. Errors appear after touch; submit is guarded by validation.'),
      warn('No JS-off form actions', 'OneKit forms are client form state + validation. There is no SvelteKit-style progressive-enhancement form action today — if JavaScript-off submission is a hard requirement, that is a known gap (see <a href="/positioning">Positioning</a>).'),
    ],
  },
  {
    path: '/ssr',
    title: 'SSR & Prerender',
    section: 'Server',
    description: 'renderToString, hydration, streaming boundaries, prerender/SSG, ISR and the Fetch-compatible server API.',
    keywords: 'ssr renderToString hydrate streaming prerender ssg isr server createApi edge dehydrate',
    blocks: [
      p('Server rendering in OneKit is explicit and request-scoped: render a VNode or string to a <code>RenderResult</code>, manage head/body through an <code>SSRContext</code>, then hydrate on the client. Streaming SSR, prerender/SSG, ISR and edge adapters are labelled <strong>Experimental</strong> — capable, tested, but not Next.js/Nuxt-grade yet.'),
      h2('render-to-string', 'renderToString()'),
      code('ts', `import {
  createSSRContext, renderToString, addToHead, setMeta, renderTitle, h,
} from 'getonekit';

const context = createSSRContext();
addToHead(context, renderTitle('OneKit page'));
setMeta(context, 'description', 'A OneKit page');

const result = renderToString(h('main', null, 'Rendered on the server'), context);
console.log(result.html);`),
      p('Render contexts are cloned per render (no cross-request leak); styles are injected into <code>&lt;head&gt;</code>, scripts and body content at the end of <code>&lt;body&gt;</code>. Still use one context per request. <code>renderToString</code> throws a clear error for async components — use <code>StreamingRenderer</code> for those. Environment boundaries are explicit: <code>isServer()</code>/<code>isClient()</code>, <code>serverOnly()</code>/<code>clientOnly()</code>, <code>assertServer()</code>/<code>assertClient()</code>.'),
      h2('hydration', 'Hydration'),
      p('<code>hydrate(rootElement, vnode)</code> connects server-rendered DOM to the client view and returns <code>{ mismatches, hasMismatch, firstMismatch, dispose }</code>. Mismatches report tag, text, missing-node, attribute and unexpected-node parity failures <strong>without rewriting the server DOM</strong>; <code>dispose()</code> removes hydration listeners. Diagnostics are opt-in: <code>onMismatch</code> per mismatch, <code>throwOnMismatch</code> (throws <code>HydrationMismatchError</code>), <code>reportUnexpectedAttributes</code>, and <code>maxMismatches</code> with a <code>truncated</code> flag.'),
      code('ts', `const hydration = hydrate(root, App());
if (hydration.mismatches.length > 0) {
  console.warn('OneKit hydration mismatch', hydration.mismatches);
}
// Call hydration.dispose() when the root is removed.`),
      h2('streaming', 'Streaming and boundaries'),
      p('<code>StreamingRenderer.renderToStream()</code> streams async output with an <code>onError</code> callback and request <code>signal</code> support. Progressive boundaries emit a fallback shell first and a continuation chunk when async content settles:'),
      code('ts', `import { createStreamingBoundary, h, resumeStreamingBoundaryChunk } from 'getonekit';

// Server: the fallback shell streams first; resolved content follows as a chunk.
const boundary = createStreamingBoundary(
  loadProfile().then((profile) => h('article', {}, profile.name)),
  h('p', { 'aria-busy': 'true' }, 'Loading profile…'),
  { id: 'profile-card' },
);

// Browser: apply each continuation chunk to the matching shell.
function onChunk(chunk: string) {
  resumeStreamingBoundaryChunk(document, chunk);
}`),
      h2('prerender', 'Prerender / SSG'),
      p('Prerendering is an explicit build-time utility over a finite list of concrete paths. It does not infer dynamic parameter values or silently compose layouts, middleware or authorization — the application supplies paths and the renderer:'),
      code('ts', `import { prerenderRoutes } from 'getonekit/prerender';

const pages = await prerenderRoutes({
  paths: ['/', '/about', '/docs/getting-started'],
  render: ({ path, signal }) => renderApplicationPath(path, { signal }),
  onPage: (page) => writePage(page),
});`),
      p('Paths process in deterministic lexical order; the renderer may return a VNode, string, or <code>RenderResult</code>. The Vite plugin accepts an opt-in <code>fileRoutes.prerender</code> config that writes <code>&lt;path&gt;/index.html</code> output with traversal-safe filenames. Helpers <code>prerenderFilePath</code>, <code>createPrerenderFileMap</code> and <code>prerenderRoutesToFiles</code> produce an app-owned static file map.'),
      h2('isr', 'ISR'),
      p('<code>createISRRenderer()</code> is a server-side stale-while-revalidate layer: fresh pages are cache hits, expired pages serve stale while one single-flight regeneration runs, missing pages render synchronously. <code>tags</code> and <code>revalidate</code> share vocabulary with QueryClient:'),
      code('ts', `import { createISRRenderer, createMemoryISRCache } from 'getonekit/isr';

const pages = createISRRenderer({
  cache: createMemoryISRCache(),
  revalidate: 60_000,
  tags: (path) => path.startsWith('/docs') ? ['docs'] : ['shell'],
  render: ({ path, signal }) => renderApplicationPath(path, { signal }),
});

const response = await pages.renderISRPage('/docs/start');
if (response.revalidation) await response.revalidation;
await pages.revalidateTag('docs');`),
      p('The memory cache is a reference implementation. Production deployments inject a durable cache — the official <a href="/integrations">Redis and Deno KV integrations</a> provide serialized ISR storage plus regeneration leases.'),
      h2('data-handoff', 'Data handoff'),
      p('Use one <code>QueryClient</code> per request on the server, dehydrate after queries settle, and hydrate a fresh client instance before rendering. <code>dehydrate()</code> exports settled success/error states only; pending work is never serialized. For an application-owned transport, <code>createRouteDataPayload()</code> adds JSON-safe filtering, size/depth limits, redaction, expiry, URL binding and optional HMAC signing — never embed the signing secret in the client bundle.'),
      h2('server-api', 'The Fetch-compatible server'),
      p('Backend code starts with <code>createApi()</code> (alias of <code>createServerApp()</code>) and <code>app.handle(request)</code> — the Web Fetch standard, so Node (<code>createNodeHandler()</code>), Cloudflare Workers, Deno and Vercel connect with thin adapters. It includes Express-style route methods, ordered middleware, decoded params, <code>validateBody()</code>, <code>context.ok()/json()/text()/fail()</code>, <code>app.resource()</code> CRUD registration, rate limiting, and decorator-free <code>defineModule()</code>/<code>defineController()</code> composition. Database support is adapter-neutral and driver-injected (<code>createSQLiteAdapter</code>, <code>createPostgreSQLAdapter</code>, <code>createMySQLAdapter</code>, <code>createMongoDBAdapter</code>) — credentials, migrations and pool lifecycle stay application-owned.'),
    ],
  },
  {
    path: '/cli',
    title: 'CLI',
    section: 'Server',
    description: 'The onekit CLI: create, dev, build, preview, test — plus stable bracketed error codes.',
    keywords: 'cli onekit create dev build preview test create-onekit scaffold diagnostics error codes',
    blocks: [
      p('The CLI ships inside the <code>getonekit</code> package (executable name <code>onekit</code>) and as the standalone creator <code>@zepalang/create-onekit</code>. It provides a zero-configuration starter and predictable project commands.'),
      h2('create', 'onekit create'),
      code('bash', `npx @zepalang/create-onekit my-app
# or: npx --yes --package=getonekit onekit create my-app
cd my-app
npm install
npm run dev`),
      p('Create accepts relative or absolute target paths and generates a Vite TypeScript starter by default (<code>--javascript</code> / <code>--template js</code> for JavaScript; <code>--full-stack</code> adds a minimal Node HTTP API entrypoint with a health route and <code>.env.example</code>). Scaffolding is staged-then-renamed, so failures leave no partial app, and npm-invalid or Windows-reserved names are rejected up front.'),
      h2('commands', 'Project commands'),
      table(['Command', 'What it does'], [
        ['<code>onekit create &lt;name&gt;</code>', 'Scaffold a Vite starter project.'],
        ['<code>onekit dev</code>', 'Delegate to the project <code>dev</code> script.'],
        ['<code>onekit build [--out-dir dist]</code>', 'For Vite apps, delegate to the project <code>build</code> script (forwarding <code>--out-dir</code> as Vite <code>--outDir</code>). For library projects, emit ESM/CJS/browser bundles, source maps, optional minification and <code>.d.ts</code> types.'],
        ['<code>onekit preview</code>', 'Validate the <code>dist</code> output exists, then delegate to the <code>preview</code> script.'],
        ['<code>onekit test</code>', 'Delegate to the project <code>test</code> script, preserving the child exit code.'],
        ['<code>onekit help [command]</code>', 'Help, per-command help, <code>--version</code>/<code>-v</code>.'],
      ]),
      p('Commands support <code>--cwd &lt;directory&gt;</code> (separated or inline <code>--cwd=&lt;dir&gt;</code>, POSIX and Windows paths) and forward extra arguments after <code>--</code>:'),
      code('bash', `onekit dev --cwd ./my-app -- --host 0.0.0.0
onekit preview --cwd ./my-app -- --port 4173
onekit build --no-minify`),
      h2('diagnostics', 'Diagnostics and error codes'),
      p('Failures print a stable bracketed code plus an actionable hint to stderr. Unknown options and positionals are rejected with did-you-mean suggestions instead of being silently ignored:'),
      code('text', `OneKit CLI error: [ERROR_CODE] Human-readable explanation.
Hint: The next action to take.`),
      table(['Code', 'When', 'What to do'], [
        ['<code>UNKNOWN_COMMAND</code>', 'Command name not recognized', 'Run <code>onekit help</code>'],
        ['<code>INVALID_OPTION</code>', '<code>--cwd</code>/<code>--out-dir</code> has no value', 'Pass a value, separated or inline'],
        ['<code>INVALID_PROJECT</code>', 'Project directory, <code>package.json</code> or script invalid/missing', 'Verify the directory and JSON; add the script'],
        ['<code>COMMAND_FAILED</code>', 'Delegated command could not start', 'Check npm/dependencies are installed and on <code>PATH</code>'],
        ['<code>CLI_ERROR</code>', 'Anything else', 'Follow the message and hint, then rerun'],
      ]),
    ],
  },
  {
    path: '/integrations',
    title: 'Integrations',
    section: 'Server',
    description: 'Official adapters: @zepalang/onekit-redis, @zepalang/onekit-deno-kv and @zepalang/onekit-vercel-global-config.',
    keywords: 'integrations redis deno kv vercel global config isr cache lease adapters',
    blocks: [
      p('The official integration packages are deliberately separate from <code>getonekit</code> core. Each wraps an application-provided vendor client and maps it to an explicit OneKit contract, so an optional vendor SDK never becomes a transitive dependency for every application. They are labelled Experimental.'),
      table(['Package', 'Vendor surface', 'Capability', 'Runtime'], [
        ['<code>@zepalang/onekit-redis</code>', 'node-redis-compatible client', 'Serialized ISR cache + cross-instance regeneration lease', 'Node/server'],
        ['<code>@zepalang/onekit-deno-kv</code>', '<code>Deno.Kv</code>-compatible client', 'Serialized ISR cache + atomic expiring regeneration lease', 'Deno / Deno Deploy'],
        ['<code>@zepalang/onekit-vercel-global-config</code>', '<code>@vercel/global-config</code> read client', 'Read-only runtime configuration', 'Node, edge, server code'],
      ]),
      h2('redis', 'Redis'),
      code('bash', 'npm i @zepalang/onekit-redis redis'),
      code('ts', `import { createClient } from 'redis';
import { createRedisISRAdapters } from '@zepalang/onekit-redis';

const client = createClient({ url: process.env.REDIS_URL });
await client.connect();
const { cache, lock } = createRedisISRAdapters(client, {
  cacheKeyPrefix: 'site:isr:',
  lockKeyPrefix: 'site:isr:lock:',
  defaultLeaseMs: 30_000,
});`),
      p('The factory uses a structural client interface (<code>get</code>, <code>set</code>, <code>del</code>, <code>scanIterator</code>, <code>eval</code>) instead of importing the SDK. The lease uses <code>SET NX PX</code> with a token-checked release script. Redis provides lease expiry and durability; OneKit does not claim to configure clustering, Sentinel, retry policy, or connection pooling — the application owns connection lifecycle.'),
      h2('deno-kv', 'Deno KV'),
      code('ts', `import { createDenoKVISRAdapters } from '@zepalang/onekit-deno-kv';

const kv = await Deno.openKv();
const { cache, lock } = createDenoKVISRAdapters(kv, {
  cacheKeyPrefix: 'site:isr:',
  lockKeyPrefix: 'site:isr:lock:',
  defaultLeaseMs: 30_000,
});`),
      p('Cache entries use a namespaced key tuple; lease acquisition checks a null versionstamp and writes a token with <code>expireIn</code>, and release checks versionstamp + token before deleting. Strong consistency is the default because stale reads are unsafe for lock coordination; eventual consistency for cache lookup is an explicit opt-in.'),
      h2('vercel-global-config', 'Vercel Global Config'),
      code('bash', 'npm i @zepalang/onekit-vercel-global-config @vercel/global-config'),
      code('ts', `import { createClient } from '@vercel/global-config';
import { createVercelGlobalConfigReader } from '@zepalang/onekit-vercel-global-config';

const config = createVercelGlobalConfigReader({
  createClient,
  connectionString: process.env.GLOBAL_CONFIG,
});
const feature = await config.get<{ enabled: boolean }>('feature');`),
      p('Global Config (formerly Edge Config) is a globally replicated, read-optimized store and its SDK is read-only. This package intentionally does <strong>not</strong> implement an ISR cache or lock on top of it — page persistence and regeneration exclusion belong on Redis, Deno KV, or another provider designed for writes and conditional ownership.'),
      h2('ownership', 'Ownership and production requirements'),
      p('The packages do not hide provider connection management, retries, timeouts, tracing, deployment manifests, secret rotation, or billing. Before production use, test provider outage behavior, lease expiry, clock-independent ownership, cache invalidation, and graceful shutdown under your chosen runtime. These are official OneKit adapters — not claims of React, Next.js, Express, or vendor-platform feature parity.'),
    ],
  },
  {
    path: '/api',
    title: 'API Reference',
    section: 'Reference',
    description: 'Overview of the 27 public entrypoints and 950 documented exports of getonekit 3.2.1.',
    keywords: 'api reference entrypoints exports subpaths getonekit core reactive router query forms ssr',
    blocks: [
      p('OneKit 3.2.1 exposes <strong>27 public entrypoints</strong> — the root plus 26 feature subpaths — with <strong>950 documented exports</strong> (the <code>exports</code> map also carries <code>./cli/create</code> and <code>./package.json</code>). The full generated reference lives in the repository at <code>docs/API_REFERENCE.md</code> and is regenerated from the built declarations with <code>npm run docs:api</code>; a docs-verify gate checks that documentation code samples only import names that exist.'),
      h2('entrypoints', 'Entrypoints'),
      table(['Entrypoint', 'Exports', 'What it is for'], [
        ['<code>getonekit</code>', '528', 'Everything: the normal application import.'],
        ['<code>getonekit/core</code>', '66', 'Core runtime, DI, plugins, error handling, security helpers.'],
        ['<code>getonekit/components</code>', '29', 'Component registry, props, lifecycle, mounting.'],
        ['<code>getonekit/reactive</code>', '12', '<code>reactive</code>, <code>effect</code>, <code>computed</code>, <code>watch</code>, <code>batch</code>…'],
        ['<code>getonekit/store</code>', '11', '<code>defineStore</code>, registries, plugins.'],
        ['<code>getonekit/query</code>', '19', '<code>QueryClient</code>, persistence, broadcast sync.'],
        ['<code>getonekit/forms</code>', '5', '<code>createForm</code> and form types.'],
        ['<code>getonekit/router</code>', '29', '<code>createRouter</code>, route manifests, typed routes.'],
        ['<code>getonekit/template</code>', '10', '<code>compileTemplate</code>, directive registration.'],
        ['<code>getonekit/jsx</code>', '57', 'JSX helpers and typed intrinsic elements.'],
        ['<code>getonekit/jsx-runtime</code>', '19', 'Automatic JSX runtime (<code>jsxImportSource</code>).'],
        ['<code>getonekit/okjs</code>', '4', '<code>.okjs</code> single-file component compilation.'],
        ['<code>getonekit/ssr</code>', '35', '<code>renderToString</code>, hydration, streaming.'],
        ['<code>getonekit/prerender</code>', '9', 'Prerender/SSG contract and file-map helpers.'],
        ['<code>getonekit/isr</code>', '17', 'ISR renderer, caches, revalidation.'],
        ['<code>getonekit/deployment</code>', '20', 'Sitemap, asset manifest, webhook HMAC, ISR headers.'],
        ['<code>getonekit/edge</code>', '12', 'Fetch-native edge handler and runtime assertions.'],
        ['<code>getonekit/rsc</code>', '13', 'Experimental RSC-style records (not React Flight).'],
        ['<code>getonekit/head</code>', '5', 'Document head / metadata manager.'],
        ['<code>getonekit/api</code>', '7', 'HTTP helpers: <code>request</code>, <code>get</code>, <code>post</code>…'],
        ['<code>getonekit/storage</code>', '4', 'Namespaced browser storage wrappers.'],
        ['<code>getonekit/a11y</code>', '10', 'Accessibility helpers (focus trap, landmarks, announce).'],
        ['<code>getonekit/animation</code>', '1', 'Animation helpers.'],
        ['<code>getonekit/ergonomics</code>', '6', 'Beginner layer: <code>state</code>, <code>derive</code>, <code>watchEffect</code>.'],
        ['<code>getonekit/web-components</code>', '5', 'Custom-element registration.'],
        ['<code>getonekit/testing</code>', '7', '<code>renderTest</code>, <code>fireEvent</code>, <code>waitFor</code>, cleanup.'],
        ['<code>getonekit/vite</code>', '10', 'Vite plugin: file routes, prerender, HMR.'],
      ]),
      h2('which-import', 'Which import should I use?'),
      list([
        '<strong>Applications:</strong> import from the root (<code>getonekit</code>). It is tree-shakeable with a truthful <code>sideEffects</code> allowlist.',
        '<strong>Size-sensitive or library code:</strong> import the feature subpath (<code>getonekit/reactive</code>, <code>getonekit/router</code>…) to make the boundary explicit.',
        '<strong>Types:</strong> declarations ship with the package, NodeNext/Node16-ready, with <code>.d.cts</code> siblings for CommonJS.',
      ]),
      h2('stability', 'Stability labels'),
      p('Core reactivity, components, router, store, query and forms are <strong>Stable</strong>. Streaming SSR, the secure route-data transport, prerender/SSG, ISR, file-route composition, RSC-style records, edge adapters, deployment helpers and the official provider integrations are <strong>Experimental</strong>. The unified route-data lifecycle RFC is deferred pending owner approval, so no RFC-dependent API is Stable. Export count is a cost, not a pitch — the pitch is one package, granular imports, and a Myanmar docs/course path.'),
      code('ts', `import { reactive, effect, VERSION } from 'getonekit';

console.log(VERSION); // '3.2.1'`),
    ],
  },
  {
    path: '/positioning',
    title: 'Positioning vs React & Vue',
    section: 'Reference',
    description: 'An honest comparison: where OneKit fits, where React or Vue is the better choice, and the known gaps.',
    keywords: 'positioning comparison react vue astro sveltekit tanstack hono honest gaps ecosystem',
    blocks: [
      p('OneKit is <strong>not a drop-in replacement</strong> for React or Vue. It is a TypeScript-first reactive runtime aimed at progressive adoption plus all-in-one full-stack primitives in a single package. This page is the honest version — including where you should choose something else.'),
      h2('decision-guide', 'When to choose what'),
      table(['You are building…', 'Choose', 'Why'], [
        ['Content site, mostly static, islands of interactivity', 'Astro', 'Zero-JS default is its home turf'],
        ['Svelte app with per-route rendering + form actions', 'SvelteKit', 'Mature adapters, JS-off forms'],
        ['React app, type-safe routing + server functions', 'TanStack Start', 'Typed RPC headline, Nitro deploy'],
        ['Backend API only, any runtime', 'Hono / Elysia', 'Fetch-standard / Bun-native, typed client'],
        ['Full-stack app, one framework, own runtime, granular imports, security helpers built in, Myanmar-first docs/course', '<strong>OneKit</strong>', '27 entrypoints, docs-verify gate, redis/deno-kv/vercel adapters, create-onekit starter'],
      ]),
      h2('comparison', 'OneKit vs React vs Vue'),
      table(['Aspect', 'OneKit JS 3.2.1', 'React', 'Vue'], [
        ['Philosophy', 'Progressive adoption + full-stack primitives in one package', 'UI library only; the rest comes from its ecosystem', 'Progressive UI framework, batteries-included'],
        ['Reactivity', 'Proxy-based (<code>reactive</code>, <code>computed</code>, <code>effect</code>, <code>watch</code>, <code>batch</code>)', 'Immutable state + Hooks (<code>useState</code>, <code>useEffect</code>)', 'Proxy-based (<code>ref</code>, <code>reactive</code>, <code>computed</code>, <code>watch</code>)'],
        ['UI / templating', 'Templates + directives, <code>.okjs</code> SFC, JSX/automatic JSX, VDOM <code>h()</code>', 'JSX/TSX', 'SFC (<code>.vue</code>) + optional JSX'],
        ['Built in', 'Router, store, QueryClient, forms, API server, security helpers, testing, CLI', 'Router/state/data/forms/backend are third-party choices', 'Vue Router and Pinia (official), plus Nuxt'],
        ['Backend & SSR', 'Fetch-compatible API server, SSR, SSG, ISR, edge adapters included', 'Needs a meta-framework (Next.js, Remix…)', 'Needs a meta-framework (Nuxt…)'],
        ['Ecosystem & jobs', 'Small', 'Largest', 'Very large'],
        ['Stability', 'Core Stable; SSR/ISR/edge/RSC-style Experimental', 'Production-proven', 'Production-proven'],
        ['Myanmar docs/course', '<strong>Yes — AtuThin ladder</strong>', 'No', 'No'],
      ]),
      h2('where-it-differs', 'Where the difference actually is'),
      list([
        '<strong>Reactivity model:</strong> React asks you to manage <code>useEffect</code> dependency arrays and <code>useMemo</code>/<code>useCallback</code> re-render control. OneKit auto-tracks like Vue, which reads more plainly, and keeps DOM/events/cleanup transparent rather than hidden.',
        '<strong>All-in-one vs modular:</strong> a React app typically adds react-router, zustand/redux, TanStack Query, react-hook-form and hono/express. OneKit ships <code>getonekit/router|query|forms</code>, <code>createApi</code>, and <code>sanitizeHTML</code>/CSP helpers built in.',
        '<strong>Full-stack &amp; edge:</strong> <code>createApi()</code>/<code>createServerApp()</code> speak the Web Fetch standard, so Node, Cloudflare Workers, Deno and Vercel connect with thin adapters.',
        '<strong>The real differentiator:</strong> Vue is progressive too. What sets OneKit apart is full-stack primitives in one package <em>plus</em> Myanmar docs/course (AtuThin + Mm Code ladder) — the part global frameworks cannot copy quickly.',
      ]),
      h2('picking', 'Picking between the three'),
      list([
        '<strong>OneKit</strong> — reactive UI + router + query + Fetch API server in one package with few external dependencies; your own tool, an internal dashboard, an experimental SaaS, a learning project, or you want the Myanmar docs/course path.',
        '<strong>React</strong> — large team, heavy use of third-party UI libraries, RSC/Next.js ecosystem, enterprise app.',
        '<strong>Vue</strong> — you want Proxy reactivity + SFC templates with a production-proven ecosystem (Nuxt, Pinia, VueUse) and full stability today.',
      ]),
      h2('honest-gaps', 'Honest gaps'),
      list([
        '<strong>No typed RPC / server functions yet</strong> — there is no end-to-end typed server-function RPC like TanStack Start or Hono <code>hc</code>.',
        '<strong>No JS-off form actions</strong> — <code>getonekit/forms</code> is client form state + validation; progressive-enhancement submission is not a feature today.',
        '<strong>Experimental server surface</strong> — streaming SSR, prerender/SSG, ISR, file routes, RSC-style records, edge adapters and deployment helpers are not Next.js/Nuxt-grade yet.',
        '<strong>QueryClient limits</strong> — <code>gcTime</code>/<code>maxEntries</code> eviction and the serial mutation queue are opt-in; queued mutations are in-memory only (no durable or cross-tab queue).',
        '<strong>Thin ecosystem</strong> — no equivalent of the shadcn/ui, MUI, Radix or charting-library bench React/Vue developers reach for, and a much smaller hiring pool.',
        '<strong>Bundle honesty</strong> — do not call OneKit lightweight from the root bundle alone (~188 KB minified); tree-shaken subpath imports are where it gets small.',
      ]),
      p('This site exists to close one of those gaps in public: a real documentation website built entirely with OneKit itself.'),
    ],
  },
  {
    path: '/changelog',
    title: 'Changelog — 3.2.1',
    section: 'Reference',
    description: 'What shipped in getonekit 3.2.1: the all-in-one backend foundation, hardening, and the new package name.',
    keywords: 'changelog release 3.2.1 notes version history getonekit create-onekit integrations',
    blocks: [
      h2('release-3-2-1', 'getonekit 3.2.1'),
      code('bash', `npm i getonekit@3.2.1
npx @zepalang/create-onekit my-app`),
      p('Version 3.2.1 continues the V3 production-hardening line and publishes under the new package name <code>getonekit</code> (the GitHub repository stays <code>hidecard/onekit-js</code>). The creator is <code>@zepalang/create-onekit@1.0.10</code>, and the official integrations publish as <code>@zepalang/onekit-redis</code>, <code>@zepalang/onekit-deno-kv</code> and <code>@zepalang/onekit-vercel-global-config</code> (all 0.1.0). Node floor is split: library/CLI <code>&gt;=20.19</code>; generated Vite 7 starters <code>^20.19.0 || &gt;=22.12.0</code>.'),
      h2('highlights', 'Highlights'),
      list([
        '<strong>All-in-one backend foundation:</strong> Fetch-compatible <code>createServerApp()</code>/<code>createApi()</code> with middleware, <code>validateBody()</code>, auth/session/token contracts, rate limiting (memory + Redis-backed), resource CRUD, and decorator-free <code>defineModule()</code>/<code>defineController()</code> composition.',
        '<strong>Driver-injected databases:</strong> SQLite, PostgreSQL, MySQL and MongoDB adapters wrap application-owned clients — no bundled native drivers.',
        '<strong>QueryClient depth:</strong> cache tags, revalidation aliases, persistence (incl. IndexedDB), cross-tab invalidation, opt-in <code>gcTime</code>/<code>maxEntries</code> eviction and the serial mutation queue.',
        '<strong>Router depth:</strong> nested typed layouts, file routes with generated declarations, route manifests, prefetch, loading/error boundaries, dehydrate/hydrate handoff.',
        '<strong>SSR/prerender/ISR:</strong> per-request context isolation, hydration diagnostics, streaming boundaries, deterministic prerendering, single-flight ISR with injectable caches and official Redis/Deno KV leases.',
        '<strong>Deployment helpers (Experimental):</strong> sitemap generation, asset-manifest rewriting, ISR response headers/observability, HMAC-SHA256 webhook sign/verify, streamed-route responses.',
        '<strong>Generated API reference:</strong> 27 entrypoints / 950 exports, with a docs-verify gate wired into prepublish.',
        '<strong>Hardening everywhere:</strong> reactive scheduler glitches, router guard/redirect edge cases, SSR injection boundaries, CLI diagnostics with stable error codes, four-browser Playwright matrix, and provider acceptance tests for the integrations.',
      ]),
      h2('upgrade-notes', 'Upgrade notes'),
      list([
        'Import specifiers move to <code>getonekit</code> and its subpaths (<code>getonekit/router</code>, <code>getonekit/query</code>, …).',
        'Pin the exact version you tested; Experimental surfaces may still change shape.',
        'Cache eviction and serial mutations are opt-in — defaults stay unbounded/concurrent for compatibility.',
        'The full changelog, including the 3.1.19 line and earlier, lives in <code>CHANGELOG.md</code> in the repository.',
      ]),
      tip('Try it', 'Scaffold an app with <code>npx @zepalang/create-onekit my-app</code>, or keep reading — the <a href="/quick-start">Quick Start</a> takes five minutes.'),
    ],
  },
];

export function pageByPath(path: string): Page {
  return PAGES.find((page) => page.path === path) ?? PAGES[0];
}
