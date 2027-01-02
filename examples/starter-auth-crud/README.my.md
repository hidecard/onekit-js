# OneKit Starter — Auth + CRUD

[English](README.md)

Login validation၊ protected route၊ shared store နှင့် CRUD အပြည့်အစုံ —
screen တိုင်းသည် `.okjs` file ဖြစ်သည်။ npm မှ `getonekit@3.2.3` ကို သုံးထားသည်။

## Run ရန်

```bash
npm install
npm run dev
```

Demo account: `demo@onekit.dev` / `onekit123`

`npm run build` သည် type-check လုပ်ပြီး `dist/` သို့ build လုပ်ပေးသည်။
History-mode routing အတွက် production တွင် `/items` ကို `index.html` သို့
fallback ပေးရန် server လိုအပ်သည် (`vite preview` က local တွင် လုပ်ပေးသည်)။

## ပါဝင်သောအရာများ

| File | ပြသသောအရာ |
| --- | --- |
| `src/pages/LoginPage.okjs` | `getonekit/forms` မှ `createForm`: email/password validation၊ touched error များ၊ guarded submit |
| `src/pages/ItemsPage.okjs` | `ok-for` CRUD row များ၊ row တစ်ခုချင်းစီအတွက် `ok-model`/`ok-on.click`၊ add + edit + delete |
| `src/stores/app.ts` | `defineStore` auth + items store များ (state, getters, actions) |
| `src/app-router.ts` | `beforeEnter` guard ပါသော `createRouter`: sign out ထားလျှင် `/items` မှ `/login` သို့ redirect လုပ်သည် |
| `src/main.ts` | Mount glue သာ: page များ register လုပ်ပြီး matched route ကို mount လုပ်သည် |

## အစစ်အမှန် ဖြစ်အောင် လုပ်ရန်

- `LoginPage.okjs` ထဲက demo credential စစ်ဆေးမှုကို သင့် API call ဖြင့် အစားထိုးပါ။
- Token အစစ်များကို browser storage တွင် ဘယ်တော့မှ မသိမ်းပါနှင့် — demo က
  refresh လုပ်လျှင် sign in ဆက်ရှိနေစေရန် email ကိုသာ မှတ်ထားသည်။
- Items store action များကို API call များဖြင့် အစားထိုးပါ၊ screen ပြောင်းရန် မလိုပါ။

Docs: https://onekit-js-docs.vercel.app/quick-start ·
https://onekit-js-docs.vercel.app/router
