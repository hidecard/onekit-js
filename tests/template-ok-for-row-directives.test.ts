import { compileTemplate } from '../src/modules/template';
import { reactive } from '../src/modules/reactive';
import { create, destroy, mount, register } from '../src/modules/component';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('ok-for row directives', () => {
  it('attaches ok-on inside rows with item and index in scope', async () => {
    const picked: string[] = [];
    const state = reactive({
      todos: [
        { id: 1, label: 'Write' },
        { id: 2, label: 'Ship' },
      ],
      pick(todo: { label: string }, index: number) {
        picked.push(`${index}:${todo.label}`);
      },
    });
    const element = compileTemplate(
      '<ul><li ok-for="(todo, i) in todos"><button ok-on.click="pick(todo, i)">{{todo.label}}</button></li></ul>',
      state,
    );
    const buttons = element.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    (buttons[1] as HTMLButtonElement).click();
    (buttons[0] as HTMLButtonElement).click();
    expect(picked).toEqual(['1:Ship', '0:Write']);
    await tick();
  });

  it('attaches ok-model inside rows and keeps it in sync both ways', async () => {
    const state = reactive({
      todos: [
        { id: 1, label: 'Write', done: true },
        { id: 2, label: 'Ship', done: false },
      ],
    });
    const element = compileTemplate(
      '<ul><li ok-for="todo in todos"><input type="checkbox" ok-model="todo.done"><input ok-model="todo.label"></li></ul>',
      state,
    );
    const boxes = element.querySelectorAll('input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
    const texts = element.querySelectorAll('input:not([type="checkbox"])') as NodeListOf<HTMLInputElement>;
    expect(boxes[0].checked).toBe(true);
    expect(boxes[1].checked).toBe(false);
    expect(texts[0].value).toBe('Write');

    boxes[1].checked = true;
    boxes[1].dispatchEvent(new Event('change', { bubbles: true }));
    expect(state.todos[1].done).toBe(true);

    texts[0].value = 'Write tests';
    texts[0].dispatchEvent(new Event('input', { bubbles: true }));
    expect(state.todos[0].label).toBe('Write tests');

    state.todos[0].done = false;
    await tick();
    expect(boxes[0].checked).toBe(false);
  });

  it('attaches ok-bind and ok-if inside rows, including on the ok-for element itself', async () => {
    const state = reactive({
      todos: [
        { id: 1, label: 'Write', done: true },
        { id: 2, label: 'Ship', done: false },
      ],
    });
    const element = compileTemplate(
      '<ul><li ok-for="todo in todos" ok-bind.class="todo.done ? \'done\' : \'open\'">' +
        '<span ok-bind.title="todo.label">{{todo.label}}</span>' +
        '<em ok-if="todo.done">finished</em></li></ul>',
      state,
    );
    const rows = element.querySelectorAll('li');
    expect(rows[0].className).toBe('done');
    expect(rows[1].className).toBe('open');
    expect(element.querySelectorAll('span')[1].getAttribute('title')).toBe('Ship');
    expect((element.querySelectorAll('em')[0] as HTMLElement).style.display).toBe('');
    expect((element.querySelectorAll('em')[1] as HTMLElement).style.display).toBe('none');

    state.todos[1].done = true;
    await tick();
    expect(rows[1].className).toBe('done');
    expect((element.querySelectorAll('em')[1] as HTMLElement).style.display).toBe('');
  });

  it('reads live root state from inside rows', async () => {
    const state = reactive({
      selectedId: 2,
      todos: [
        { id: 1, label: 'Write' },
        { id: 2, label: 'Ship' },
      ],
    });
    const element = compileTemplate(
      '<ul><li ok-for="todo in todos"><span ok-if="todo.id === selectedId">selected</span>{{todo.label}}</li></ul>',
      state,
    );
    const marks = element.querySelectorAll('span');
    expect((marks[0] as HTMLElement).style.display).toBe('none');
    expect((marks[1] as HTMLElement).style.display).toBe('');

    state.selectedId = 1;
    await tick();
    expect((marks[0] as HTMLElement).style.display).toBe('');
    expect((marks[1] as HTMLElement).style.display).toBe('none');
  });

  it('keeps row handlers correct after reorder and disposes removed rows', async () => {
    const picked: string[] = [];
    const state = reactive({
      todos: [
        { id: 1, label: 'Write' },
        { id: 2, label: 'Ship' },
      ],
      pick(todo: { label: string }) {
        picked.push(todo.label);
      },
    });
    const element = compileTemplate(
      '<ul><li ok-for="todo in todos"><button ok-on.click="pick(todo)">{{todo.label}}</button></li></ul>',
      state,
    );
    const shipButton = element.querySelectorAll('button')[1] as HTMLButtonElement;

    state.todos = [state.todos[1], state.todos[0]];
    await tick();
    const buttons = element.querySelectorAll('button');
    expect(buttons[0]).toBe(shipButton);
    (buttons[0] as HTMLButtonElement).click();
    expect(picked).toEqual(['Ship']);

    state.todos = [state.todos[1]];
    await tick();
    expect(element.querySelectorAll('li')).toHaveLength(1);
    shipButton.click();
    expect(picked).toEqual(['Ship']);
  });

  it('supports nested ok-for with directives in the inner rows', async () => {
    const removed: string[] = [];
    const state = reactive({
      groups: [
        { id: 'g1', name: 'Home', items: [{ id: 'a', label: 'Milk' }, { id: 'b', label: 'Rice' }] },
        { id: 'g2', name: 'Work', items: [{ id: 'c', label: 'Report' }] },
      ],
      remove(group: { name: string }, item: { label: string }) {
        removed.push(`${group.name}/${item.label}`);
      },
    });
    const element = compileTemplate(
      '<div><section ok-for="group in groups"><h2>{{group.name}}</h2><ul>' +
        '<li ok-for="(item, i) in group.items"><button ok-on.click="remove(group, item)">{{i}} {{item.label}}</button></li>' +
        '</ul></section></div>',
      state,
    );
    expect(element.querySelectorAll('section')).toHaveLength(2);
    const buttons = element.querySelectorAll('button');
    expect(Array.from(buttons).map((b) => b.textContent)).toEqual(['0 Milk', '1 Rice', '0 Report']);
    (buttons[2] as HTMLButtonElement).click();
    (buttons[0] as HTMLButtonElement).click();
    expect(removed).toEqual(['Work/Report', 'Home/Milk']);
    await tick();
  });
});

describe('ok-for row directives in a component (.okjs docs pattern)', () => {
  it('binds ok-model and ok-on.click per row and keeps derived text live', async () => {
    register('DocsTodoApp', {
      name: 'DocsTodoApp',
      data: () => ({
        draft: '',
        todos: [
          { id: 1, title: 'Read Part 1', done: true },
          { id: 2, title: 'Build the list', done: false },
        ],
      }),
      methods: {
        add(this: any) {
          const title = String(this.state.draft).trim();
          if (!title) return;
          this.state.todos = [...this.state.todos, { id: Date.now(), title, done: false }];
          this.state.draft = '';
        },
        remove(this: any, id: number) {
          this.state.todos = this.state.todos.filter((todo: any) => todo.id !== id);
        },
        remaining(this: any) {
          return this.state.todos.filter((todo: any) => !todo.done).length;
        },
      },
      template:
        '<section><form ok-on.submit.prevent="add()">' +
        '<input ok-model="draft" type="text"><button type="submit">Add</button></form>' +
        '<ul><li ok-for="todo in todos">' +
        '<input type="checkbox" ok-model="todo.done"><span>{{todo.title}}</span>' +
        '<button type="button" ok-on.click="remove(todo.id)">Remove</button>' +
        '</li></ul><p>{{remaining()}} remaining</p></section>',
    });
    const target = document.createElement('div');
    document.body.appendChild(target);
    const instance = create('DocsTodoApp');
    expect(instance).not.toBeNull();
    mount(instance!, target);
    try {
      const boxes = target.querySelectorAll('input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
      expect(boxes).toHaveLength(2);
      expect(boxes[0].checked).toBe(true);
      expect(target.querySelector('p')?.textContent).toBe('1 remaining');

      boxes[1].checked = true;
      boxes[1].dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      expect(target.querySelector('p')?.textContent).toBe('0 remaining');

      const removeButtons = target.querySelectorAll('li button');
      (removeButtons[0] as HTMLButtonElement).click();
      await tick();
      expect(target.querySelectorAll('li')).toHaveLength(1);
      expect(target.querySelector('li span')?.textContent).toBe('Build the list');
    } finally {
      destroy(instance!);
      target.remove();
    }
  });
});
