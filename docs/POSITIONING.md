# OneKit JS — positioning one-pager

Approved by Smith 2026-12-26; React/Vue comparison added 2027-01-02.
No feature claim below that the tree does not contain — see "honest
gaps" at the end.

## One line

OneKit JS is a full-stack JavaScript/TypeScript framework with its own
runtime — reactive UI, router, query, SSR/prerender, forms, security
helpers and deployment adapters in one package with granular entrypoints,
no React/Svelte/Vue dependency underneath. Node floor is **>=20.19**
(decided; `engines` in `package.json`). Published release is 3.1.19;
3.2.1 is the release candidate in this tree, not yet on npm
(verified 2027-01-02).

## When to choose OneKit (decision guide, not feature list)

| You are building… | Choose | Why |
|---|---|---|
| Content site, mostly static, islands of interactivity | Astro | Zero-JS default is its home turf |
| Svelte app with per-route rendering + form actions | SvelteKit | Mature adapters, JS-off forms |
| React app, type-safe routing + server functions | TanStack Start | Typed RPC headline, Nitro deploy |
| Backend API only, any runtime | Hono / Elysia | Fetch-standard / Bun-native, typed client |
| Full-stack app, one framework, own runtime, granular imports (`@zepalang/onekit-js/router`, `/query`, `/forms`…), security helpers built in, Myanmar-first docs/course path | **OneKit** | 27 public entrypoints (root + 26 feature subpaths; the `exports` map also carries `./cli/create` and `./package.json`), 530 tests, docs-verify gate, adapters for redis/deno-kv/vercel-global-config, create-onekit starter |

## OneKit vs React vs Vue

Versions verified 2027-01-02 against the npm registry: React
**19.3.1**, Vue **3.5.49**, OneKit published **3.1.19** (RC 3.2.1 in
this tree). OneKit is not a drop-in replacement for either — it is a
TypeScript-first reactive runtime aimed at progressive adoption plus
all-in-one full-stack primitives in a single package.

| Aspect | OneKit JS (3.1.19 / RC 3.2.1) | React (19.3.1) | Vue (3.5.49) |
|---|---|---|---|
| Philosophy | Progressive adoption + full-stack primitives in one package | UI library only; the rest comes from its ecosystem | Progressive UI framework, batteries-included |
| Reactivity | Proxy-based (`reactive`, `computed`, `effect`, `watch`, `batch`) | Immutable state + Hooks (`useState`, `useEffect`) | Proxy-based (`ref`, `reactive`, `computed`, `watch`) |
| UI / templating | Templates + directives, `.okjs` SFC, JSX/automatic JSX, VDOM `h()` | JSX/TSX | SFC (`.vue`) + optional JSX |
| Built in | Router, store, QueryClient, forms, API server, security helpers, testing, CLI | Router/state/data/forms/backend are third-party choices | Vue Router and Pinia (official), plus Nuxt |
| Backend & SSR | Fetch-compatible API server, SSR, SSG, ISR, edge adapters included | Needs a meta-framework (Next.js, Remix…) | Needs a meta-framework (Nuxt…) |
| Ecosystem & jobs | Small | Largest | Very large |
| Stability | Core Stable; SSR/ISR/edge/RSC-style Experimental | Production-proven | Production-proven |
| Myanmar docs/course | **Yes — AtuThin ladder** | No | No |

### Bundle size (measured 2027-01-02)

| File | Size | gzip |
|---|---|---|
| `dist/onekit.esm.js` (full root bundle) | 465 KB | ~107 KB |
| `dist/onekit.esm.min.js` | 188 KB | ~58 KB |
| `dist/onekit.js` (browser) | 519 KB | ~111 KB |

Do not call OneKit lightweight from the root bundle alone — it is
large. ESM consumers get per-module output (`dist/esm/`) with a
truthful `sideEffects` allowlist, so tree-shaking works: importing
only `{ reactive, effect }` measures ~4.0 KB minified / ~1.7 KB gzip
(Rollup, 2027-01-02), down from ~52 KB / ~16 KB gzip before. esbuild
keeps the allowlisted effectful modules for root imports (~43 KB /
~14 KB gzip); the `@zepalang/onekit-js/reactive` subpath measures ~9.5 KB /
~3.7 KB gzip there.

