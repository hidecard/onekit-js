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

## Confirmed remaining gaps (not fixed here, in priority order)

1. **Publish-blocking type/runtime mismatches**: `onekit-js/api`'s `patch`
   is the VDOM patch at runtime but typed as HTTP patch; `onekit-js/jsx-runtime`
   `jsx`/`jsxDEV` are the raw `h` (key becomes a child, children stay in
   props) and `default` is missing. All subpaths share the root bundle, so
   fixing this needs per-subpath runtime entries or a types change — an
   API-surface decision for the owner before publishing 3.2.0.
2. **NodeNext/Node16 TypeScript consumers** cannot resolve root types
   (extensionless declaration re-exports, no `.d.cts`). Bundler resolution
   (Vite) works. Fixing means `.js`-suffixed imports in source or a
   declaration post-process.
3. **Component `update()`** keeps stale root event handlers and leaks nested
   component instances/listeners removed by an update; lifecycle order
   (`beforeCreate`/`created` after first render, `beforeMount` and
   composition `onUpdated` never fire); `destroy()` with a null element
   skips scope disposal; double-destroy/update-after-destroy resurrect.
4. **Hydrated stateful components** are not reactive against the server DOM
   until a manual `update()`; SSR of stateful components crashes instead of
   rendering or failing with a clear unsupported error.
5. **Scheduler semantics**: computed diamond glitches (intermediate
   inconsistent values), unchanged computed values still invalidate
   downstream, array mutators (`sort`/`splice`) expose intermediate states,
   self-triggering effects silently drop their own mutation, nested effects
   created during a rerun leak out of scope ownership.
6. **Node 18 support story**: root `engines >=18`, but the starter pins
   Vite 7 (Node 20.19+/22.12+) and runtime deps declare `node >=20`.
   Either raise the documented floor or downgrade the starter toolchain —
   owner decision.
7. **Windows delegated commands**: spawning `npm.cmd` with `shell:false`
   likely throws `EINVAL` on current Windows Node (CVE-2024-27980 fix);
   needs a real Windows check before claiming.
8. Router/query mediums: post-commit handler/listener failure semantics,
   hash-mode `hashchange`, memory-mode back/forward stack, prefetch
   boundary side effects, loading-boundary flicker between nested loaders,
   query key collisions (`'["a"]'` vs `['a']`), `createApp` double-mount
   leak, dehydrated error queries breaking SSR payload creation.
9. CLI mediums: library-mode build hijacking Vite apps with `src/index.ts`,
   no emitted types, stale `dist/` artifacts surviving builds into the
   tarball, no `--version`/subcommand help, permissive package names,
   starter polish (`.gitignore`, `engines`, host checking).

## Clean areas verified

Query-string parsing basics, guard/loader async race cancellation, nested
route matching, SSR-safe router creation, query freshness/dedup, SSR-data
payload limits and signature checks, effect cleanup/conditional deps,
computed laziness, VDOM patch event replacement and keyed reorder, hydration
mismatch reporting, SSR text/attribute-value escaping and unsafe-URL
filtering, exports-map targets existing for all 28 subpaths, bundler TS
consumer, dist source maps valid and current, clean-copy build, starter
dev/build/preview/test workflows, pack contents (no secrets/lockfiles).
