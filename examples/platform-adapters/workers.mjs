// Cloudflare Workers entrypoint (app-owned). Deploy with wrangler; bindings
// (KV/D1/secrets) arrive as `env` — declare your own Env interface.
import { createServerApp } from '@zepalang/onekit-js';
import { createEdgeHandler } from '@zepalang/onekit-js/edge';
import { cacheControlHeader } from '@zepalang/onekit-js/deployment';

const app = createServerApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));
app.get('/page', () => new Response('<h1>cached</h1>', {
  headers: { 'content-type': 'text/html', 'cache-control': cacheControlHeader({ public: true, maxAge: 60, staleWhileRevalidate: 300 }) },
}));

const edge = createEdgeHandler(app);
export default {
  fetch(request, env, executionContext) {
    return edge.fetch(request, { env, executionContext });
  },
};
