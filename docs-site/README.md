# OneKit JS — Documentation Site

The official OneKit JS documentation website, built **only with OneKit
itself** (`getonekit@3.2.1`) + Tailwind CSS v4 + Vite — and written as
**`.okjs` single-file components**. No React, Vue, or any other UI
framework: routing (`getonekit/router`, history mode), reactive state,
search, the theme toggle, and the live counter/todo/cart/form/query
playgrounds are all OneKit, in `.okjs` files.

The site is bilingual: an **EN | မြန်မာ** toggle in the header switches
the UI chrome, playgrounds and page content between English and
Myanmar (Burmese) on the same routes, and search matches both
languages either way. See "Languages (English / Myanmar)" below.

## Develop

```bash
npm install
npm run dev
```

## Build

```bash
npm run build   # tsc --noEmit && vite build && prerender  →  dist/
npm run preview # serve the production build locally
```

The build ends with `scripts/prerender.mjs`, which writes a static
HTML file per route into `dist/` — all 20 English routes plus a
Myanmar mirror under `/mm/` — each with its real title, description,
canonical/hreflang, Open Graph/Twitter meta and the full readable
page content (headings, prose, tables, code), plus `sitemap.xml`
(40 URLs with language alternates) and `robots.txt`. Crawlers and
JS-off readers get real content instead of an empty SPA shell; with
JS, `src/main.ts` clears `#app` and mounts the live app over the
static copy, so routing, search, the language toggle and the
playgrounds behave exactly as before. A `/mm/...` landing selects
Myanmar and normalises to the canonical route before the app boots
(inline script in `index.html`). The prerenderer reads the same
`content.okjs` / `content-mm*.okjs` data modules the app imports
(script-block extraction + TypeScript transpile in Node), so there is
no second copy of the content to keep in sync. Set `SITE_URL` at
build time to override the canonical origin
(default `https://onekit-js-docs.vercel.app`).

`vite.config.ts` registers `oneKitVitePlugin()` from `getonekit/vite`,
which compiles every `.okjs` file. The plugin lazy-loads TypeScript
for that transform, so `typescript` is a devDependency of this package.

## Deploy (Vercel)

`vercel.json` is included (framework: vite, output: `dist`,
`cleanUrls` + `trailingSlash: false`, SPA rewrite to `index.html`).
Vercel serves the prerendered per-route files first and only falls
back to the rewrite for unknown routes. From this directory:

```bash
npx vercel        # preview deployment
npx vercel --prod # production
```

Or import the repository in Vercel and set the **Root Directory** to
`docs-site`. History routing needs the SPA rewrite (included) so deep
links such as `/router` and `/recommended-path` resolve.

## Structure

All application code is `.okjs`:

- `src/App.okjs` — app shell component: header/sidebar/main/footer
  template (interpolation, `ok-on`, `ok-model`, `ok-if`, `ok-bind`),
  history-mode router, bilingual search, theme + language toggles,
  TOC, code-block rendering and copy buttons, playground mounting,
  and the English/Myanmar UI-chrome strings.
- `src/content.okjs` — all 20 documentation pages (including the
  three tutorial pages) as named exports (`PAGES`, `SECTIONS`,
  `pageByPath`) from its script block. The `.okjs` compiler requires
  every file to be a component with a template block, so its default
  export is a never-mounted placeholder and its template is empty;
  the named exports are the real API.
- `src/content-mm.okjs` — derives the Myanmar pages (`PAGES_MM`,
  `SECTIONS_MM`, `TRANSLATION_STATS`) from `PAGES` plus the
  translation dictionaries; same placeholder-default pattern.
- `src/content-mm-a.okjs` / `src/content-mm-b.okjs` — the Myanmar
  translation dictionaries (`MM_A` / `MM_B`, ten pages each), keyed
  by page path. All 20 pages are fully translated
  (`TRANSLATION_STATS`: 322/322 non-code blocks, 100%); a page that
  later gains an untranslated block shows a banner in Myanmar mode
  until its dictionary entry catches up.
- `src/components/CounterPlayground.okjs` — reactive + effect + watch.
- `src/components/TodoPlayground.okjs` — reactive list + `computed`.
- `src/components/CartPlayground.okjs` — computed subtotal/tax/total.
- `src/components/FormPlayground.okjs` — `createForm` validation.
- `src/components/QueryPlayground.okjs` — `QueryClient` cache.
- `src/style.css` — Tailwind v4 theme + documentation prose styles
  (with an `@source` directive so Tailwind scans `.okjs` files),
  the Noto Sans Myanmar webfont, and `html.lang-mm` typography
  (taller Burmese line-height, no letter-spacing).

The only non-`.okjs` source files, and why:

