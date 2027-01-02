// OneKit JS documentation site — built ONLY with OneKit itself + Tailwind CSS.
// Routing: getonekit/router (history mode, real routes).
// State: getonekit/reactive. Playgrounds: reactive/computed/watch,
// getonekit/forms, getonekit/query. No React/Vue/other UI framework.
import { reactive, effect, computed } from 'getonekit/reactive';
import { createRouter } from 'getonekit/router';
// Version from the installed package itself. Subpath imports only in this app:
// importing the root entrypoint just for VERSION cost ~30 kB in our build,
// which is exactly why the docs recommend granular entrypoints.
import { version as VERSION } from 'getonekit/package.json';
import { PAGES, SECTIONS, pageByPath, type Block, type Page } from './content';
import { mountPlayground, type PlaygroundId } from './playgrounds';
import './style.css';

const GITHUB_URL = 'https://github.com/hidecard/onekit-js';
const NPM_URL = 'https://www.npmjs.com/package/getonekit';

/* ------------------------------------------------------------------ state */
const ui = reactive({
  path: '/',
  query: '',
  dark: document.documentElement.classList.contains('dark'),
  sidebarOpen: false,
  searchOpen: false,
});

const currentPage = computed(() => pageByPath(ui.path));
const searchResults = computed(() => {
  const q = ui.query.trim().toLowerCase();
  if (!q) return [] as Page[];
  const score = (page: Page) =>
    page.title.toLowerCase().includes(q) ? 0
    : page.keywords.toLowerCase().includes(q) ? 1
    : `${page.section} ${page.description}`.toLowerCase().includes(q) ? 2
    : 3;
  return PAGES.filter((page) => score(page) < 3)
    .sort((a, b) => score(a) - score(b))
    .slice(0, 8);
});

/* ------------------------------------------------------------------ icons */
const icon = (paths: string, cls = 'h-5 w-5') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  menu: icon('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  close: icon('<path d="M18 6 6 18M6 6l12 12"/>'),
  search: icon('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>', 'h-4 w-4'),
  sun: icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: icon('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>'),
  copy: icon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 'h-4 w-4'),
  check: icon('<path d="M20 6 9 17l-5-5"/>', 'h-4 w-4'),
  arrowLeft: icon('<path d="m12 19-7-7 7-7M19 12H5"/>', 'h-4 w-4'),
  arrowRight: icon('<path d="M5 12h14m-7-7 7 7-7 7"/>', 'h-4 w-4'),
  zap: icon('<path d="M13 2 3 14h7l-1 8 10-12h-7l1-8Z"/>', 'h-4 w-4'),
  github: icon(
    '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  ),
};

/* ------------------------------------------------------------- code blocks */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const KEYWORDS =
  /\b(import|from|export|const|let|var|function|return|await|async|new|if|else|for|of|in|typeof|instanceof|class|extends|type|interface|void|null|undefined|true|false|this|throw|try|catch|finally)\b/;

