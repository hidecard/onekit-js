# OneKit JS production-readiness audit (2026-12-17)

Scope: component lifecycle/reactivity/hydration/SSR, router/data/boundaries/
composition, CLI/starter/TypeScript/source maps/package exports, and the M1
reactive contract. Every finding below was reproduced with a probe before
being recorded. Route-data RFC items are excluded: that decision is deferred
by the owner, and no RFC-dependent Stable API was implemented in this batch.

## Fixed in this batch (regression tests: `tests/production-audit-regressions.test.ts`)

### Reactivity (M1 contract)
- A throwing effect no longer poisons the batch queue, loses sibling
  updates, or rethrows uncaught from a microtask; siblings flush, then the
  first error propagates to the batch caller.
- `delete`, key addition, iteration (`Object.keys`, spread) and the `in`
  operator are reactive (deleteProperty/ownKeys/has traps + iteration key).
- `reactive(proxy)` returns the same proxy; cyclic structures no longer hang
  deep watch; Map/Set/Date/class instances are not wrapped (their methods
  keep working).
- Watchers batch like effects (one callback per batch, pre-batch oldValue),
  a watcher stopped by a sibling in the same flush does not fire, a throwing
  callback does not leave a stale oldValue, `deep:true` works for getter
  sources and `deep:false` tracks an object source shallowly.
- `NaN` assignment uses `Object.is` and does not retrigger.

### Router / boundaries / data
- Documented optional segments (`:tab?`, `*?`, mid-path `:lang?`) match,
  including the parent path; route manifest preserves the markers.
- Guard redirect loops terminate with a clear error after 10 redirects;
  guards may return a `RouteLocation` as the types always promised.
- `__proto__`/`constructor` query keys and params cannot corrupt the
  location object; malformed percent-encoding no longer crashes navigation.
- Base-path root with a query string or hash (`/app?x=1`) matches `/`.
- A throwing router/query listener no longer blocks other listeners.
- Concurrent `start()` calls share the initial navigation; lazy route
  components load once under concurrency; hydrated route-data snapshots are
  one-shot even on mismatch.
- Component error-boundary fallback is actually mounted instead of discarded.
- Query: mutation `onSuccess` failure no longer retries the mutation or
  rolls back; `onMutate` failure still runs `onSettled`; optimistic rollback
  with no previous data restores `idle` (not a fake `success` of
  `undefined`); fetch after `cancel()` starts fresh; hydrate during an
  in-flight fetch cannot be overwritten by the older loader.
- Server data: invalidate/clear during a pending load no longer resurrects
  pre-invalidation data into the cache.

### SSR
- Fragments render children with no `<fragment>` wrapper (sync + streaming).
- Attribute names and tag names are validated (injection via prop/tag names
  is dropped), `ref` is never serialized, `htmlFor` maps to `for`, null
  class/style are omitted instead of `class="null"`/throwing, and camelCase
  style keys are hyphenated.

### CLI
- Empty inline option values (`--out-dir=`, e.g. from an unset shell
  variable) are rejected instead of resolving to the project root and
  overwriting the project's `package.json`.
- `create` argument parsing (both `onekit create` and `create-onekit`):
  `--template js <name>` and `--template=js` work, a missing template value
  and unknown flags/extra positionals fail cleanly instead of creating the
  wrong app or crashing after creation.
- Runner options after `--` are forwarded, not consumed by the CLI parser.

## Fixed in the follow-up batch (regression tests: `tests/production-audit2-regressions.test.ts`, `tests/subpath-entries.test.ts`)

- **Subpath type/runtime mismatches**: every subpath now has a generated
  per-subpath runtime entry (`dist/entries/*`, built by
  `scripts/build-package-entries.mjs`) re-exporting exactly its declared
  surface from the shared root bundle, so `onekit-js/api` `patch` is the HTTP
  patch and `onekit-js/jsx-runtime` `jsx`/`jsxDEV` are the automatic-runtime
  functions with a default export. `verify:api-contract` proves
  runtime==types (exact sets, ESM+CJS) for all 26 subpaths.
- **NodeNext/Node16 types**: declarations carry explicit `.js` specifiers
  with `.d.cts` siblings and nested import/require `types` conditions;
  verified with real NodeNext (`.mts`+`.cts`) and bundler consumer compiles
  in `verify:api-contract`, plus `verify:declarations` over all files.
- **Component update/lifecycle**: render updates patch in place (root
  handlers replaced, not stale), template updates adopt-compile onto the
  existing root with fresh directive bindings and scope-disposed listeners,
  nested instances removed by an update are destroyed, lifecycle order is
  beforeCreate → created → render → beforeMount → mounted, composition
  `onUpdated` fires, and destroy disposes scope with a null element and
  guards double-destroy/update-after-destroy.
- **Hydration/SSR stateful components**: hydration adopts the server DOM
  (template bindings attach to server nodes, server text preserved until a
  value changes) so state changes are reactive immediately;
  `renderToString` renders stateful components without a DOM (render and
  template, directive attributes stripped, interpolation escaped).
- **Scheduler semantics**: plain effects/watchers defer until computed
  invalidation settles (no diamond glitches), unchanged computed values do
  not invalidate downstream, array mutators batch intermediate states,
  self-triggering effects rerun (bounded at 100), and nested effects are
  owned by their parent effect across reruns and disposal.

## Confirmed remaining gaps (not fixed here, in priority order)

1. **Node 18 support story** (owner decision still open): root
   `engines >=18`, but the starter pins Vite 7 (Node 20.19+/22.12+).
   Interim consistency fix landed: README documents the split floor and
   generated starters declare `engines: ^20.19.0 || >=22.12.0`. Raising
   the library floor to 20.19+ vs downgrading the starter toolchain to
   keep a single Node 18 story remains the owner's call.
2. **Windows delegated commands** (fixed defensively, real-Windows CI
   verification pending): CLI now runs `npm-cli.js` through the current
   Node binary instead of spawning `npm.cmd` with `shell:false`
   (CVE-2024-27980 `EINVAL`), with a quoted-shell fallback and unit tests
   simulating the win32 spawn choice.
3. Router/query/CLI mediums — **fixed in the mediums batch** (regression
   suites `tests/router-mediums-regressions.test.ts`,
   `tests/query-mediums-regressions.test.ts`,
   `tests/cli-mediums-regressions.test.ts`): hash-mode `hashchange`,
   memory-mode back/forward stack, prefetch boundary side effects,
   loading-boundary flicker, `createApp` double-mount leak, post-commit
   handler/listener failure isolation, dehydrated error queries in SSR
   payloads, query cancel/backoff/abort-refcount/deep-key collisions,
   server-data cache-failure tolerance, CLI library-mode hijacking Vite
   apps, library type emission, and stale `dist/` cleanup. Remaining
   known limits: guard-cancelled browser back/forward can leave URL and
   current route diverged; no query `gcTime`/max-size or mutation-queue
   API (owner/API decision); CLI output `package.json` spreads source
   `exports` unchanged.

## Clean areas verified

Query-string parsing basics, guard/loader async race cancellation, nested
route matching, SSR-safe router creation, query freshness/dedup, SSR-data
payload limits and signature checks, effect cleanup/conditional deps,
computed laziness, VDOM patch event replacement and keyed reorder, hydration
mismatch reporting, SSR text/attribute-value escaping and unsafe-URL
filtering, exports-map targets existing for all 28 subpaths, bundler TS
consumer, dist source maps valid and current, clean-copy build, starter
dev/build/preview/test workflows, pack contents (no secrets/lockfiles).
