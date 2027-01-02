# OneKit JS V3 — React / Next.js / Express Parity Audit

**Audit date:** 2026-08-27
**Status snapshot updated:** 2026-12-17 (publish status updated 2027-01-02)
**Repository:** [hidecard/onekit-js](https://github.com/hidecard/onekit-js)  
**Compared release baselines:** React 19.2, Next.js App Router 16.3.3 documentation, and Express 5.x documentation.

## Status snapshot (2026-12-17, publish status updated 2027-01-02)

- `main` is the default branch (not `V3`).
- `getonekit@3.2.1` is **published on npm** (2027-01-02), superseding `onekit-js@3.1.19` as the latest stable release; `@zepalang/create-onekit@1.0.10` and the `@zepalang/onekit-redis|deno-kv|vercel-global-config@0.1.0` integrations are also published.
- CI is green, including the required four-browser Playwright matrix (Chromium, Firefox, WebKit, Microsoft Edge).
- Nested typed layouts (`defineLayoutRoute()` / `LayoutRoute`) are implemented.
- The security-related public exports have been fixed.
- Browser performance history is cache-backed, with overall and per-release p50/p95 percentiles and release-over-release regression warnings; the lifecycle heap gate remains Chromium-only (see Partial implementations).
- The route-data lifecycle RFC (`docs/RFC_ROUTE_DATA_LIFECYCLE.md`) is **deferred by the project owner**. The bounded route-data envelope primitive exists, but adapter integration, replay policy, and stream coupling are not scheduled work until that decision is reopened.

## Executive conclusion

OneKit JS is no longer a minimal renderer or router. It has a broad V3 foundation: reactive state, VDOM/JSX, components, hydration and SSR, router navigation and data loaders, QueryClient persistence, Fetch-compatible server APIs, middleware, typed errors, auth contracts, database adapter boundaries, CLI/build tooling, HMR, DevTools, and browser regression/performance checks.

It should **not** yet be described as a drop-in replacement for React + Next.js + Express. The main difference is integration depth. React and Next.js provide a cohesive server/client component and project-convention model, while Express provides a mature Node middleware ecosystem. OneKit currently provides compatible primitives and adapter boundaries, but applications still compose several of those primitives themselves.

## Existing capabilities

Implemented and usable today (detail in the capability comparison below):

- **Client runtime:** VDOM/JSX, components, keyed reconciliation, refs, slots, controlled inputs, reactive/effect/computed/watch/batch state.
- **Routing:** memory/hash/history router with params, guards, loaders, nested layouts including nested typed layouts, prefetch, metadata, optional `createRouterView()`, `createFileRoutes()`/`createFileRouteManifest()`, and an opt-in Vite virtual route module (route groups, optional catch-all, layout/middleware metadata, conflict diagnostics, declaration-only route/module/loader/props types, concrete-path prerendering).
- **SSR/hydration:** SSR string rendering, hydration with mismatch diagnostics, streaming boundary primitives, bounded optionally signed route-data envelope, single-process ISR stale-while-revalidate primitives.
- **Data:** QueryClient with deduplication, stale-time/revalidate, retries, persistence/IndexedDB, key/tag invalidation shared with route loaders, tagged SSR hydration.
- **Server/API:** Fetch-compatible `createApi()`/`createServerApp()`, ordered middleware, CORS, request IDs, auth contracts, rate limiting, typed errors with safe envelopes, standard method helpers including explicit `head()`/`options()`, `405` + `Allow` for unsupported methods on known paths, Node HTTP bridge, database adapter boundaries (SQLite/PostgreSQL/MySQL/MongoDB/Redis with injected drivers), per-request store isolation via `createStoreRegistry()`.
- **Boundary safety baseline:** opt-in `"use client"`/`"use server"` Vite validator, `server-only`/`client-only` markers, transitive static client-to-server import rejection.
- **Tooling/quality:** CLI/build/Vite/HMR, DevTools, Jest, required four-browser Playwright matrix with versioned performance budgets (keyed list, DOM-heavy, SSR hydration, slot-heavy hydration/update/reorder, controlled inputs), cache-backed performance history with overall and per-release p50/p95 percentiles, Chromium lifecycle heap gate, package/API/HMR gates. CI is green including the four-browser matrix.

## Partial implementations

Present, but narrower than the React/Next.js/Express equivalent — do not describe these as parity:

| Area | What exists | What is missing |
| --- | --- | --- |
| Server/client boundary | Compile-time directive/marker validation and import rejection; bounded signed route-data envelope | Server Components runtime, Flight payloads, server-function serialization, automatic client-boundary code splitting |
| Route data lifecycle | Envelope primitive with redaction, expiry, URL binding, optional signing, fail-closed parsing | Adapter integration, replay policy, stream coupling — **deferred by owner decision (RFC)** |
| File-system routes | Discovery, metadata, associations, declaration-only types, concrete-path prerender | Automatic runtime layout/middleware composition, richer route-specific inference, loading/error file conventions |
| ISR / caching | Single-process stale-while-revalidate and tag coordination | Durable distributed ISR, background workers, framework-owned server cache and deployment policy |
| Store | Per-request registry/isolation | Persistence policy and framework-managed SSR serialization/hydration integration |
| Heap measurement | Chromium CDP lifecycle heap gate (25 mount/update/unmount cycles, 8 MiB retained-growth budget) | Firefox/WebKit heap measurement — blocked on a portable heap-inspection API; residual-DOM assertions run in every browser |
| Database | Provider-neutral adapter boundaries with injected drivers | Migrations/ORM/pool management (intentionally application-owned) |
| Accessibility/metadata | Helpers and head/metadata APIs | Next.js-style metadata conventions and generated optimizations |

## Confirmed gaps, prioritized by production impact and cost

Ranking weighs production impact first, then implementation cost (cheaper high-impact work ranks above expensive work of similar impact). "Confirmed" means verified absent, not merely undocumented.

| # | Gap | Production impact | Cost | Notes |
| --- | --- | --- | --- | --- |
| 1 | Official deployment adapters/examples and observability (structured logging, OpenTelemetry) | High — every production adopter composes this themselves today | Medium | Adapter-neutral server contract already exists; this is packaging, examples, and integrations |
| 2 | Runtime layout/middleware composition for file routes | High — metadata exists but applications still wire composition manually | Medium | Nested typed layouts are done; this is the runtime half |
| 3 | Express-ecosystem middleware adapters (static files, compression, multipart uploads, sessions) | Medium-high — main Express migration friction | Medium, incremental | Ship as optional packages; keep the browser core free of provider clients |
| 4 | Durable distributed ISR + framework-owned server cache policy | High at multi-instance scale; low for single-process apps | Large | Needs storage/worker/deployment policy decisions |
| 5 | Route-data adapter integration, replay policy, stream coupling | Medium-high for SSR-heavy apps | Large | **Deferred by owner** — reopening the RFC is a prerequisite, not an engineering queue item |
| 6 | Richer route-specific type inference (generated `PageProps`/`LayoutProps`-style coupling, `generateStaticParams` equivalent) | Medium — DX, not runtime capability | Medium | Declaration-only types exist; runtime behavior is unaffected |
| 7 | Server Components runtime + Server Functions/actions | High for Next.js-parity claims; low for current explicit-composition users | Extra-large (compiler, module graph, transport, security) | Requires its own RFC and go/no-go decision; must not be approximated with runtime flags |
| 8 | Non-Chromium heap measurement | Low-medium — leak gate covers Chromium only | Blocked externally | No portable Firefox/WebKit heap API is exposed to Playwright today |
| 9 | Ecosystem breadth: migration guides, community packages, examples | Medium — adoption, not capability | Ongoing | React/Next/Express ecosystems remain far larger |

## Next milestones (roadmap)

Sequenced; no dates are committed, and each milestone is done only when its CI/verification evidence exists, not when code lands.

1. **Shipped `3.2.1` from `main`** — published 2027-01-02 as `getonekit@3.2.1`, with `@zepalang/create-onekit@1.0.10` and the `@zepalang/onekit-*@0.1.0` integrations. Release tags (`v*`) also produce release-tagged lifecycle-heap and performance-history records for per-release percentile comparison.
2. **Production hardening pack (gaps 1 and 3).** Official deployment adapters/examples, structured logging/OpenTelemetry integration, and optional static/compression/upload/session middleware adapters.
3. **Routing runtime composition (gaps 2 and 6).** Automatic runtime layout/middleware composition from file-route metadata, then richer route-specific generated types.
4. **Scale-out caching (gap 4).** Durable distributed ISR and a framework-owned server cache policy, behind the existing adapter boundaries.
5. **Decision gates, not commitments (gaps 5 and 7).** Route-data lifecycle integration only if the owner reopens the deferred RFC; a Server Components/Server Functions RFC with an explicit go/no-go before any implementation. Ecosystem/migration material (gap 9) proceeds alongside milestones 2–4.

## Evidence from official documentation

### React

React’s official Server Components documentation describes components that render ahead of time in an environment separate from the client app or SSR server. They can run at build time or per request, access a data layer during render, and pass data to Client Components. Server Components are not sent to the browser and cannot use interactive APIs such as `useState`; interactivity is composed through a client boundary. React also distinguishes the stable Server Components feature from the underlying bundler/framework APIs, which are not semver-stable across React 19.x minors [1].

**OneKit implication:** OneKit now has an opt-in Vite build validator for `"use client"`/`"use server"` directives, explicit `server-only`/`client-only` markers, and transitive static client-to-server import rejection. It also provides a bounded, optionally signed JSON route-data envelope with redaction and URL/expiry validation. These are compile-time and transport safety primitives, not a Server Components runtime: OneKit still does not provide server-only component rendering, Flight payloads, server-function serialization, or automatic client-boundary code splitting.

### Next.js

Next.js documents the App Router as a file-system-based router using Server Components, Suspense, and Server Functions. Its project model includes file conventions, layouts/pages, navigation prefetching, server/client components, data fetching and mutation, caching/revalidation, error handling, metadata, route handlers, proxy, and deployment guidance [2]. The data-fetching guide covers fetching in Server and Client Components and streaming components that depend on uncached data [3]. Route Handlers are defined in `route.js|ts` files inside `app`, use Web `Request`/`Response`, support the standard method set, return `405` for unsupported methods, and are not cached by default unless configured [4].

**OneKit implication:** OneKit already covers route matching, nested layouts (including nested typed layouts), lazy routes, loaders, prefetch, metadata, manifests, SSR/hydration, an optional `createRouterView()`, and an opt-in Vite virtual route module that discovers pages, route groups, optional catch-all routes, layouts, and middleware metadata. The plugin now supports configurable extensions, deterministic duplicate literal/ambiguous dynamic-path diagnostics, explicit route associations, declaration-only route/module/loader/props types, and application-selected concrete-path prerendering. The remaining gaps are richer route-specific inference, automatic runtime layout/middleware composition, distributed ISR/deployment integration, integrated server/client component compilation, server functions/actions, and streaming route payload integration.

OneKit now also exposes explicit `head()` and `options()` server helpers, suppresses response bodies for `HEAD` requests, and returns `405` plus an `Allow` header when a known path receives an unsupported method. It intentionally does not synthesize an `OPTIONS` response for every route; applications can use the explicit helper or the built-in CORS preflight middleware.

### Express

Express 5 documents synchronous error capture and automatic forwarding of rejected or throwing Promise-returning route handlers and middleware to `next(value)`. Callback APIs still require explicit forwarding. Express also provides a default error handler at the end of the middleware stack, with custom error middleware available for application policy [5].

**OneKit implication:** OneKit has an adapter-neutral Fetch server, Express-style route methods, ordered middleware, typed errors, safe envelopes, CORS, request IDs, auth contracts, rate limiting, database boundaries, and a Node HTTP bridge. The remaining Express-adjacent gap is mostly ecosystem and migration breadth: mature third-party middleware compatibility, static/compression/upload/session adapters, observability integrations, and more deployment examples.

## Capability comparison

| Capability | OneKit JS current state | React 19.2 | Next.js App Router | Express 5.x | Assessment |
| --- | --- | --- | --- | --- | --- |
| Client components and VDOM | Implemented: VDOM, JSX, components, keyed reconciliation, refs, slots | Core rendering and component model | Uses React | Not provided | OneKit foundation is strong; ecosystem depth differs. |
| Reactive state | Implemented reactive/effect/computed/watch/batch APIs | Hooks and component state | React model plus framework conventions | Not applicable | OneKit has a separate explicit reactive model. |
| Routing | Custom Router with memory/hash/history, params, guards, loaders, nested typed layouts, prefetch, metadata, optional RouterView | External choice | Integrated file-system App Router | Middleware/router primitives | **P1 gap:** project convention and integrated route pipeline. |
| Server-side rendering | SSR string rendering, hydration diagnostics, streaming boundary primitives, adapter scheduling, and bounded optionally signed route-data transport | React DOM/server and RSC ecosystem | Integrated SSR/RSC/streaming model | Not provided | **P1 gap:** cohesive framework-owned adapter integration and RSC parity. |
| Server/client component boundary | **Implemented safety baseline v2:** opt-in directives, explicit markers, and transitive static-import rejection; no RSC runtime | Server Components and Client Components | Integrated App Router model | Not applicable | **P0 gap:** full compiler/module graph output, server rendering, Flight serialization, and client transport remain. |
| File-system routes | `createFileRoutes()` plus `createFileRouteManifest()` and an opt-in Vite virtual route module with configurable extensions, conflict diagnostics, index/page, dynamic, catch-all, optional catch-all, route groups, layouts, middleware metadata, explicit associations, declaration-only route/module/loader/props types, concrete-path prerendering, and cache-aware ISR primitives | External/tooling choice | Core `app` convention | Not applicable | **P1 gap:** richer route-specific inference, runtime middleware/layout composition, durable distributed ISR, and stable deployment integration. |
| Data fetching | QueryClient, route loaders, deduplication, stale time/revalidate, retries, persistence, IndexedDB, key/tag invalidation bridge, and tagged SSR hydration | Application/framework choice | Integrated server/client fetching, caching, revalidation, streaming | Application-owned | **P1 gap:** framework-owned server cache and deployment policy. |
| Server functions/actions | No stable framework-owned equivalent | React Server Functions boundary | App Router Server Functions/actions | Route handlers/application code | **P1 gap** for full-stack parity. |
| HTTP APIs | Fetch-compatible `createApi()`/`createServerApp()`, resources, middleware, CORS, auth, typed errors, standard GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS helpers, Node bridge | Not core | Route Handlers and framework APIs | Core strength | OneKit foundation is strong; middleware ecosystem remains smaller. |
| Error handling | Typed `ServerError`, safe redaction, error hooks, loading/error boundaries | Error boundaries | Route error conventions and boundaries | Default/custom middleware handlers | **P1 gap:** tighter SSR/client error integration and ecosystem adapters. |
| Persistence/database | SQLite/PostgreSQL/MySQL/MongoDB/Redis boundaries with injected drivers | External choice | External/framework integration | External middleware | Provider-neutral boundary is intentional; migrations/ORM/pools remain application-owned. |
| Deployment | CLI/build/Vite/HMR and adapter-neutral server contract | Toolchain-dependent | Integrated deployment/self-hosting guidance | Node-first | **P1 gap:** official deployment packages/examples and observability. |
| Testing/performance | Jest, Playwright, required Chromium/Firefox/WebKit/Edge matrix (CI green), versioned performance budgets incl. controlled inputs, cache-backed history with overall/per-release p50/p95 percentiles, Chromium-only lifecycle heap gate, package/API/HMR gates | Large ecosystem | Framework testing guidance | Ecosystem tooling | **P1 gap:** broader historical baselines and ecosystem tooling. |
| Accessibility/metadata | Accessibility helpers and head/metadata APIs | External libraries/common patterns | Metadata conventions and optimizations | Not applicable | Maintain and expand examples. |
| Ecosystem | Growing OneKit-specific modules and CLI | Very large | Very large full-stack ecosystem | Very large middleware ecosystem | **P2 gap:** integrations, docs, migration tooling, and community packages. |

## Current implementation status

| Area | Status | What is still required |
| --- | --- | --- |
| Core runtime, VDOM, JSX, components | **Implemented baseline** | Component-owned effects, advanced async slot policies, and broader ecosystem integration. |
| Router and route rendering | **Implemented/experimental mix** | Streamed SSR route integration, richer route-specific loader/component inference, runtime layout/middleware composition, distributed ISR, and deployment adapter policy. |
| Query/data layer | **Implemented baseline plus experimental tags** | Framework-level server cache ownership, conflict resolution, and broader focus/reconnect policy. |
| Server/API foundation | **Implemented baseline** | Third-party middleware adapters, production observability, deployment examples, and provider-specific packages. |
| Store lifecycle | **Implemented baseline** | Explicit `createStoreRegistry()` now supports per-request isolation; persistence policy and framework-managed SSR integration remain future work. |
| SSR and hydration | **Implemented/experimental mix** | Server/client component runtime, route-payload adapter integration, high-concurrency streaming/back-pressure, replay policy, and more platform coverage. |
| Tooling/release | **Implemented baseline** | `main` is the default branch; `getonekit@3.2.1` is published on npm (previous stable: `onekit-js@3.1.19`). |

## Prioritized work plan

### P0 — Required for a credible full-stack production claim

CI is green including the required browser matrix (Chromium, Firefox, WebKit, and the configured Microsoft Edge project), and browser performance history is cache-backed with overall and per-release p50/p95 percentiles; the lifecycle heap gate is Chromium-only because no portable Firefox/WebKit heap API is exposed to Playwright. The project also defines a bounded SSR route payload contract with JSON-safe filtering, redaction, expiry, URL binding, optional signing, hydration reuse, and fail-closed parsing; adapter integration, replay policy, and stream coupling are deferred by owner decision (route-data lifecycle RFC), not open engineering queue items.

If Next.js-like parity is a stated goal, the project must decide whether to implement a real server/client component compiler boundary. This is a large architectural project and should be an RFC before code. It should not be approximated with a few runtime flags, because module graph separation, transport, serialization, security, and bundler behavior are all part of the contract.

### P1 — High-value framework completeness

The practical V3 file-route plugin now provides project-level discovery, configurable extensions, duplicate literal/ambiguous dynamic-path diagnostics, generated metadata, declaration-only route/module/loader/props types, explicit layout/middleware associations, and an opt-in concrete-path prerender hook. QueryClient and route loaders share tagged invalidation and `revalidate` freshness options, while `createISRRenderer()` provides single-process stale-while-revalidate page caching and tag coordination. The next work, in roadmap order, is deployment/observability packaging, runtime layout/middleware composition, richer route-specific inference, and durable distributed ISR. Server Functions/actions and route-data adapter integration are decision-gated (see Next milestones), not queued P1 work.

Store persistence should be designed only after the request-isolation boundary is accepted. `createStoreRegistry()` now makes per-request maps possible, but a framework-managed SSR integration still needs lifecycle ownership, serialization policy, sensitive-data exclusion, and hydration rules.

### P2 — Ecosystem and adoption

OneKit should add official examples or companion adapters for static files, compression, multipart uploads, sessions, OpenTelemetry, structured logging, queues, deployment platforms, and common database migration workflows. These should remain optional packages so the browser core does not bundle provider clients. Migration guides from React/Next/Express should explain the intentional differences instead of promising drop-in compatibility.

## Recommendation

The project is suitable for **small-to-medium production applications that accept explicit composition and adapter ownership**. It is not yet equivalent to the integrated developer experience of Next.js or the breadth of the Express ecosystem. The best next milestone is not to copy every React or Next.js feature; with `3.2.1` shipped from `main`, it is to close the production-packaging gaps (deployment adapters, observability, middleware adapters, runtime layout/middleware composition). Route-data lifecycle integration stays deferred until the owner reopens that RFC, and a full Server Component-style compiler remains a separate go/no-go decision.

## Comparative strengths and tradeoffs

OneKit’s strongest advantage is **explicit, adapter-neutral composition**. The Vite route generator and component-boundary validator are opt-in, generated routes are ordinary `Route[]` values, and layout/middleware discovery is exposed as metadata instead of being silently injected into runtime behavior. This allows the same route model to remain usable in browser, memory, SSR, tests, and custom Node/edge adapters. It also makes generated output inspectable and keeps authorization, request lifecycle, layout composition, and deployment ownership visible to the application.

| Dimension | OneKit’s practical advantage | React/Next.js advantage that OneKit does not yet match |
| --- | --- | --- |
| Adoption | Incremental opt-in plugin; existing Router/SSR/VDOM contracts remain independently usable. | Next.js provides one integrated project model with fewer composition decisions. |
| Route output | Deterministic manifest, conflict diagnostics, ordinary route objects, configurable extensions, declaration-only route/module/loader/props types, explicit layout/middleware metadata, and application-selected concrete-path prerendering. | Next.js connects conventions to layouts, loading/error files, metadata, route handlers, prerendering, and navigation payloads. |
| Boundary safety | Opt-in build-time directives, explicit marker imports, transitive static client-to-server diagnostics, and a separate bounded signed route-data primitive. | React/Next.js propagate client classification through the module graph and connect it to split bundles, RSC Payload, hydration, and navigation. |
| Runtime control | Application-owned render mapping, middleware composition, transport, and adapters. | Next.js owns more of the server/client orchestration and offers a more complete default experience. |
| Debuggability | Plain generated JavaScript and explicit metadata are easy to inspect in Vite. | RSC and framework conventions deliver more capability but introduce a more complex build and transport model. |
| TypeScript route ergonomics | Existing `RouteParamsFor<Path>`, `routeHref()`, `RouteContext`, loader contracts, and generated `FileRouteLoaderData<Path>`/`FileRouteComponentProps<Path>` are composable with the normal OneKit runtime. | Next.js additionally generates route-aware `PageProps`, `LayoutProps`, and `RouteContext`, and couples them to `generateStaticParams`. |

The current OneKit component boundary should therefore be described as a **safety baseline**, not Server Components parity. React’s `"use client"` boundary marks the module and its transitive dependencies as client code, while `"use server"` can expose async Server Functions callable from client code through a serialized network request. Next.js then combines those boundaries with RSC Payload generation, client references, prerendered HTML, hydration, and subsequent navigation payloads. [1] [2] [3]

The next high-value improvements are deployment/observability packaging, runtime layout/middleware composition, richer route-specific loader/context/component-props validation, durable distributed ISR/background workers, and an opt-in serializable boundary-props checker. Framework-adapter integration for route-data transport is deferred with the route-data lifecycle RFC. A complete Server Components runtime remains a separate architectural RFC because it requires transitive graph classification, split builds, component references, secure serialization, streaming, navigation transport, and Server Functions rather than only directive parsing.

## References

[1]: https://react.dev/reference/rsc/server-components "React — Server Components"
[2]: https://nextjs.org/docs/app "Next.js — App Router"
[3]: https://nextjs.org/docs/app/getting-started/fetching-data "Next.js — Fetching Data"
[4]: https://nextjs.org/docs/app/getting-started/route-handlers "Next.js — Route Handlers"
[5]: https://expressjs.com/en/5x/guide/error-handling.html "Express 5.x — Error Handling"
