/**
 * Regression probes for the remaining production-audit gaps:
 * component update/lifecycle, hydrated stateful reactivity, SSR of
 * stateful components, and scheduler semantics.
 */
import {
  batch,
  component,
  computed,
  create,
  destroy,
  effect,
  h,
  hydrate,
  mount,
  onUpdated,
  reactive,
  register,
  renderToString,
  stop,
} from '../src/index';

describe('component lifecycle and update', () => {
  it('runs lifecycle hooks in order, including beforeMount and onUpdated', () => {
    const order: string[] = [];
    register('AuditLifecycle', {
      data: () => ({ n: 0 }),
      beforeCreate() { order.push('beforeCreate'); },
      created() { order.push('created'); },
      setup() {
        onUpdated(() => order.push('compositionUpdated'));
        return {};
      },
      beforeMount() { order.push('beforeMount'); },
      mounted() { order.push('mounted'); },
      beforeUpdate() { order.push('beforeUpdate'); },
      updated() { order.push('updated'); },
      render() {
        order.push('render');
        return h('p', {}, String(this.state.n));
      },
    });
    const instance = create('AuditLifecycle')!;
    const host = document.createElement('div');
    mount(instance, host);
    instance.state.n = 1;
    instance.update();
    expect(order).toEqual([
      'beforeCreate',
      'created',
      'render',
      'beforeMount',
      'mounted',
      'beforeUpdate',
      'render',
      'updated',
      'compositionUpdated',
    ]);
    destroy(instance);
  });

  it('replaces stale root event handlers on update', () => {
    const clicks: string[] = [];
    register('AuditRootHandler', {
      data: () => ({ mode: 'old' }),
      render() {
        const mode = this.state.mode as string;
        return h('button', { onClick: () => clicks.push(mode) }, mode);
      },
    });
    const instance = create('AuditRootHandler')!;
    const host = document.createElement('div');
    document.body.appendChild(host);
    mount(instance, host);
    instance.state.mode = 'new';
    instance.update();
    (instance.element as HTMLElement).click();
    expect(clicks).toEqual(['new']);
    destroy(instance);
    host.remove();
  });

  it('destroys nested component instances removed by an update', () => {
    const childEvents: string[] = [];
    const Child = component({
      name: 'AuditNestedChild',
      mounted() { childEvents.push('mounted'); },
      unmounted() { childEvents.push('unmounted'); },
      template: '<span>child</span>',
    });
    register('AuditNestedParent', {
      data: () => ({ show: true }),
      render() {
        return h('div', {}, this.state.show ? h(Child, {}) : h('span', {}, 'empty'));
      },
    });
    const instance = create('AuditNestedParent')!;
    const host = document.createElement('div');
    mount(instance, host);
    expect(childEvents).toEqual(['mounted']);
    instance.state.show = false;
    instance.update();
    expect(host.textContent).toContain('empty');
    expect(childEvents).toEqual(['mounted', 'unmounted']);
    destroy(instance);
  });

  it('destroy disposes scope even with a null element; double-destroy and update-after-destroy are safe', () => {
    let effectRuns = 0;
    const source = reactive({ n: 0 });
    register('AuditDestroyGuard', {
      setup() {
        effect(() => {
          effectRuns += 1;
          void source.n;
        });
        return {};
      },
      render() { return h('p', {}, 'x'); },
    });
    const instance = create('AuditDestroyGuard')!;
    expect(effectRuns).toBe(1);
    instance.element = null;
    destroy(instance);
    source.n = 1;
    expect(effectRuns).toBe(1);
    expect(() => destroy(instance)).not.toThrow();
    instance.update();
    expect(instance.element).toBeNull();
    expect(instance.mounted).toBe(false);
  });
});

