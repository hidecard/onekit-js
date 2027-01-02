// Live playground specimens — real OneKit state running inside the docs.
// Each initializer mounts into its container and returns a cleanup function
// that stops its effects/subscriptions when the reader navigates away.
import { reactive, effect, computed, watch } from 'getonekit/reactive';
import { createForm } from 'getonekit/forms';
import { createQueryClient } from 'getonekit/query';

export type PlaygroundId = 'counter' | 'todo' | 'cart' | 'form' | 'query';

const btn =
  'inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50';
const btnPrimary = `${btn} bg-brand-600 text-white hover:bg-brand-500`;
const btnGhost = `${btn} border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`;
const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-white';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/* ---------------- Counter: reactive + effect + watch ---------------- */
function mountCounter(el: HTMLElement): () => void {
  const state = reactive({ count: 0 });
  el.innerHTML = `
    <div class="flex flex-wrap items-center gap-4">
      <div class="flex items-center gap-2">
        <button type="button" data-act="dec" class="${btnGhost}" aria-label="Decrement">−</button>
        <span data-out class="min-w-16 text-center font-mono text-3xl font-bold text-slate-900 dark:text-white">0</span>
        <button type="button" data-act="inc" class="${btnPrimary}" aria-label="Increment">+</button>
      </div>
      <button type="button" data-act="reset" class="${btnGhost}">Reset</button>
      <p class="text-sm text-slate-500 dark:text-slate-400">effect runs: <span data-runs class="font-mono font-semibold">0</span>
      · last change: <span data-last class="font-mono font-semibold">—</span></p>
    </div>`;
  const out = el.querySelector<HTMLElement>('[data-out]')!;
  const runs = el.querySelector<HTMLElement>('[data-runs]')!;
  const last = el.querySelector<HTMLElement>('[data-last]')!;
  let runCount = 0;
  const stopEffect = effect(() => {
    runCount += 1;
    out.textContent = String(state.count);
    runs.textContent = String(runCount);
  });
  const stopWatch = watch(
    () => state.count,
    (next, previous) => {
      last.textContent = `${String(previous)} → ${String(next)}`;
    },
  );
  const onClick = (event: Event) => {
    const act = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'inc') state.count += 1;
    if (act === 'dec') state.count -= 1;
    if (act === 'reset') state.count = 0;
  };
  el.addEventListener('click', onClick);
  return () => {
    el.removeEventListener('click', onClick);
    stopEffect();
    stopWatch();
  };
}

/* ---------------- Todo: reactive list + computed ---------------- */
interface Todo { id: number; title: string; done: boolean }
function mountTodo(el: HTMLElement): () => void {
  const state = reactive({
    items: [
      { id: 1, title: 'npm i getonekit', done: true },
      { id: 2, title: 'Read the Reactive State page', done: false },
      { id: 3, title: 'Ship something with OneKit', done: false },
    ] as Todo[],
  });
  const remaining = computed(() => state.items.filter((item) => !item.done).length);
  el.innerHTML = `
    <form data-form class="flex gap-2">
      <input data-input class="${inputCls}" type="text" placeholder="Add a task…" aria-label="New task" maxlength="80" />
      <button type="submit" class="${btnPrimary}">Add</button>
    </form>
    <ul data-list class="mt-4 space-y-2"></ul>
    <p data-summary class="mt-4 text-sm text-slate-500 dark:text-slate-400"></p>`;
  const list = el.querySelector<HTMLElement>('[data-list]')!;
  const summary = el.querySelector<HTMLElement>('[data-summary]')!;
  const form = el.querySelector<HTMLFormElement>('[data-form]')!;
  const input = el.querySelector<HTMLInputElement>('[data-input]')!;
  const stop = effect(() => {
    list.innerHTML = state.items.length
      ? state.items
          .map(
            (item) => `
        <li class="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
          <input type="checkbox" data-toggle="${item.id}" ${item.done ? 'checked' : ''}
            class="h-4 w-4 accent-brand-600" aria-label="Toggle ${escapeHtml(item.title)}" />
          <span class="flex-1 text-sm ${item.done ? 'text-slate-400 line-through' : 'text-slate-800 dark:text-slate-100'}">${escapeHtml(item.title)}</span>
          <button type="button" data-remove="${item.id}" class="text-sm font-medium text-slate-400 hover:text-red-500" aria-label="Remove ${escapeHtml(item.title)}">Remove</button>
        </li>`,
          )
          .join('')
      : '<li class="text-sm text-slate-500">Your list is clear.</li>';
    summary.textContent = `${remaining.value} remaining · ${state.items.length} total`;
  });
  const onSubmit = (event: Event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    state.items.push({ id: Date.now(), title, done: false });
    input.value = '';
    input.focus();
  };
  const onChange = (event: Event) => {
    const target = event.target as HTMLInputElement;
    const id = Number(target.dataset.toggle);
    const item = state.items.find((todo) => todo.id === id);
    if (item) item.done = target.checked;
  };
  const onClick = (event: Event) => {
    const id = Number((event.target as HTMLElement).closest<HTMLElement>('[data-remove]')?.dataset.remove);
    if (id) state.items = state.items.filter((todo) => todo.id !== id);
  };
  form.addEventListener('submit', onSubmit);
  list.addEventListener('change', onChange);
  list.addEventListener('click', onClick);
  return () => {
    form.removeEventListener('submit', onSubmit);
    list.removeEventListener('change', onChange);
    list.removeEventListener('click', onClick);
    stop();
  };
}

