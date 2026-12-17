# Proposal: Store Persistence + SSR Request Isolation

Status: **proposal only — no Stable API change.** Smith decides before any
implementation (todo 627). Route-data RFC remains deferred and separate.

## Current state (verified in code)

- Stores live in a registry. `createStoreRegistry()` makes an isolated
  registry; the module-level `defineStore/useStore` use a shared default
  registry. On a server, the default registry is process-global: state set
  while rendering request A is visible to request B unless the app creates a
  per-request registry. This is the SSR isolation gap.
- No built-in persistence. Apps can already persist via `addStorePlugin` +
  `$subscribe` (write) and `$patch` (rehydrate), fully app-owned.
- Query persistence already exists (`QueryClient` persistence option) with
  versioned, type-tagged snapshots — a precedent for snapshot shape.
- SSR render contexts are cloned per render (fixed in the parity audit), so
  head/style/script state does not leak; stores are the remaining shared
  surface.

## Options

### A. App-owned contract only (recommended)

Document and test the contract, ship no new runtime API:

- SSR: one `createStoreRegistry()` per request; never the default registry
  on the server. Provide a documented pattern + acceptance test.
- Persistence: official plugin recipe (`$subscribe` debounce write,
  `$patch` rehydrate, version field, allow-list of store ids, never persist
  secrets), storage adapter stays app-owned (localStorage/IndexedDB/server).
- Pros: zero API surface, no security review burden, matches RFC option A
  philosophy. Cons: every app writes ~30 lines of glue.

### B. Built-in `persist` option on defineStore

`defineStore({ id, state, persist: { key, storage, version, pick } })` with
framework-owned serialization/migration.

- Pros: one-line DX. Cons: new Stable API, migration/security semantics to
  maintain forever, SSR hydration mismatch rules needed. Needs Smith approval
  as a reviewed milestone.

### C. Do nothing

Leave undocumented. Cons: default-registry SSR leak stays a footgun.

## Recommendation

**A now** (docs + acceptance tests, additive), **B later only if** real apps
ask for it. Either way the per-request registry rule should be documented as
the SSR contract immediately.

## Decision needed from Smith

1. A / B / C?
2. If B: storage adapters in core or separate packages?
3. Persisted snapshot versioning: reuse QueryClient envelope shape?