function highlight(codeText: string, lang: string): string {
  if (lang === 'bash' || lang === 'text') return escapeHtml(codeText);
  const tokenRe =
    /(\/\/[^\n]*|<!--[\s\S]*?-->)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(\d[\d_]*(?:\.\d+)?)\b|([A-Za-z_$][\w$]*)(?=\s*\()/g;
  let out = '';
  let last = 0;
  for (const match of codeText.matchAll(tokenRe)) {
    const index = match.index ?? 0;
    out += escapeHtml(codeText.slice(last, index)).replace(
      new RegExp(KEYWORDS.source, 'g'),
      '<span class="tok-kw">$1</span>',
    );
    const [whole, comment, str, num, fn] = match;
    if (comment) out += `<span class="tok-com">${escapeHtml(whole)}</span>`;
    else if (str) out += `<span class="tok-str">${escapeHtml(whole)}</span>`;
    else if (num) out += `<span class="tok-num">${escapeHtml(whole)}</span>`;
    else if (fn) out += `<span class="tok-fn">${escapeHtml(whole)}</span>`;
    last = index + whole.length;
  }
  out += escapeHtml(codeText.slice(last)).replace(new RegExp(KEYWORDS.source, 'g'), '<span class="tok-kw">$1</span>');
  return out;
}

let codeSeq = 0;
const codeStore = new Map<string, string>();

function renderBlock(block: Block): string {
  switch (block.kind) {
    case 'h2':
      return `<h2 id="${block.id}">${escapeHtml(block.text)}</h2>`;
    case 'h3':
      return `<h3 id="${block.id}">${escapeHtml(block.text)}</h3>`;
    case 'p':
      return `<p>${block.html}</p>`;
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      return `<${tag}>${block.items.map((item) => `<li>${item}</li>`).join('')}</${tag}>`;
    }
    case 'code': {
      const id = `code-${++codeSeq}`;
      codeStore.set(id, block.code);
      return `
      <figure class="code-block">
        <figcaption class="flex items-center justify-between border-b border-slate-800 px-4 py-2">
          <span class="font-mono text-xs text-slate-400">${escapeHtml(block.title ?? block.lang)}</span>
          <button type="button" data-copy="${id}" class="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white" aria-label="Copy code">
            ${ICONS.copy}<span>Copy</span>
          </button>
        </figcaption>
        <pre><code>${highlight(block.code, block.lang)}</code></pre>
      </figure>`;
    }
    case 'callout': {
      const tones = {
        note: 'border-brand-200 bg-brand-50 text-brand-900 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-100',
        tip: 'border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-500/30 dark:bg-teal-500/10 dark:text-teal-100',
        warn: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100',
      } as const;
      return `<aside class="my-6 rounded-xl border px-4 py-3 ${tones[block.tone]}">
        <p class="!my-1 font-semibold">${escapeHtml(block.title)}</p>
        <p class="!my-1 leading-7 opacity-90">${block.html}</p>
      </aside>`;
    }
    case 'table':
      return `<div class="table-wrap"><table>
        <thead><tr>${block.head.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead>
        <tbody>${block.rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>`;
    case 'playground':
      return `<section class="my-8 scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800">
        <header class="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <span class="text-accent-500">${ICONS.zap}</span>
          <h3 class="!m-0 text-sm font-semibold text-slate-900 dark:text-white">${escapeHtml(block.title)}</h3>
          <span class="ml-auto rounded-full bg-teal-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">Live · OneKit</span>
        </header>
        <div class="px-4 pt-3 text-sm leading-6 text-slate-600 dark:text-slate-400">${block.blurb}</div>
        <div class="p-4" data-playground="${block.id}"></div>
      </section>`;
    case 'cards':
      return `<div class="my-6 grid gap-4 sm:grid-cols-2">${block.cards
        .map(
          (card) => `<a href="${card.href}" class="group rounded-2xl border border-slate-200 p-5 no-underline transition hover:border-brand-300 hover:shadow-md dark:border-slate-800 dark:hover:border-brand-500/50">
            <span class="font-semibold text-slate-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">${escapeHtml(card.title)}</span>
            <span class="mt-1 block text-sm leading-6 text-slate-600 dark:text-slate-400">${card.html}</span>
          </a>`,
        )
        .join('')}</div>`;
  }
}