/* ---------------- Cart: computed derivations ---------------- */
function mountCart(el: HTMLElement): () => void {
  const cart = reactive({
    items: [
      { name: 'Keyboard', price: 49, quantity: 1 },
      { name: 'Mouse', price: 25, quantity: 2 },
      { name: 'USB-C cable', price: 9, quantity: 3 },
    ],
  });
  const subtotal = computed(() => cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0));
  const tax = computed(() => Math.round(subtotal.value * 0.05 * 100) / 100);
  const total = computed(() => subtotal.value + tax.value);
  const money = (n: number) => `$${n.toFixed(2)}`;
  el.innerHTML = `
    <div data-rows class="space-y-2"></div>
    <dl class="mt-4 space-y-1 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
      <div class="flex justify-between"><dt class="text-slate-500">Subtotal (computed)</dt><dd data-subtotal class="font-mono font-semibold"></dd></div>
      <div class="flex justify-between"><dt class="text-slate-500">Tax 5% (computed)</dt><dd data-tax class="font-mono font-semibold"></dd></div>
      <div class="flex justify-between text-base"><dt class="font-semibold text-slate-900 dark:text-white">Total (computed)</dt><dd data-total class="font-mono font-bold text-brand-600 dark:text-brand-300"></dd></div>
    </dl>`;
  const rows = el.querySelector<HTMLElement>('[data-rows]')!;
  const stop = effect(() => {
    rows.innerHTML = cart.items
      .map(
        (item, index) => `
      <div class="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
        <span class="flex-1 text-sm font-medium text-slate-800 dark:text-slate-100">${escapeHtml(item.name)}
          <span class="text-slate-400">· ${money(item.price)}</span></span>
        <button type="button" data-dec="${index}" class="${btnGhost} !px-2.5 !py-1" aria-label="Decrease ${escapeHtml(item.name)}">−</button>
        <span class="min-w-8 text-center font-mono text-sm font-semibold">${item.quantity}</span>
        <button type="button" data-inc="${index}" class="${btnGhost} !px-2.5 !py-1" aria-label="Increase ${escapeHtml(item.name)}">+</button>
        <span class="min-w-16 text-right font-mono text-sm">${money(item.price * item.quantity)}</span>
      </div>`,
      )
      .join('');
    el.querySelector<HTMLElement>('[data-subtotal]')!.textContent = money(subtotal.value);
    el.querySelector<HTMLElement>('[data-tax]')!.textContent = money(tax.value);
    el.querySelector<HTMLElement>('[data-total]')!.textContent = money(total.value);
  });
  const onClick = (event: Event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-inc],[data-dec]');
    if (!target) return;
    const inc = target.dataset.inc;
    const index = Number(inc ?? target.dataset.dec);
    const item = cart.items[index];
    if (!item) return;
    item.quantity = Math.max(0, item.quantity + (inc !== undefined ? 1 : -1));
  };
  el.addEventListener('click', onClick);
  return () => {
    el.removeEventListener('click', onClick);
    stop();
  };
}

