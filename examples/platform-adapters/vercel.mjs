// Vercel entrypoint (app-owned). Place under api/ or export from a route
// handler; env via process.env (Node) — declare bindings locally.
import { createServerApp } from '@zepalang/onekit-js';
import { createEdgeHandler } from '@zepalang/onekit-js/edge';

const app = createServerApp();
app.get('/health', (ctx) => ctx.json({ ok: true, runtime: 'vercel' }));

const edge = createEdgeHandler(app);
export default function handler(request) {
  return edge.fetch(request, { env: process.env });
}
