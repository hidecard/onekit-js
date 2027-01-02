# OneKit Starter — Blog + SSR

[English](README.md)

`.okjs` blog list/detail screen များ၊ route loader များမှ data နှင့်
loader များကိုပင် server ပေါ်တွင် HTML render လုပ်ခြင်း။
npm မှ `getonekit@3.2.3` ကို သုံးထားသည်။

## Run ရန်

```bash
npm install
npm run dev        # client app (list က / ၊ detail က /posts/:slug)
npm run build      # client build + server bundle (dist-server/)
npm run ssr:check  # / နှင့် detail page တစ်ခုကို server ပေါ်တွင် render လုပ်ပြီး HTML ပြသည်
```

## ပါဝင်သောအရာများ

| File | ပြသသောအရာ |
| --- | --- |
| `src/pages/PostListPage.okjs` | List screen; `posts` prop သည် route loader မှ လာသည်၊ row များကို `ok-for` ဖြင့် ပြသည် |
| `src/pages/PostDetailPage.okjs` | Detail screen; `post` prop သည် `/posts/:slug` loader မှ လာသည်၊ slug မရှိလျှင် not-found ပြသည် |
| `src/app-router.ts` | Client + server အတွက် route table တစ်ခုတည်း: route တိုင်းတွင် `loader`၊ browser တွင် history mode၊ server တွင် memory mode |
| `src/data/posts.ts` | အတု async data source (`loadPosts`/`loadPost`) — `fetch` ဖြင့် အစားထိုးနိုင်သည် |
| `src/entry-server.ts` | Server glue: request တိုင်းအတွက် router + SSR context အသစ်၊ `renderToString` + `h()` |
| `src/main.ts` | Mount glue သာ: page များ register လုပ်ပြီး loader data ကို props အဖြစ် ပေးကာ matched route ကို mount လုပ်သည် |

မှတ်ချက်: screen များသည် client တွင် `.okjs` ဖြစ်သည်၊ server entry က
loader data ကိုပင် `h()` VNode များဖြင့် render လုပ်သည် — ၎င်းသည် OneKit ၏
documented SSR ပုံစံ ဖြစ်သည်။ Streaming SSR / prerender surface များကို
upstream တွင် Experimental ဟု သတ်မှတ်ထားသည် — ဤ starter က Stable
`renderToString` baseline ကိုသာ သုံးသည်။

Docs: https://onekit-js-docs.vercel.app/router ·
https://onekit-js-docs.vercel.app/quick-start