/* ------------------------------------------------------------------- shell */
const app = document.querySelector<HTMLElement>('#app')!;
app.innerHTML = `
  <a href="/quick-start" class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-white">Skip to Quick Start</a>
  <header class="fixed inset-x-0 top-0 z-50 border-b border-slate-200/80 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-[#0b1220]/85">
    <div class="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 sm:px-6">
      <button type="button" data-action="menu" class="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800" aria-label="Open navigation">${ICONS.menu}</button>
      <a href="/" class="flex items-center gap-2.5" aria-label="OneKit JS documentation home">
        <img src="/logo.png" alt="" class="h-9 w-9 shrink-0 rounded-lg" width="36" height="36" />
        <span class="hidden text-lg font-bold tracking-tight text-slate-900 min-[420px]:inline dark:text-white">OneKit <span class="text-brand-600 dark:text-brand-400">JS</span></span>
        <span class="hidden rounded-full bg-brand-50 px-2 py-0.5 font-mono text-xs font-semibold text-brand-700 sm:inline dark:bg-brand-500/15 dark:text-brand-300">v${VERSION}</span>
      </a>
      <nav class="ml-6 hidden items-center gap-1 text-sm font-medium text-slate-600 md:flex dark:text-slate-300" aria-label="Primary">
        <a class="rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white" href="/quick-start">Learn</a>
        <a class="rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white" href="/api">API</a>
        <a class="rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white" href="/positioning">Why OneKit</a>
        <a class="rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white" href="/changelog">Changelog</a>
      </nav>
      <div class="relative ml-auto w-full min-w-0 max-w-xs">
        <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">${ICONS.search}</span>
        <input data-search type="search" placeholder="Search docs…  ( / )" aria-label="Search documentation"
          class="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-800 dark:bg-slate-900 dark:text-white dark:focus:bg-slate-900" />
        <div data-search-results class="absolute inset-x-0 top-full z-50 mt-2 hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"></div>
      </div>
      <button type="button" data-action="theme" class="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label="Toggle color theme"></button>
      <a href="${NPM_URL}" target="_blank" rel="noreferrer" class="hidden rounded-lg px-2 py-1 font-mono text-sm font-bold text-red-600 hover:bg-red-50 sm:block dark:text-red-400 dark:hover:bg-red-500/10" aria-label="OneKit on npm">npm</a>
      <a href="${GITHUB_URL}" target="_blank" rel="noreferrer" class="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label="OneKit on GitHub">${ICONS.github}</a>
    </div>
  </header>

  <div data-backdrop class="fixed inset-0 z-40 hidden bg-slate-950/50 lg:hidden"></div>
  <div class="mx-auto grid max-w-[1440px] px-4 pt-16 sm:px-6 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_230px]">
    <aside data-sidebar class="rail fixed inset-y-0 left-0 z-40 w-72 -translate-x-full overflow-y-auto border-r border-slate-200 bg-white px-4 pb-10 pt-20 transition-transform lg:sticky lg:top-16 lg:z-0 lg:h-[calc(100vh-4rem)] lg:w-auto lg:translate-x-0 lg:border-r-0 lg:px-0 lg:pr-6 lg:pt-8 dark:border-slate-800 dark:bg-[#0b1220] lg:dark:bg-transparent" aria-label="Documentation navigation">
      <nav data-nav></nav>
      <div class="mt-8 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <p class="text-sm font-semibold text-slate-900 dark:text-white">Built with OneKit</p>
        <p class="mt-1 text-[13px] leading-5 text-slate-500 dark:text-slate-400">This site runs on <code class="font-mono text-brand-600 dark:text-brand-300">getonekit@${VERSION}</code> + Tailwind CSS. No React, no Vue.</p>
        <a href="/positioning" class="mt-2 inline-block text-[13px] font-semibold text-brand-600 hover:underline dark:text-brand-300">Why dogfood? →</a>
      </div>
    </aside>
    <main class="min-w-0 px-0 py-8 lg:px-10 lg:py-10">
      <article data-page class="doc mx-auto max-w-3xl"></article>
      <footer class="mx-auto mt-16 max-w-3xl border-t border-slate-200 pt-6 pb-4 text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <p>OneKit JS ${VERSION} · MIT licensed · <a class="font-medium text-brand-600 hover:underline dark:text-brand-300" href="${GITHUB_URL}" target="_blank" rel="noreferrer">GitHub</a> ·
        <a class="font-medium text-brand-600 hover:underline dark:text-brand-300" href="${NPM_URL}" target="_blank" rel="noreferrer">npm i getonekit</a></p>
        <p class="mt-1">Documentation examples are taken from the repository guides. Experimental surfaces are labelled as such.</p>
      </footer>
    </main>
    <aside class="rail sticky top-16 hidden h-[calc(100vh-4rem)] overflow-y-auto py-10 pl-2 xl:block" aria-label="On this page">
      <p class="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">On this page</p>
      <nav data-toc></nav>
    </aside>
  </div>`;