- `src/main.ts` — **the entry exception.** The `.okjs` compiler
  contract makes a `.okjs` file a component, not an entrypoint:
  something must import the root component and mount it. `main.ts`
  does only that (import styles, register + create + mount `App.okjs`,
  HMR dispose) — the same pattern as `examples/okjs-counter`. No
  application logic lives there.
- `vite.config.ts` — Vite/plugin configuration (build tooling),
  including a preview-only middleware that serves the prerendered
  per-route files before the SPA fallback, mirroring Vercel.
- `scripts/prerender.mjs` — build-time prerender/SSG + sitemap/robots
  generation described under "Build" above.
- `src/okjs.d.ts`, `src/vite-env.d.ts` — type declarations only.
- `index.html` — the HTML shell Vite requires.

## Languages (English / Myanmar)

The header **EN | မြန်မာ** toggle switches language in place — same
route, no navigation — and persists the choice in `localStorage`
(`onekit-docs-lang`; `index.html` applies it before first paint,
like the theme, and sets `<html lang="my">` + a `lang-mm` class).
Routes are identical in both languages, and code blocks stay
English verbatim.

- **UI chrome + playgrounds** are fully translated: shell strings
  live in the `UI` dict in `App.okjs`; each playground carries its
  own strings and reads the saved language when it (re)mounts.
- **Page content** comes from `PAGES_MM` in `src/content-mm.okjs`,
  derived from the English `PAGES` and the dictionaries in
  `src/content-mm-a.okjs` / `src/content-mm-b.okjs`. A page with any
  untranslated block shows a "translation in progress" banner in
  Myanmar mode; it disappears automatically once the page is fully
  translated. Coverage is exported as `TRANSLATION_STATS`
  (translated vs total **non-code blocks** across all pages;
  titles/descriptions and code are not counted).
- **Search** (and the sidebar filter) match **both** languages
  regardless of UI language — title, keywords, description/section,
  body text and code, ranked in that order — and display results in
  the current language.

### Adding a translation

Add an entry to `MM_A` or `MM_B` (each file's header lists its
pages) keyed by the page path, with the translated `title`,
`description`, optional extra Burmese `keywords`, and a `blocks`
array aligned to the **non-code** blocks of the English page, in
order (code blocks get no entry — they are reused as-is):

| English block | Dictionary entry |
| --- | --- |
| `h2` / `h3` | string (heading text; anchor id is kept) |
| `p` | string (HTML) |
| `list` | string[] (same length) |
| `callout` | `{ title, html }` |
| `table` | `{ head, rows }` (same dimensions) |
| `playground` | `{ title, blurb }` |
| `cards` | `{ cards: [{ title, html }] }` (hrefs come from English) |

Use `null` for a not-yet-translated block. Null, missing or
shape-mismatched entries keep the English block and count as
untranslated; extra entries are ignored, so a partial translation
can never break a page.

## Template limitations (verified against getonekit@3.2.1)

The shell and playground controls use template syntax wherever it
works. Three engine limits force one honest exception — a custom
`ok-html` directive registered in `App.okjs` through the public
`registerDirective` API (`getonekit/template`), used only for trusted,
site-authored markup:

1. **No built-in raw-HTML directive**, and the template sanitizer
   strips `svg`/`pre`/`code`/`dl`/`figure` elements (with their
   children) plus attributes outside its allowlist (`for`,
   `autocomplete`, `maxlength`, `novalidate`, …). Docs prose, code
   blocks, icons and the hero therefore render via `ok-html`;
   `FormPlayground.okjs` restores `label[for]`, `autocomplete` and
   `noValidate` in `mounted()`.
2. **Directives inside `ok-for` items do not attach**: directive
   attributes are stripped before the item template is cloned, so
   only `{{item.field}}` interpolation works inside a repeated item —
   no `ok-bind.href`/`ok-bind.checked`/`ok-on` per row, and component
   state/methods are not in scope inside items. Nested `ok-for`
   (sections → pages) also fails. Dynamic lists with links or
   per-row controls (sidebar nav, search results, TOC, todo rows,
   cart rows) therefore render via `ok-html` from reactive state,
   with event delegation on the container. `ok-for` itself does
   update reactively for interpolation-only lists.
3. **`.okjs` block parsing is regex-based**: a literal script/template
   tag or a default-export line inside a code sample would be
   mistaken for a real block (the compiler replaces the *first*
   default export). The two affected samples in `content.okjs` use
   unicode escapes (`\u003c`, `\u0020`) that render back to the exact
   original text.

One cost to know: the `.okjs` compiler emits
`import { defineComponent } from 'getonekit'` (the package root), so
the bundle includes root-entry code the previous subpath-only version
avoided. With the beginner/tutorial expansion and the full Myanmar
translation in the same chunk, the production build measures
459.6 kB JS (118.3 kB gzip) and 45.2 kB CSS (8.2 kB gzip). If that
matters more than instant language switching, the Myanmar
dictionaries are the natural code-split point (lazy-load on first
toggle/search) — not done yet.
