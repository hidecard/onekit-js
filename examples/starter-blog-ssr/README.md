# OneKit Starter — Blog + SSR

[မြန်မာ](README.my.md)

Blog list/detail screens in `.okjs`, data from route loaders, and the same
loaders rendering HTML on the server. Built on `getonekit@3.2.3` from npm.

## Run

```bash
npm install
npm run dev        # client app (list at /, detail at /posts/:slug)
npm run build      # client build + server bundle (dist-server/)
npm run ssr:check  # render / and a detail page on the server, print HTML
```

## What is inside

| File | Shows |
| --- | --- |
| `src/pages/PostListPage.okjs` | List screen; `posts` prop comes from the route loader, rows via `ok-for` |
| `src/pages/PostDetailPage.okjs` | Detail screen; `post` prop from the `/posts/:slug` loader, not-found state for unknown slugs |
| `src/app-router.ts` | One route table for client + server: `loader` per route, history mode in browser, memory mode on server |
| `src/data/posts.ts` | Simulated async data source (`loadPosts`/`loadPost`) — swap for `fetch` |
| `src/entry-server.ts` | Server glue: fresh router + SSR context per request, `renderToString` + `h()` |
| `src/main.ts` | Mount glue only: register pages, mount matched route with loader data as props |

Note: screens are `.okjs` on the client; the server entry renders the same
loader data with `h()` VNodes, which is OneKit's documented SSR shape.
Streaming SSR / prerender surfaces are labelled Experimental upstream —
this starter uses the Stable `renderToString` baseline only.

Docs: https://onekit-js-docs.vercel.app/router ·
https://onekit-js-docs.vercel.app/quick-start