const navEl = app.querySelector<HTMLElement>('[data-nav]')!;
const pageEl = app.querySelector<HTMLElement>('[data-page]')!;
const tocEl = app.querySelector<HTMLElement>('[data-toc]')!;
const sidebarEl = app.querySelector<HTMLElement>('[data-sidebar]')!;
const backdropEl = app.querySelector<HTMLElement>('[data-backdrop]')!;
const searchInput = app.querySelector<HTMLInputElement>('[data-search]')!;
const searchResultsEl = app.querySelector<HTMLElement>('[data-search-results]')!;
const themeBtn = app.querySelector<HTMLButtonElement>('[data-action="theme"]')!;

/* --------------------------------------------------------------- rendering */
function renderNav(): void {
  const q = ui.query.trim().toLowerCase();
  navEl.innerHTML = SECTIONS.map((section) => {
    const pages = PAGES.filter(
      (page) =>
        page.section === section &&
        (!q || `${page.title} ${page.keywords} ${page.description}`.toLowerCase().includes(q)),
    );
    if (!pages.length) return '';
    return `<div class="mb-6">
      <p class="mb-2 px-3 text-xs font-bold uppercase tracking-wider text-slate-400">${section}</p>
      ${pages
        .map(
          (page) =>
            `<a href="${page.path}" class="nav-link ${page.path === ui.path ? 'active' : ''}" ${page.path === ui.path ? 'aria-current="page"' : ''}>${escapeHtml(page.title)}</a>`,
        )
        .join('')}
    </div>`;
  }).join('') || '<p class="px-3 text-sm text-slate-500">No pages match your search.</p>';
}

function heroHtml(): string {
  const installId = `code-${++codeSeq}`;
  codeStore.set(installId, 'npm i getonekit');
  return `
  <section class="relative mb-10 overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-teal-500 px-6 py-10 text-white sm:px-10">
    <div class="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-white/10"></div>
    <div class="pointer-events-none absolute -bottom-16 right-32 h-40 w-40 rounded-full bg-white/10"></div>
    <img src="/logo.png" alt="OneKit JS logo" class="h-16 w-16 rounded-2xl shadow-lg" width="64" height="64" />
    <h1 class="mt-5 max-w-xl text-4xl font-extrabold tracking-tight sm:text-5xl">Reactive UI, router, store and forms.<br />One package, honest labels.</h1>
    <p class="mt-4 max-w-xl text-base leading-7 !text-brand-50">A TypeScript-first reactive UI runtime with router, store, QueryClient and forms in one package — plus a Fetch-compatible server API. Streaming SSR, prerender/SSG, ISR and edge adapters are Experimental, not Next.js/Nuxt-grade yet. This docs site is built with OneKit itself.</p>
    <div class="mt-6 flex flex-wrap items-center gap-3">
      <a href="/quick-start" class="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold !text-brand-700 shadow !no-underline hover:bg-brand-50">Get started ${ICONS.arrowRight}</a>
      <span class="inline-flex items-center gap-2 rounded-xl bg-slate-950/40 px-4 py-2.5 font-mono text-sm">
        npm i getonekit
        <button type="button" data-copy="${installId}" class="rounded p-1 hover:bg-white/20" aria-label="Copy install command">${ICONS.copy}</button>
      </span>
    </div>
    <dl class="mt-8 flex flex-wrap gap-x-10 gap-y-3 text-sm">
      <div><dt class="text-brand-100">Version</dt><dd class="font-mono text-lg font-bold">${VERSION}</dd></div>
      <div><dt class="text-brand-100">Entrypoints</dt><dd class="font-mono text-lg font-bold">27</dd></div>
      <div><dt class="text-brand-100">Documented exports</dt><dd class="font-mono text-lg font-bold">950</dd></div>
      <div><dt class="text-brand-100">UI framework deps</dt><dd class="font-mono text-lg font-bold">0</dd></div>
    </dl>
  </section>`;
}