describe('hydrated stateful components and SSR', () => {
  it('hydrated template component reacts to state changes without manual update', () => {
    document.body.innerHTML = '<article id="app"><span>7</span></article>';
    const root = document.querySelector('#app') as HTMLElement;
    const Counter = component({
      name: 'AuditHydratedCounter',
      data: () => ({ count: 7 }),
      template: '<article><span>{{count}}</span></article>',
    });
    const result = hydrate(root, h(Counter, {}));
    const instance = (root as HTMLElement & { _componentInstance: { state: { count: number } } })
      ._componentInstance;
    instance.state.count = 8;
    expect(root.textContent).toContain('8');
    result.dispose();
  });

  it('renderToString renders stateful components (render and template)', () => {
    const Label = component({
      name: 'AuditSsrLabel',
      data: () => ({ text: 'hello' }),
      render() { return h('p', { className: 'lbl' }, String(this.state.text)); },
    });
    expect(renderToString(h(Label, {})).html).toBe('<p class="lbl">hello</p>');

    const Counter = component({
      name: 'AuditSsrCounter',
      data: () => ({ count: 3 }),
      methods: { increment() { (this.state.count as number) += 1; } },
      template: '<button ok-on.click="increment()">{{count}}</button>',
    });
    const html = renderToString(h(Counter, {})).html;
    expect(html).toContain('>3</button>');
    expect(html).not.toContain('ok-on');
  });
});

describe('scheduler semantics', () => {
  it('computed diamond does not expose intermediate inconsistent values', () => {
    const source = reactive({ n: 1 });
    const doubled = computed(() => source.n * 2);
    const plusOne = computed(() => source.n + 1);
    const seen: string[] = [];
    const runner = effect(() => {
      seen.push(`${doubled.value}/${plusOne.value}`);
    });
    source.n = 2;
    expect(seen).toEqual(['2/2', '4/3']);
    stop(runner);
  });

  it('unchanged computed values do not invalidate downstream effects', () => {
    const source = reactive({ n: 1 });
    const parity = computed(() => source.n % 2);
    let runs = 0;
    const runner = effect(() => {
      runs += 1;
      void parity.value;
    });
    source.n = 3;
    expect(runs).toBe(1);
    source.n = 4;
    expect(runs).toBe(2);
    stop(runner);
  });

  it('array mutators do not expose intermediate states', () => {
    const list = reactive({ items: [3, 1, 2] });
    const seen: string[] = [];
    const runner = effect(() => {
      seen.push(list.items.join(','));
    });
    list.items.sort();
    list.items.splice(0, 1, 9, 8);
    expect(seen).toEqual(['3,1,2', '1,2,3', '9,8,2,3']);
    stop(runner);
  });

  it('self-triggering effects rerun with the new value instead of dropping it', () => {
    const source = reactive({ n: 0 });
    const seen: number[] = [];
    const runner = effect(() => {
      seen.push(source.n);
      if (source.n < 2) source.n += 1;
    });
    expect(seen).toEqual([0, 1, 2]);
    expect(source.n).toBe(2);
    stop(runner);
  });

  it('nested effects are owned by the parent effect and do not leak across reruns', () => {
    const outer = reactive({ n: 0 });
    const inner = reactive({ n: 0 });
    let innerRuns = 0;
    const runner = effect(() => {
      void outer.n;
      effect(() => {
        innerRuns += 1;
        void inner.n;
      });
    });
    expect(innerRuns).toBe(1);
    outer.n = 1;
    expect(innerRuns).toBe(2);
    inner.n = 1;
    // Only the latest nested effect may react; the leaked one would add a run.
    expect(innerRuns).toBe(3);
    stop(runner);
    inner.n = 2;
    expect(innerRuns).toBe(3);
  });

  it('batch still coalesces direct and computed triggers into one run', () => {
    const source = reactive({ n: 1 });
    const doubled = computed(() => source.n * 2);
    let runs = 0;
    const runner = effect(() => {
      runs += 1;
      void source.n;
      void doubled.value;
    });
    batch(() => {
      source.n = 2;
      source.n = 3;
    });
    expect(runs).toBe(2);
    stop(runner);
  });
});
