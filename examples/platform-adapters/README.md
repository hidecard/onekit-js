# Platform adapter examples (app-owned, no new packages)

Workers / Deno / Vercel wiring using existing OneKit helpers
(`createEdgeHandler`, deployment cache headers, ISR observability).
OneKit ships no vendor packages; the platform entrypoint, env bindings,
and deployment config stay in your app.

## Environment typing without vendor types

Declare only the bindings you use, locally:

```ts
// workers: bindings arrive as the second fetch argument
interface Env { KV: { get(k: string): Promise<string | null> }; API_KEY: string }
// deno: Deno.env.get('API_KEY') — type via a local interface, no @types needed
// vercel: process.env.API_KEY (Node runtime) or request-scoped env (edge)
```

Platform-native typings (`@cloudflare/workers-types`, Deno lib, Vercel
types) are optional app dependencies; OneKit types never require them.
Publish/acceptance of official adapter packages remains a separate
Smith-approved milestone.