let playgroundCleanups: Array<() => void> = [];
let tocObserver: IntersectionObserver | null = null;

function renderPage(page: Page): void {
  playgroundCleanups.forEach((cleanup) => cleanup());
  playgroundCleanups = [];
  tocObserver?.disconnect();
  codeStore.clear();

  const index = PAGES.indexOf(page);
  const prev = PAGES[index - 1];
  const next = PAGES[index + 1];
  const pager = `
    <nav class="mt-14 grid gap-4 border-t border-slate-200 pt-8 sm:grid-cols-2 dark:border-slate-800" aria-label="Pagination">
      ${prev ? `<a href="${prev.path}" class="group rounded-2xl border border-slate-200 p-4 no-underline transition hover:border-brand-300 dark:border-slate-800 dark:hover:border-brand-500/50">
        <span class="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-400">${ICONS.arrowLeft} Previous</span>
        <span class="mt-1 block font-semibold text-slate-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">${escapeHtml(prev.title)}</span></a>` : '<span></span>'}
      ${next ? `<a href="${next.path}" class="group rounded-2xl border border-slate-200 p-4 text-right no-underline transition hover:border-brand-300 dark:border-slate-800 dark:hover:border-brand-500/50">
        <span class="flex items-center justify-end gap-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Next ${ICONS.arrowRight}</span>
        <span class="mt-1 block font-semibold text-slate-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">${escapeHtml(next.title)}</span></a>` : '<span></span>'}
    </nav>`;

  pageEl.innerHTML = `
    <div class="page-enter">
      ${page.path === '/' ? heroHtml() : ''}
      <p class="text-sm font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">${escapeHtml(page.section)}</p>
      <h1 class="mt-2 text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">${escapeHtml(page.title)}</h1>
      <p class="mt-3 text-lg leading-8 text-slate-600 dark:text-slate-400">${escapeHtml(page.description)}</p>
      <div class="mt-4 border-b border-slate-200 pb-2 dark:border-slate-800"></div>
      ${page.blocks.map(renderBlock).join('')}
      ${pager}
    </div>`;

  document.title = page.path === '/' ? 'OneKit JS — Documentation' : `${page.title} · OneKit JS`;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (meta) meta.content = page.description;

  pageEl.querySelectorAll<HTMLElement>('[data-playground]').forEach((el) => {
    playgroundCleanups.push(mountPlayground(el.dataset.playground as PlaygroundId, el));
  });

  // Right rail: on-this-page TOC with scrollspy.
  const headings = page.blocks.filter(
    (block): block is Extract<Block, { kind: 'h2' }> => block.kind === 'h2',
  );
  tocEl.innerHTML = headings
    .map((heading) => `<a href="#" data-toc-target="${heading.id}" class="toc-link">${escapeHtml(heading.text)}</a>`)
    .join('');
  tocObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        tocEl.querySelectorAll('.toc-link').forEach((link) => {
          link.classList.toggle('active', (link as HTMLElement).dataset.tocTarget === entry.target.id);
        });
      }
    },
    { rootMargin: '-80px 0px -70% 0px' },
  );
  headings.forEach((heading) => {
    const el = document.getElementById(heading.id);
    if (el) tocObserver?.observe(el);
  });
}

/* ------------------------------------------------------------------ router */
const router = createRouter(
  PAGES.map((page) => ({ path: page.path, meta: { title: page.title } })),
  {
    mode: 'history',
    notFound: { path: '*', handler: () => { ui.path = '/'; } },
    scrollBehavior: () => window.scrollTo({ top: 0 }),
  },
);
router.subscribe((to) => {
  ui.path = to.path;
  ui.sidebarOpen = false;
});

