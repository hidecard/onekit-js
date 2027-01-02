# OneKit OKJS (.okjs) for VS Code

Editor support for [OneKit JS](https://github.com/hidecard/onekit-js) `.okjs`
single-file components — one file with a `<script>`, a `<template>`, and a
`<style>` block.

## Features

- **Syntax highlighting (TextMate grammar)**
  - `<script lang="ts">` embedded as **TypeScript**; `<script lang="js">` (or
    no `lang`) embedded as **JavaScript**
  - `<template>` as HTML, with `{{ expression }}` interpolation and
    `ok-*` directives (`ok-if`, `ok-for`, `ok-model`, `ok-bind.*`,
    `ok-on.*`, `ok-show`, `ok-html`, and custom `ok-*` directives)
    highlighted, and the expression inside a directive value highlighted
    as TypeScript
  - `<style>` / `<style scoped>` embedded as **CSS**
- **Language configuration** — bracket matching/auto-closing, comments,
  folding regions, indentation and Enter rules for tags
- **Snippets** — see the table below

This extension is highlighting/configuration/snippets only: it does not add
a language server, IntelliSense, or diagnostics. Compilation and HMR come
from the OneKit Vite plugin (`getonekit/vite`).

## Example

```okjs
<script lang="ts">
export default {
  name: 'Counter',
  data: () => ({ count: 0 }),
  methods: {
    increment(this: any) {
      this.state.count += 1;
    },
  },
};
</script>

<template>
  <section class="counter">
    <h1>Count: {{count}}</h1>
    <button ok-on.click="increment()" type="button">Increment</button>
  </section>
</template>

<style scoped>
.counter { padding: 1rem; }
</style>
```

A fuller example ships in `examples/Counter.okjs`.

## Snippets

| Prefix | Inserts |
|---|---|
| `ok-component` | Full component (`lang="ts"` script + template + scoped style) |
| `ok-component-js` | Full component with `lang="js"` |
| `ok-for` | Keyed `ok-for` list (`ok-bind.key` per row) |
| `ok-for-index` | `ok-for` with `(item, i) in items` |
| `ok-if` | Conditional element |
| `ok-show` | Visibility toggle |
| `ok-form` | Form with `ok-on.submit.prevent` + `ok-model` input |
| `ok-model` | Two-way bound input |
| `ok-on` | Event handler attribute (`ok-on.click`, …) |
| `ok-bind` | Bound attribute (`ok-bind.class`, …) |
| `ok-interpolation` | `{{ expression }}` |
| `ok-script` / `ok-template` / `ok-style` | Individual blocks |

Note: the `ok-form` snippet expects a `draft` object and a `submit` method
in your `<script>` block (`ok-model` needs an assignable path such as
`draft.title`).

## Install from VSIX (local)

```bash
cd vscode-onekit
npx @vscode/vsce package --no-dependencies
code --install-extension onekit-okjs-0.1.0.vsix
```

Or in VS Code: Extensions view → `...` menu → **Install from VSIX...**.
Reload the window if an already-open `.okjs` file does not switch language
mode.

## Known limitations

- A nested `</template>` inside the template block ends template
  highlighting early (TextMate grammars cannot count nesting).
- `{{ ... }}` ends at the first `}}`, so an object literal inside an
  interpolation can end highlighting early.
- `<style>` is always highlighted as plain CSS (the OneKit compiler's
  style block is CSS; `scoped` is supported).

## License

MIT — see `LICENSE`.

---

# မြန်မာ (Myanmar)

[OneKit JS](https://github.com/hidecard/onekit-js) ၏ `.okjs` single-file
component များအတွက် VS Code editor support ဖြစ်သည်။ ဖိုင်တစ်ခုတည်းတွင်
`<script>`၊ `<template>`၊ `<style>` block သုံးခု ပါဝင်သည်။

## လုပ်ဆောင်ချက်များ

- **Syntax highlighting (TextMate grammar)**
  - `<script lang="ts">` ကို **TypeScript** အဖြစ်၊ `<script lang="js">`
    (သို့မဟုတ် `lang` မပါလျှင်) **JavaScript** အဖြစ် highlight လုပ်ပေးသည်
  - `<template>` ကို HTML အဖြစ် highlight လုပ်ပြီး `{{ expression }}`
    interpolation နှင့် `ok-*` directive များ (`ok-if`၊ `ok-for`၊
    `ok-model`၊ `ok-bind.*`၊ `ok-on.*`၊ `ok-show`၊ `ok-html` နှင့်
    custom `ok-*` directive များ) ကို သီးခြား အရောင်ဖြင့် ပြပေးသည်။
    Directive value ထဲက expression ကိုလည်း TypeScript အဖြစ်
    highlight လုပ်ပေးသည်
  - `<style>` / `<style scoped>` ကို **CSS** အဖြစ် highlight လုပ်ပေးသည်
- **Language configuration** — bracket matching/auto-closing၊ comment၊
  folding region၊ indentation နှင့် tag အတွက် Enter rule များ
- **Snippets** — အောက်ပါ ဇယားကို ကြည့်ပါ

ဤ extension သည် highlighting / configuration / snippets သာ ဖြစ်သည်။
Language server၊ IntelliSense၊ diagnostics မပါဝင်ပါ။ Compile နှင့် HMR
ကို OneKit Vite plugin (`getonekit/vite`) က လုပ်ပေးသည်။

## Snippets

| Prefix | ထည့်ပေးသည့်အရာ |
|---|---|
| `ok-component` | Component အပြည့်အစုံ (`lang="ts"` script + template + scoped style) |
| `ok-component-js` | `lang="js"` ဖြင့် component အပြည့်အစုံ |
| `ok-for` | Keyed `ok-for` list (row တိုင်းတွင် `ok-bind.key`) |
| `ok-for-index` | `(item, i) in items` ဖြင့် `ok-for` |
| `ok-if` | အခြေအနေအလိုက် ပြသော element |
| `ok-show` | ပြခြင်း/ဖျောက်ခြင်း toggle |
| `ok-form` | `ok-on.submit.prevent` + `ok-model` input ပါသော form |
| `ok-model` | Two-way bound input |
| `ok-on` | Event handler attribute (`ok-on.click` စသည်) |
| `ok-bind` | Bound attribute (`ok-bind.class` စသည်) |
| `ok-interpolation` | `{{ expression }}` |
| `ok-script` / `ok-template` / `ok-style` | Block တစ်ခုချင်းစီ |

မှတ်ချက် — `ok-form` snippet အတွက် `<script>` block တွင် `draft`
object နှင့် `submit` method လိုအပ်သည် (`ok-model` သည် `draft.title`
ကဲ့သို့ assign လုပ်နိုင်သော path လိုအပ်သည်)။

## VSIX မှ install လုပ်ခြင်း (local)

```bash
cd vscode-onekit
npx @vscode/vsce package --no-dependencies
code --install-extension onekit-okjs-0.1.0.vsix
```

သို့မဟုတ် VS Code တွင် Extensions view → `...` menu →
**Install from VSIX...** ကို ရွေးပါ။ ဖွင့်ထားပြီးသား `.okjs` ဖိုင်
language mode မပြောင်းပါက window ကို reload လုပ်ပါ။

## သိထားသင့်သော ကန့်သတ်ချက်များ

- Template block အတွင်း nested `</template>` ပါလျှင် template
  highlighting စောပြီး ဆုံးသွားနိုင်သည် (TextMate grammar သည် nesting
  ကို မရေတွက်နိုင်ပါ)။
- `{{ ... }}` သည် ပထမ `}}` တွင် ဆုံးသဖြင့် interpolation အတွင်း
  object literal ပါလျှင် highlighting စောပြီး ဆုံးနိုင်သည်။
- `<style>` ကို plain CSS အဖြစ်သာ highlight လုပ်သည် (OneKit compiler
  ၏ style block သည် CSS ဖြစ်ပြီး `scoped` ကို support လုပ်သည်)။
