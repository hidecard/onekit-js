# OneKit JS — Documentation Site

The official OneKit JS documentation website, built **only with OneKit
itself** (`getonekit@3.2.1`) + Tailwind CSS v4 + Vite — and written as
**`.okjs` single-file components**. No React, Vue, or any other UI
framework: routing (`getonekit/router`, history mode), reactive state,
search, the theme toggle, and the live counter/todo/cart/form/query
playgrounds are all OneKit, in `.okjs` files.

## Develop

```bash
npm install
npm run dev
```

## Build

```bash
npm run build   # tsc --noEmit && vite build  →  dist/
npm run preview # serve the production build locally
```

`vite.config.ts` registers `oneKitVitePlugin()` from `getonekit/vite`,
which compiles every `.okjs` file. The plugin lazy-loads TypeScript
for that transform, so `typescript` is a devDependency of this package.

## Deploy (Vercel)

`vercel.json` is included (framework: vite, output: `dist`, SPA rewrite
to `index.html`). From this directory:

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
  history-mode router, search, theme, TOC, code-block rendering and
  copy buttons, playground mounting.
- `src/content.okjs` — all 17 documentation pages as named exports
  (`PAGES`, `SECTIONS`, `pageByPath`) from its script block. The
  `.okjs` compiler requires every file to be a component with a
  template block, so its default export is a never-mounted placeholder
  and its template is empty; the named exports are the real API.
- `src/components/CounterPlayground.okjs` — reactive + effect + watch.
- `src/components/TodoPlayground.okjs` — reactive list + `computed`.
- `src/components/CartPlayground.okjs` — computed subtotal/tax/total.
- `src/components/FormPlayground.okjs` — `createForm` validation.
- `src/components/QueryPlayground.okjs` — `QueryClient` cache.
- `src/style.css` — Tailwind v4 theme + documentation prose styles
  (with an `@source` directive so Tailwind scans `.okjs` files).

The only non-`.okjs` source files, and why:

- `src/main.ts` — **the entry exception.** The `.okjs` compiler
  contract makes a `.okjs` file a component, not an entrypoint:
  something must import the root component and mount it. `main.ts`
  does only that (import styles, register + create + mount `App.okjs`,
  HMR dispose) — the same pattern as `examples/okjs-counter`. No
  application logic lives there.
- `vite.config.ts` — Vite/plugin configuration (build tooling).
- `src/okjs.d.ts`, `src/vite-env.d.ts` — type declarations only.
- `index.html` — the HTML shell Vite requires.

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
avoided — measured 183.5 kB JS (57.9 kB gzip) vs 148.0 kB before,
CSS essentially unchanged at 43.4 kB.
