# RFC: Route Data Lifecycle Contract

**Status:** APPROVED — Option A chosen by owner 2027-01-02. Application-owned cache, framework contract. The existing router loader + QueryClient + boundary flow is the Stable path; no framework-owned server cache (Option B) — that may come later as Experimental.
**Scope:** Route-level data loading, typed navigation, failure boundaries, and SSR payload reuse (V3.2.0 roadmap M1/M2).
**Existing foundation:** `Router` loaders with last-write-wins cancellation, `Router.dehydrate()`/`hydrate()` snapshots, the signed route-data envelope and tagged cache revalidation in [V3_SSR_ROUTE_DATA.md](V3_SSR_ROUTE_DATA.md), and `QueryClient` invalidation/persistence. This RFC decides the contract that unifies them; it does not replace them.

## Problem

Today an application can load route data, dehydrate it, sign it, hydrate it, and invalidate it by tag — but the pieces do not yet share one documented lifecycle. The open questions are ownership and semantics, not missing primitives:

1. Who owns the cache: the framework, the application, or an adapter?
2. What are the exact states (`idle`, `pending`, `success`, `error`, `cancelled`, `stale`) and who may transition them?
3. How do cancellation, retry, and invalidation interact across navigation, SSR, and hydration?
4. What is the sensitive-data policy for payloads, and who supplies signing keys, rotation, and replay protection?
5. Are loader results delivered whole, or streamed incrementally?

## Options

### Option A — Application-owned cache, framework contract (recommended)

OneKit defines the lifecycle contract, state machine, cancellation ownership, and payload validation; the application (or an official adapter) owns storage, secrets, and deployment policy. This is the direction the existing envelope already takes.

- Pros: no mandatory server or vendor; works with current `Router`/`QueryClient`; smallest breaking-change risk; security decisions stay explicit.
- Cons: more wiring for the application; cross-deployment cache coherence is adapter work, not core.

### Option B — Framework-owned cache and transport

OneKit ships a built-in server cache, transport endpoint, and key management, closer to a meta-framework.

- Pros: least application wiring; uniform behavior.
- Cons: large new surface (server runtime, secret storage, replay/rotation, deployment adapters); conflicts with the V3.2.0 non-goal of not becoming a meta-framework; highest security-review burden.

### Option C — Status quo (primitives only)

Keep documenting the existing primitives without a unifying lifecycle contract.

- Pros: zero new API risk.
- Cons: every application invents its own states/cancellation/invalidation glue; typed navigation and failure boundaries stay inconsistent; the roadmap M1/M2 exit criteria cannot be met.

## Recommended contract (Option A)

1. **States:** `idle → pending → success | error | cancelled`; `success → stale` on invalidation or `revalidate` expiry; `stale → pending` on refetch while keeping last data visible. Only the router/query layer transitions states; components observe.
2. **Cancellation:** each navigation owns an `AbortSignal`; starting a new navigation aborts the previous loader; aborted results never commit (already enforced for guards/loaders — the RFC makes it contractual for data too).
3. **Hydration reuse:** a validated payload seeds the client cache exactly once for the matching URL; a rejected payload (bad signature, expired, URL mismatch) is discarded and data is fetched normally — never partially applied.
4. **Invalidation:** tag-based (`invalidateTag`/`revalidateTag`) is the public contract; key-based invalidation remains supported. Invalidation marks stale; it does not broadcast values across tabs.
5. **Sensitive data:** payloads are JSON-safe only, size/depth bounded, redaction hooks are application-supplied, signing is adapter-supplied (built-in HMAC-SHA-256 helper), secrets never ship to the client. Replay protection and key rotation are adapter responsibilities, documented as such.
6. **Delivery:** whole-result loaders in the first Stable increment; incremental streaming of loader results is a separate later milestone.
7. **Failure boundaries:** route `loading`, `error`, `notFound`, `redirect`, and unauthorized outcomes are distinct boundary results, not thrown strings; stale async completions are ignored after a newer run or reset.
8. **Stability:** new APIs ship as Experimental, become Stable only after the roadmap M1/M2 exit criteria pass (race tests, request isolation, hydration-reuse tests, migration note). No existing Stable export changes semantics.

## Decisions needed from the owner

| # | Decision | Recommendation |
|---|---|---|
| 1 | Cache/transport ownership (A/B/C above) | **A** — application-owned, framework contract |
| 2 | Loader delivery: whole-result first vs streaming first | Whole-result first; streaming later |
| 3 | Signing required by default in production guidance? | Required when payload crosses a trust boundary; optional for same-process handoff |
| 4 | Replay protection / key rotation in core or adapter? | Adapter, with documented interface |
| 5 | File-route generation: stay opt-in Vite plugin? | Stay opt-in until generated typing + runtime composition are accepted |
| 6 | DevTools in main repo or companion package? | Main repo, opt-in, no production payload |

## Approval

Approving this RFC (optionally with changes to the table above) unblocks, in order: the route data contract definition, M1 implementation, typed navigation/failure boundaries (M2), and the dependent todo items. Until then, those items stay blocked and no Stable API is added from this document.
