# OneKit JS — Documentation Site

The official OneKit JS documentation website, built **only with OneKit itself**
(`getonekit@3.2.1`) + Tailwind CSS v4 + Vite. No React, Vue, or any other UI
framework — routing (`getonekit/router`, hash mode), reactive state
(`getonekit/reactive`), the live counter/todo/cart/form/query playgrounds, search,
and the theme toggle are all OneKit.

## Develop

```bash
npm install
npm run dev
```

## Build

```bash
npm run build   # tsc --noEmit && vite build  →  dist/
npm run preview # serve the production build locally
```

## Deploy (Vercel)

`vercel.json` is included (framework: vite, output: `dist`, SPA rewrite to
`index.html`). From this directory:

```bash
npx vercel        # preview deployment
npx vercel --prod # production
```

Or import the repository in Vercel and set the **Root Directory** to
`docs-site`. Hash routing means the site also works on any static host with
no rewrite rules.

## Structure

- `src/content.ts` — all documentation pages (examples taken from `../docs/`)
- `src/main.ts` — app shell, OneKit router, search, theme, TOC, code blocks
- `src/playgrounds.ts` — live OneKit specimens (counter, todo, cart, form, query)
- `src/style.css` — Tailwind v4 theme + documentation prose styles