/* ----------------------------------------------------------------- effects */
effect(() => {
  renderNav();
});
effect(() => {
  renderPage(currentPage.value);
});
effect(() => {
  document.documentElement.classList.toggle('dark', ui.dark);
  themeBtn.innerHTML = ui.dark ? ICONS.sun : ICONS.moon;
  try {
    localStorage.setItem('onekit-docs-theme', ui.dark ? 'dark' : 'light');
  } catch {
    /* storage unavailable */
  }
});
effect(() => {
  sidebarEl.classList.toggle('-translate-x-full', !ui.sidebarOpen);
  backdropEl.classList.toggle('hidden', !ui.sidebarOpen);
});
effect(() => {
  const results = searchResults.value;
  const show = ui.searchOpen && ui.query.trim().length > 0;
  searchResultsEl.classList.toggle('hidden', !show);
  if (!show) return;
  searchResultsEl.innerHTML = results.length
    ? results
        .map(
          (page) => `<a href="${page.path}" data-search-hit class="block px-4 py-3 transition hover:bg-slate-50 dark:hover:bg-slate-800">
            <span class="block text-sm font-semibold text-slate-900 dark:text-white">${escapeHtml(page.title)}
              <span class="ml-2 text-xs font-medium uppercase tracking-wide text-slate-400">${escapeHtml(page.section)}</span></span>
            <span class="mt-0.5 block truncate text-[13px] text-slate-500 dark:text-slate-400">${escapeHtml(page.description)}</span>
          </a>`,
        )
        .join('')
    : '<p class="px-4 py-3 text-sm text-slate-500">No results. Try “router”, “query” or “forms”.</p>';
});

/* ------------------------------------------------------------------ events */
app.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const anchor = target.closest<HTMLAnchorElement>('a[href^="/"]');
  if (anchor && !anchor.target && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    void router.navigate(anchor.getAttribute('href')!);
  }
  if (target.closest('[data-action="menu"]')) ui.sidebarOpen = true;
  if (target === backdropEl) ui.sidebarOpen = false;
  if (target.closest('[data-action="theme"]')) ui.dark = !ui.dark;

  const tocLink = target.closest<HTMLElement>('[data-toc-target]');
  if (tocLink) {
    event.preventDefault();
    document.getElementById(tocLink.dataset.tocTarget!)?.scrollIntoView({ behavior: 'smooth' });
  }

  if (target.closest('[data-search-hit]')) {
    ui.searchOpen = false;
    ui.query = '';
    searchInput.value = '';
  }

  const copyBtn = target.closest<HTMLElement>('[data-copy]');
  if (copyBtn) {
    const text = codeStore.get(copyBtn.dataset.copy!) ?? '';
    const done = () => {
      const original = copyBtn.innerHTML;
      copyBtn.innerHTML = `${ICONS.check}<span>Copied</span>`;
      setTimeout(() => { copyBtn.innerHTML = original; }, 1600);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(done).catch(done);
    } else {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      done();
    }
  }
});

searchInput.addEventListener('input', () => {
  ui.query = searchInput.value;
  ui.searchOpen = true;
});
searchInput.addEventListener('focus', () => {
  ui.searchOpen = true;
});
searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    const first = searchResults.value[0];
    if (first) {
      void router.navigate(first.path);
      ui.searchOpen = false;
      ui.query = '';
      searchInput.value = '';
      searchInput.blur();
    }
  }
  if (event.key === 'Escape') {
    ui.searchOpen = false;
    ui.query = '';
    searchInput.value = '';
    searchInput.blur();
  }
});
document.addEventListener('click', (event) => {
  if (!(event.target as HTMLElement).closest('[data-search], [data-search-results]')) ui.searchOpen = false;
});
document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
  if (!typing && (event.key === '/' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'))) {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === 'Escape') ui.sidebarOpen = false;
});

// Follow the OS theme until the reader makes an explicit choice.
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
  try {
    if (!localStorage.getItem('onekit-docs-theme')) ui.dark = event.matches;
  } catch {
    ui.dark = event.matches;
  }
});

void router.start().then((match) => {
  if (match) ui.path = match.location.path;
});
