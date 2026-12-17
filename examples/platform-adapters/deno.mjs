// Deno entrypoint (app-owned). Run: deno run --allow-net --allow-env deno.mjs
// Env access stays app-owned: Deno.env.get('API_KEY').
import { createServerApp } from 'onekit-js';
import { createEdgeHandler } from 'onekit-js/edge';

const app = createServerApp();
app.get('/health', (ctx) => ctx.json({ ok: true, runtime: 'deno' }));

const edge = createEdgeHandler(app);
Deno.serve((request) => edge.fetch(request, { env: Deno.env.toObject() }));
