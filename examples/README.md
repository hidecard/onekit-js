# OneKit JS examples

Production-minded examples against the current `@zepalang/onekit-js` package API.
The Vite-based starter toolchain requires Node `^20.19.0 || >=22.12.0`
(the library and CLI themselves support Node 18+).

| Example | What it shows | Run |
| --- | --- | --- |
| `counter/` | `reactive()` + `effect()` with direct DOM updates | `npx vite examples/counter` from the repository root |
| `todo/` | `defineStore()` actions with a typed store surface | `npx vite examples/todo` from the repository root |
| `okjs-counter/` | A `.okjs` single-file component with the Vite plugin, HMR, type-check, and tests | `cd examples/okjs-counter && npm install && npm run dev` |
| `ssr-hydration/` | Per-request SSR context, `renderToString()`, and client `hydrate()` diagnostics | `node examples/ssr-hydration/main.mjs` (after `npm run build`) |
| `edge-fetch/` | Vendor-neutral Fetch/edge handler entrypoint | Adapt `worker.ts` to your platform; see its README |
| `docs/` | The documentation site | `npm run docs:dev` from the repository root |

## Type-checking the examples

`counter/`, `todo/`, and `edge-fetch/` are covered by
`examples/tsconfig.json` and import the published package name
(`@zepalang/onekit-js`), so they type-check against the same declarations an
installed user gets:

```bash
npx tsc --noEmit -p examples/tsconfig.json
```

`okjs-counter/` is a standalone project with its own `tsconfig.json`,
`type-check`/`test` scripts, and a production `build` script that runs
`tsc --noEmit` before `vite build`:

```bash
cd examples/okjs-counter
npm install
npm run type-check
npm test
npm run build
```
