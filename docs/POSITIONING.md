# OneKit JS — positioning one-pager

Approved by Smith 2026-12-26. No feature claim below that the tree
does not contain — see "honest gaps" at the end.

## One line

OneKit JS is a full-stack JavaScript/TypeScript framework with its own
runtime — reactive UI, router, query, SSR/prerender, forms, security
helpers and deployment adapters in one package with granular entrypoints,
no React/Svelte/Vue dependency underneath.

## When to choose OneKit (decision guide, not feature list)

| You are building… | Choose | Why |
|---|---|---|
| Content site, mostly static, islands of interactivity | Astro | Zero-JS default is its home turf |
| Svelte app with per-route rendering + form actions | SvelteKit | Mature adapters, JS-off forms |
| React app, type-safe routing + server functions | TanStack Start | Typed RPC headline, Nitro deploy |
| Backend API only, any runtime | Hono / Elysia | Fetch-standard / Bun-native, typed client |
| Full-stack app, one framework, own runtime, granular imports (`onekit-js/router`, `/query`, `/forms`…), security helpers built in, Myanmar-first docs/course path | **OneKit** | 28 entrypoints (+ `./package.json`), 530 tests, docs-verify gate, adapters for redis/deno-kv/vercel-global-config, create-onekit starter |

## Quickstart (5 minutes, after 3.2.1 publish)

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
- Windows `npm.cmd` / create-onekit real-machine verify still owed.
- Node floor decision (18+ library / starter split vs all 20.19+) is
  Smith's — docs must state the chosen floor in one place.

## Myanmar angle (the differentiator nobody else has)

No competitor above ships Myanmar docs or a Myanmar course. OneKit +
AtuThin course (MM) + Mm Code exercises is an ecosystem ladder the
global frameworks cannot copy quickly. Positioning should say so plainly
instead of competing on export count (757 exports is a cost, not a pitch).
