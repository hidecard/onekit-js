import { compileTemplate } from '../src/modules/template';
import { reactive } from '../src/modules/reactive';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Perf regression guard for the keyed ok-for diff. Wall-clock assertions
// are flaky in CI, so these count DOM moves instead: reconciliation must
// never re-insert a surviving row that is already in the right relative
// order. (The old index-placement diff re-inserted every survivor when
// the first row was removed — n(n-1)/2 insertBefore calls over a
// remove-all, ~300ms+ for 100 rows in jsdom.)
describe('ok-for keyed reconciliation', () => {
  let insertBefore: jest.SpyInstance;
  let removeChild: jest.SpyInstance;

  beforeEach(() => {
    insertBefore = jest.spyOn(Node.prototype, 'insertBefore');
    removeChild = jest.spyOn(Node.prototype, 'removeChild');
  });

  afterEach(() => {
    insertBefore.mockRestore();
    removeChild.mockRestore();
  });

  const makeList = (rows: number) => {
    const state = reactive({
      items: Array.from({ length: rows }, (_, i) => ({ id: i + 1, label: `Task ${i + 1}` })),
      remove(id: number) {
        state.items = state.items.filter((item) => item.id !== id);
      },
    });
    const element = compileTemplate(
      '<ul><li ok-for="todo in items"><span>{{todo.label}}</span>'
        + '<button type="button" ok-on.click="remove(todo.id)">Remove</button></li></ul>',
      state,
    );
    return { state, element };
  };

  it('removing every row from the front moves no surviving row', async () => {
    const { state, element } = makeList(50);
    expect(element.querySelectorAll('li')).toHaveLength(50);
    insertBefore.mockClear();
    removeChild.mockClear();

    // Same shape as scripts/benchmark-app.mjs: click the first row's
    // remove button until the list drains.
    let button = element.querySelector('li button') as HTMLButtonElement | null;
    while (button) {
      button.click();
      button = element.querySelector('li button');
    }
    await tick();

    expect(state.items).toHaveLength(0);
    expect(element.querySelectorAll('li')).toHaveLength(0);
    expect(insertBefore).not.toHaveBeenCalled();
    expect(removeChild).toHaveBeenCalledTimes(50);
  });

  it('rotating a list moves only the rotated row', async () => {
    const { state, element } = makeList(50);
    const before = Array.from(element.querySelectorAll('li'));
    insertBefore.mockClear();

    state.items = [...state.items.slice(1), state.items[0]];
    await tick();

    const after = Array.from(element.querySelectorAll('li'));
    expect(after.map((li) => li.textContent)).toEqual(
      before.slice(1).concat(before[0]).map((li) => li.textContent),
    );
    after.forEach((li, i) => expect(li).toBe(before[(i + 1) % before.length]));
    expect(insertBefore.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('reversing and shuffling keep node identity and order with bounded moves', async () => {
    const { state, element } = makeList(30);
    const byLabel = new Map(
      Array.from(element.querySelectorAll('li')).map((li) => [li.querySelector('span')!.textContent, li]),
    );
    insertBefore.mockClear();

    state.items = [...state.items].reverse();
    await tick();
    let labels = Array.from(element.querySelectorAll('li span')).map((s) => s.textContent);
    expect(labels).toEqual(Array.from({ length: 30 }, (_, i) => `Task ${30 - i}`));
    expect(insertBefore.mock.calls.length).toBeLessThanOrEqual(29);

    // Deterministic shuffle: every third item, then the rest.
    const shuffled = [
      ...state.items.filter((_, i) => i % 3 === 0),
      ...state.items.filter((_, i) => i % 3 !== 0),
    ];
    insertBefore.mockClear();
    state.items = shuffled;
    await tick();
    labels = Array.from(element.querySelectorAll('li span')).map((s) => s.textContent);
    expect(labels).toEqual(shuffled.map((item) => item.label));
    Array.from(element.querySelectorAll('li')).forEach((li) => {
      expect(li).toBe(byLabel.get(li.querySelector('span')!.textContent));
    });
    expect(insertBefore.mock.calls.length).toBeLessThan(30);
  });

  it('prepend, append, and middle insert each insert only the new row', async () => {
    const { state, element } = makeList(20);
    const before = Array.from(element.querySelectorAll('li'));

    insertBefore.mockClear();
    state.items = [{ id: 0, label: 'Task 0' }, ...state.items];
    await tick();
    expect(insertBefore).toHaveBeenCalledTimes(1);
    expect(element.querySelector('li span')!.textContent).toBe('Task 0');

    insertBefore.mockClear();
    state.items = [...state.items, { id: 21, label: 'Task 21' }];
    await tick();
    expect(insertBefore).toHaveBeenCalledTimes(1);

    insertBefore.mockClear();
    state.items = [
      ...state.items.slice(0, 10),
      { id: 100, label: 'Task 100' },
      ...state.items.slice(10),
    ];
    await tick();
    expect(insertBefore).toHaveBeenCalledTimes(1);
    expect(element.querySelectorAll('li')).toHaveLength(23);
    // Every original row node survived all three inserts.
    const after = new Set(Array.from(element.querySelectorAll('li')));
    before.forEach((li) => expect(after.has(li)).toBe(true));
  });

  it('updates index and replaced item objects, and disposes removed rows', async () => {
    const state = reactive({
      todos: [
        { id: 1, label: 'Write' },
        { id: 2, label: 'Ship' },
        { id: 3, label: 'Rest' },
      ],
    });
    const element = compileTemplate(
      '<ul><li ok-for="(todo, i) in todos">{{i}}:{{todo.label}}</li></ul>',
      state,
    );
    const texts = () => Array.from(element.querySelectorAll('li')).map((li) => li.textContent);
    expect(texts()).toEqual(['0:Write', '1:Ship', '2:Rest']);
    const removedRow = element.querySelectorAll('li')[0];

    // Same key, new object: the row context must pick up the replacement.
    state.todos = [state.todos[0], { id: 2, label: 'Ship it' }, state.todos[2]];
    await tick();
    expect(texts()).toEqual(['0:Write', '1:Ship it', '2:Rest']);

    // Removing the head shifts indexes of the survivors.
    const removedItem = state.todos[0];
    state.todos = state.todos.slice(1);
    await tick();
    expect(texts()).toEqual(['0:Ship it', '1:Rest']);

    // The removed row's scope is disposed: mutating its item no longer
    // reaches the detached DOM.
    removedItem.label = 'Changed after removal';
    await tick();
    expect(removedRow.textContent).toBe('0:Write');
  });
});