### Where the difference actually is

- **Reactivity model:** React asks you to manage `useEffect`
  dependency arrays and `useMemo`/`useCallback` re-render control.
  OneKit auto-tracks like Vue, which reads more plainly, and keeps
  DOM/events/cleanup transparent rather than hidden.
- **All-in-one vs modular:** a React app typically adds react-router,
  zustand/redux, TanStack Query, react-hook-form and hono/express.
  OneKit ships `@zepalang/onekit-js/router|query|forms`, `createApi`, and
  `sanitizeHTML`/CSP helpers built in.
- **Full-stack & edge:** `createApi()`/`createServerApp()` speak the
  Web Fetch standard, so Node, Cloudflare Workers, Deno and Vercel
  connect with thin adapters.
- **The real differentiator:** Vue is progressive too. What sets
  OneKit apart is full-stack primitives in one package **plus**
  Myanmar docs/course (AtuThin + Mm Code ladder) — the part global
  frameworks cannot copy quickly.

### Picking between the three

- **OneKit** — reactive UI + router + query + Fetch API server in one
  package with few external dependencies; your own tool, an internal
  dashboard, an experimental SaaS, a learning project, or you want
  the Myanmar docs/course path.
- **React** — large team, heavy use of third-party UI libraries,
  RSC/Next.js ecosystem, enterprise app.
- **Vue** — you want Proxy reactivity + SFC templates with a
  production-proven ecosystem (Nuxt, Pinia, VueUse) and full
  stability today.

(For Astro/SvelteKit/TanStack Start/Hono, see the decision guide
above.)

## Quickstart (5 minutes, after 3.2.1 publish)

Requires Node >=20.19.

```bash
npm create onekit@latest my-app
cd my-app
npm install
npm run dev
```

*(Verify exact create-onekit prompts/scripts against the published
1.0.10 before printing this — draft from tree layout, not a live run.)*

## Honest gaps (do not claim until built/verified)

- **No typed RPC / server functions story yet:** `src/modules/api.ts` is a
  fetch client (`request/get/post/...`, `API` class), `./query` is the
  data layer; there is no end-to-end typed server-function RPC like
  TanStack Start/Hono `hc`. Grep-verified 2026-12-26.
- **No SvelteKit-style form actions / progressive enhancement:**
  `./forms` is client form state + validation (`createForm`,
  `FormValidator`); `formAction` in jsx/ssr is only the HTML attribute.
  JS-off form submission is not a OneKit feature today.
- **No dogfood showcase yet:** arkaryan/AtuThin are not built on OneKit.
  One small public site on OneKit is worth more than another feature.
- **Experimental, not battle-tested:** streaming SSR, prerender/SSG,
  ISR, file-route composition, RSC-style records, edge adapters and
  deployment helpers are Experimental — not Next.js/Nuxt-grade yet.
  The route-data lifecycle RFC is deferred, so RFC-dependent APIs are
  not Stable.
- **QueryClient gaps:** `gcTime`/`maxEntries` eviction and the serial
  mutation queue are opt-in only (defaults stay unbounded/concurrent for
  compatibility), and queued mutations are in-memory only — no durable or
  cross-tab mutation queue yet.
- **Thin ecosystem:** no equivalent of the shadcn/ui, MUI, Radix or
  charting-library bench React/Vue developers reach for.
- Windows `npm.cmd` / create-onekit real-machine verify still owed.

## Myanmar angle (the differentiator nobody else has)

No competitor above ships Myanmar docs or a Myanmar course. OneKit +
AtuThin course (MM) + Mm Code exercises is an ecosystem ladder the
global frameworks cannot copy quickly. Positioning should say so plainly
instead of competing on export count (950 documented exports across the
27 public entrypoints is a cost, not a pitch).
