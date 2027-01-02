# OneKit Starter — Auth + CRUD

[မြန်မာ](README.my.md)

Login validation, a protected route, a shared store and full CRUD — every
screen is a `.okjs` file. Built on `getonekit@3.2.3` from npm.

## Run

```bash
npm install
npm run dev
```

Demo account: `demo@onekit.dev` / `onekit123`

`npm run build` type-checks and builds to `dist/`. History-mode routing
needs a server fallback to `index.html` for `/items` in production
(`vite preview` handles it locally).

## What is inside

| File | Shows |
| --- | --- |
| `src/pages/LoginPage.okjs` | `createForm` from `getonekit/forms`: email/password validation, touched errors, guarded submit |
| `src/pages/ItemsPage.okjs` | CRUD rows with `ok-for`, per-row `ok-model`/`ok-on.click`, add + edit + delete |
| `src/stores/app.ts` | `defineStore` auth + items stores (state, getters, actions) |
| `src/app-router.ts` | `createRouter` with a `beforeEnter` guard: `/items` redirects to `/login` when signed out |
| `src/main.ts` | Mount glue only: register pages, mount the matched route |

## Make it real

- Replace the demo credential check in `LoginPage.okjs` with your API call.
- Never persist real tokens in browser storage — the demo only remembers
  the email so refresh keeps you signed in.
- Swap the items store actions for API calls; the screen does not change.

Docs: https://onekit-js-docs.vercel.app/quick-start ·
https://onekit-js-docs.vercel.app/router
