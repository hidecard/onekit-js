# Production adapters example

A runnable, provider-free wiring of the production seams OneKit leaves
application-owned, around the ISR cache/lock and edge handler contracts.
No provider client is bundled into the framework or this example: the
Redis-style client is a small in-memory fake modelling the node-redis
surface `@zepalang/onekit-redis` uses (`get` / `set` with `NX`/`PX` / `del` /
`scanIterator` / token-checked `eval`).

## Run

Node >= 18, from the repo root (build once so the `getonekit/*` subpath
exports and the workspace package resolve):

```bash
npm run build
node examples/production-adapters/main.mjs
```

The demo issues in-process Fetch requests (no socket), asserts each
behaviour, and exits non-zero if a check fails.

## What is application-owned here, and why

| Concern | Owner | Where in `main.mjs` |
| --- | --- | --- |
| Provider client, connect/close, pooling, retry, timeouts | Application | `FakeRedisClient` stands in for `createClient({ url: process.env.REDIS_URL })` from `redis`; the app calls `redis.close()` at shutdown. Adapters never connect, retry, time out, or close a client. |
| ISR cache + distributed lease | Adapter over your client | `createRedisStyleAdapters(redis, …)` wires the fake to OneKit's `ISRKeyValueStore`/`ISRCacheLock` contracts; lease expiry is Redis `PX`, release is token-checked. Published apps can replace it with `createRedisISRAdapters` from `@zepalang/onekit-redis`. |
| Observability exporter | Application | `exporter.record()` receives structured ISR `onEvent` events (`hit`/`miss`/`stale`/`revalidation-*`/`lock-unavailable`); swap `flush()` for your metrics/log vendor. Exporter failures are isolated from page serving. |
| Distributed/background queue | Application | `queue` drains webhook revalidation jobs into `renderer.revalidatePath()`; swap for your queue vendor. `scheduleRevalidation` can forward stale refreshes to the queue or a platform `waitUntil()`. |
| CDN cache headers | Application | `cacheControlFor(result)` maps ISR `hit`/`stale`/`miss` to `Cache-Control`; OneKit emits no CDN headers. |
| Authenticated revalidation webhook | Application | `POST /revalidate` verifies an HMAC-SHA256 `x-signature` (`REVALIDATION_SECRET`) with `timingSafeEqual` before enqueueing; forged signatures get 401. OneKit has no webhook helper. |
| Deployment manifest | Application/platform | `deploymentManifest` lists runtime, entrypoint, routes, and env var **names** (never secret values) for your platform config. OneKit generates no manifest. |
| Outage response mapping | Application | `createServerApp({ errorResponse })` maps a provider outage (cache read fails closed) to `503` JSON — ServerApp catches handler errors before the edge wrapper sees them; the service recovers when the provider returns. |

## Going to production

1. Replace `FakeRedisClient` with a real connected client; optionally
   delete the local `createRedisStyleAdapters` wiring and import the
   published adapter instead:
   `import { createRedisISRAdapters } from '@zepalang/onekit-redis';`
2. Set `REDIS_URL` and a strong `REVALIDATION_SECRET` in the platform
   environment; never commit either.
3. Point `exporter.flush()` and `queue` at your observability/queue
   vendors, and tune `cacheControlFor()` to your CDN.
4. Remember `revalidate` is **milliseconds** (`60_000` = one minute).
5. Cache entries have no provider TTL/eviction policy by design —
   freshness is the entry's `revalidate` window; use
   `cache.delete()`/`cache.clear()` (prefix-scoped) or your provider's
   own eviction settings for storage bounds.

Acceptance behaviour for outages, lease expiry, contention, and event
shapes is pinned by `tests/provider-acceptance.test.ts` (fakes only).