/* ---------------- Form: createForm validation ---------------- */
function mountForm(el: HTMLElement): () => void {
  const form = createForm({ email: '', name: '' }, (values) => {
    const errors: { email?: string; name?: string } = {};
    if (!values.name.trim()) errors.name = 'Name is required';
    if (!values.email.includes('@')) errors.email = 'Enter a valid email';
    return errors;
  });
  el.innerHTML = `
    <form data-form class="space-y-4" novalidate>
      <div>
        <label class="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" for="pg-name">Name</label>
        <input id="pg-name" data-field="name" class="${inputCls}" type="text" placeholder="Arkar Yan" autocomplete="name" />
        <p data-error="name" class="mt-1 min-h-5 text-sm text-red-600 dark:text-red-400"></p>
      </div>
      <div>
        <label class="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" for="pg-email">Email</label>
        <input id="pg-email" data-field="email" class="${inputCls}" type="email" placeholder="you@example.com" autocomplete="email" />
        <p data-error="email" class="mt-1 min-h-5 text-sm text-red-600 dark:text-red-400"></p>
      </div>
      <div class="flex items-center gap-3">
        <button type="submit" data-submit class="${btnPrimary}">Submit</button>
        <button type="button" data-reset class="${btnGhost}">Reset</button>
        <p data-status class="text-sm text-slate-500 dark:text-slate-400" role="status"></p>
      </div>
    </form>`;
  const formEl = el.querySelector<HTMLFormElement>('[data-form]')!;
  const status = el.querySelector<HTMLElement>('[data-status]')!;
  const submitBtn = el.querySelector<HTMLButtonElement>('[data-submit]')!;
  const render = () => {
    (['name', 'email'] as const).forEach((field) => {
      const errorEl = el.querySelector<HTMLElement>(`[data-error="${field}"]`)!;
      const message = form.state.touched[field] ? form.state.errors[field] : undefined;
      errorEl.textContent = message ?? '';
      // Reserve the error line's height: showing it on blur must not shift
      // layout between mousedown and mouseup and eat the Submit click.
      errorEl.classList.toggle('invisible', !message);
    });
    submitBtn.disabled = form.state.submitting;
    const label = form.state.submitting ? 'Submitting…' : 'Submit';
    if (submitBtn.textContent !== label) submitBtn.textContent = label;
  };
  const unsubscribe = form.subscribe(render);
  render();
  const onInput = (event: Event) => {
    const input = event.target as HTMLInputElement;
    const field = input.dataset.field as 'name' | 'email' | undefined;
    if (field) form.setField(field, input.value);
  };
  const onFocusOut = (event: Event) => {
    const input = event.target as HTMLInputElement;
    const field = input.dataset.field as 'name' | 'email' | undefined;
    if (field) {
      form.touch(field);
      void form.validate();
    }
  };
  const onSubmit = (event: Event) => {
    event.preventDefault();
    (['name', 'email'] as const).forEach((field) => form.touch(field));
    void form
      .submit(async (values) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        status.textContent = `Saved ${values.name} <${values.email}>`;
      })
      .then((ok) => {
        if (!ok) status.textContent = 'Fix the errors above, then submit again.';
      });
  };
  const onClick = (event: Event) => {
    if ((event.target as HTMLElement).closest('[data-reset]')) {
      form.reset();
      formEl.reset();
      status.textContent = '';
      render();
    }
  };
  formEl.addEventListener('input', onInput);
  formEl.addEventListener('focusout', onFocusOut);
  formEl.addEventListener('submit', onSubmit);
  el.addEventListener('click', onClick);
  return () => {
    unsubscribe();
    formEl.removeEventListener('input', onInput);
    formEl.removeEventListener('focusout', onFocusOut);
    formEl.removeEventListener('submit', onSubmit);
    el.removeEventListener('click', onClick);
  };
}

/* ---------------- Query: QueryClient cache ---------------- */
function mountQuery(el: HTMLElement): () => void {
  const queries = createQueryClient({ gcTime: 60_000, maxEntries: 50 });
  let loaderRuns = 0;
  const loadProfile = async (): Promise<{ name: string; fetchedAt: string }> => {
    loaderRuns += 1;
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { name: 'OneKit developer', fetchedAt: new Date().toLocaleTimeString() };
  };
  el.innerHTML = `
    <div class="flex flex-wrap items-center gap-3">
      <button type="button" data-fetch class="${btnPrimary}">Fetch profile</button>
      <button type="button" data-invalidate class="${btnGhost}">Invalidate cache</button>
      <p class="text-sm text-slate-500 dark:text-slate-400">loader runs: <span data-runs class="font-mono font-semibold">0</span></p>
    </div>
    <pre data-out class="mt-4 overflow-x-auto rounded-lg bg-slate-100 p-3 font-mono text-[13px] text-slate-700 dark:bg-slate-900 dark:text-slate-200">No data yet — fetch once, then fetch again inside staleTime (10s).</pre>`;
  const out = el.querySelector<HTMLElement>('[data-out]')!;
  const runs = el.querySelector<HTMLElement>('[data-runs]')!;
  const fetchBtn = el.querySelector<HTMLButtonElement>('[data-fetch]')!;
  const onClick = (event: Event) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-invalidate]')) {
      queries.invalidateQueries(['profile']);
      out.textContent = 'Cache invalidated — the next fetch will run the loader again.';
      return;
    }
    if (!target.closest('[data-fetch]')) return;
    fetchBtn.disabled = true;
    const started = performance.now();
    void queries
      .fetch(['profile'], loadProfile, { staleTime: 10_000 })
      .then((data) => {
        const ms = Math.max(0, Math.round(performance.now() - started));
        runs.textContent = String(loaderRuns);
        out.textContent = `${JSON.stringify(data, null, 2)}\n// resolved in ${ms}ms ${ms < 50 ? '(cache hit)' : '(loader ran)'}`;
      })
      .catch((error: unknown) => {
        out.textContent = `Error: ${error instanceof Error ? error.message : String(error)}`;
      })
      .finally(() => {
        fetchBtn.disabled = false;
      });
  };
  el.addEventListener('click', onClick);
  return () => {
    el.removeEventListener('click', onClick);
    queries.dispose();
  };
}

const MOUNTERS: Record<PlaygroundId, (el: HTMLElement) => () => void> = {
  counter: mountCounter,
  todo: mountTodo,
  cart: mountCart,
  form: mountForm,
  query: mountQuery,
};

export function mountPlayground(id: PlaygroundId, el: HTMLElement): () => void {
  return MOUNTERS[id](el);
}
