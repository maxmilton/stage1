// TodoMVC on stage1/lite. One signal stores an immutable array of todo records. Subscriptions paint
// keyed rows, update the footer and write changed arrays to localStorage. A second signal holds the
// URL hash, which selects visible rows. Copying only changed records lets `list` reuse each
// unchanged todo's DOM row.

import {
  clone,
  collect,
  dispose,
  h,
  list,
  listen,
  type ReadonlySignal,
  set,
  signal,
  sub,
} from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };

export interface Todo {
  readonly id: string;
  readonly title: string;
  readonly completed: boolean;
}

type Filter = "all" | "active" | "completed";

/** localStorage, read when used: a browser blocking site data throws then. */
type StorageAccess = () => Pick<Storage, "getItem" | "setItem">;

/** The spec's localStorage key, todos-[framework]. */
const KEY = "todos-stage1";

const meta = compile(`
  <section class=todoapp>
    <header class=header>
      <h1>todos</h1>
      <input @newtodo class=new-todo placeholder="What needs to be done?" aria-label="New todo" autofocus>
    </header>
    <section @main class=main>
      <label><input @toggleall class=toggle-all type=checkbox autocomplete=off>Mark all as complete</label>
      <ul @list class=todo-list aria-label=Todos></ul>
    </section>
    <footer @footer class=footer>
      <span class=todo-count><strong>@count</strong>@noun</span>
      <ul class=filters>
        <li><a @all href="#/">All</a></li>
        <li><a @active href="#/active">Active</a></li>
        <li><a @completed href="#/completed">Completed</a></li>
      </ul>
      <button @clear class=clear-completed type=button>Clear completed</button>
    </footer>
  </section>
`);
// autocomplete=off: going Back, a browser refills the controls a script made, with no event. Edit
// does what a double-click on the title does, from the keyboard too
const rowMeta = compile(`
  <li>
    <div class=view>
      <input @toggle class=toggle type=checkbox autocomplete=off>
      <label>@label</label>
      <button @edit class=edit-button type=button>Edit</button>
      <button @destroy class=destroy type=button><svg viewBox="0 0 12 12" aria-hidden=true><path d="M2 2l8 8M10 2l-8 8"/></svg></button>
    </div>
    <input @field class=edit aria-label=Edit autocomplete=off>
  </li>
`);
const rowView = h(rowMeta.html);

type Row = HTMLLIElement & {
  /** The todo it shows. */
  item: Todo;
  toggle: HTMLInputElement;
  label: Text;
  edit: HTMLButtonElement;
  destroy: HTMLButtonElement;
  field: HTMLInputElement;
};

/** The filter a location hash names: #/active, #/completed, else all. */
const filterOf = (hash: string): Filter => {
  if (hash === "#/active") return "active";
  return hash === "#/completed" ? "completed" : "all";
};

/**
 * The todos `storage` keeps that it can read: another tab, an older version, or a hand edit may
 * have stored anything. A todo whose id came before gets one from `newId`.
 */
const load = (storage: StorageAccess, newId: () => string): readonly Todo[] => {
  let stored: unknown;
  try {
    stored = JSON.parse(storage().getItem(KEY) ?? "[]");
  } catch {
    return []; // not JSON, or storage blocked
  }
  if (!Array.isArray(stored)) return [];
  const ids = new Set<string>();
  const items: Todo[] = [];
  for (const entry of stored) {
    const { id, title, completed } = (entry ?? {}) as Partial<Record<keyof Todo, unknown>>;
    if (typeof id === "string" && typeof title === "string" && typeof completed === "boolean") {
      items.push({ id: ids.has(id) ? newId() : id, title, completed });
      ids.add(id);
    }
  }
  return items;
};

const paint = (row: Row, item: Todo): void => {
  const { title, completed } = item;
  row.item = item;
  row.label.nodeValue = title;
  row.toggle.setAttribute("aria-label", title);
  row.edit.setAttribute("aria-label", `Edit ${title}`);
  row.destroy.setAttribute("aria-label", `Delete ${title}`);
  row.toggle.checked = completed;
  row.classList.toggle("completed", completed);
};

/**
 * Mounts TodoMVC in `parent`: the todos `storage` keeps, filtered by the route `hash` names, each
 * new one given an id by `newId`. Returns its unmount.
 */
export const TodoMVC = (
  parent: Element,
  hash: ReadonlySignal<string>,
  newId: () => string,
  storage: StorageAccess,
): (() => void) => {
  const root = parent.appendChild(h(meta.html));
  // Markers such as `@newtodo` name nodes in the template. `collect` resolves them once at mount.
  const refs = collect(root, meta.p);
  const newTodo = refs[meta.ref.newtodo];
  const main = refs[meta.ref.main];
  const toggleAll = refs[meta.ref.toggleall];
  const todoList = refs[meta.ref.list];
  const footer = refs[meta.ref.footer];
  const count = refs[meta.ref.count];
  const noun = refs[meta.ref.noun];
  const clear = refs[meta.ref.clear];
  const links: Record<Filter, HTMLAnchorElement> = {
    all: refs[meta.ref.all],
    active: refs[meta.ref.active],
    completed: refs[meta.ref.completed],
  };

  // Keep todos as one immutable value. Rows, the footer and storage then observe the same update.
  const todos = signal(load(storage, newId));
  let editing: Row | undefined;

  const edit = (row: Row): void => {
    row.field.value = row.item.title;
    row.classList.add("editing");
    row.field.focus();
    editing = row; // after the focus moved: Edit's focusout must not end this edit
  };
  /** Ends the edit in `row`, if it is being edited: saves it, trimmed, unless `discard`. */
  const endEdit = (row: Row, discard?: boolean): void => {
    if (row !== editing) return;
    editing = undefined;
    row.classList.remove("editing");
    if (discard) return;
    const title = row.field.value.trim();
    // By id: the row may be going because another tab changed or deleted its todo
    const { id } = row.item;
    const index = todos.v.findIndex((item) => item.id === id);
    if (index === -1 || todos.v[index].title === title) return;
    set(
      todos,
      title === ""
        ? todos.v.toSpliced(index, 1)
        : todos.v.with(index, { ...todos.v[index], title }),
    );
  };

  // `id` is each row's stable key. Replacing a todo with the same id updates its existing row.
  const reconcile = list(
    todoList,
    "id",
    (item: Todo): Row => {
      const li = clone(rowView) as Row;
      const cells = collect(li, rowMeta.p);
      li.toggle = cells[rowMeta.ref.toggle];
      li.label = cells[rowMeta.ref.label];
      li.edit = cells[rowMeta.ref.edit];
      li.destroy = cells[rowMeta.ref.destroy];
      li.field = cells[rowMeta.ref.field];
      paint(li, item);
      return li;
    },
    paint,
    // A row that goes while edited saves its edit: removing the field blurs it in Chromium only
    endEdit,
  );
  const paintRows = (): void => {
    const filter = filterOf(hash.v);
    // The focus in a row that goes moves to the same control in the row then in its place, else in
    // the last row (from an edit field, to the toggle), else to the new todo's field
    const focused = document.activeElement;
    const holder = focused && todoList.contains(focused) ? focused.closest("li") : null;
    const at = holder ? Array.prototype.indexOf.call(todoList.children, holder) : -1;
    reconcile(
      filter === "all"
        ? todos.v
        : todos.v.filter((item) => item.completed === (filter === "completed")),
    );
    if (holder && !holder.isConnected) {
      const near = (todoList.children[at] ?? todoList.lastElementChild) as Row | null;
      const same = near?.querySelector<HTMLElement>(`.view > .${focused!.className}`);
      (same ?? near?.toggle ?? newTodo).focus();
    }
  };
  // One subscriber reconciles rows. The other subscribers below update the summary and storage.
  sub(todos, paintRows);

  let selected: HTMLAnchorElement | undefined;
  const route = sub(hash, (next) => {
    const link = links[filterOf(next)];
    if (link !== selected) {
      if (selected) {
        selected.className = "";
        selected.removeAttribute("aria-current");
      }
      (selected = link).className = "selected";
      link.setAttribute("aria-current", "page");
    }
    paintRows();
  });

  sub(todos, (all) => {
    let left = 0;
    for (const item of all) if (!item.completed) left++;
    main.hidden = all.length === 0;
    footer.hidden = all.length === 0;
    toggleAll.checked = all.length > 0 && left === 0;
    count.nodeValue = String(left);
    noun.nodeValue = left === 1 ? " item left" : " items left";
    clear.hidden = left === all.length;
    // The focus in what this hid (Clear completed, or the footer another tab emptied the list
    // under) moves to the new todo's field
    if (document.activeElement?.closest("[hidden]")) newTodo.focus();
  });

  // What storage holds, as last read or written: never written back, so nothing is written before
  // the first change (data it could not read stays until then)
  let stored = todos.v;
  sub(todos, (all) => {
    if (all === stored) return;
    stored = all;
    try {
      storage().setItem(KEY, JSON.stringify(all));
    } catch {
      // Full, or blocked: the todos still work until the page is left
    }
  });
  const reload = (): void => {
    set(todos, (stored = load(storage, newId)));
  };
  const stopStorage = listen(window, "storage", (event) => {
    // Another tab changed the todos, or cleared the storage
    if (event.key === KEY || event.key === null) reload();
  });
  const stopShow = listen(window, "pageshow", (event) => {
    // A frozen page can miss storage events from other tabs.
    if (event.persisted) reload();
  });

  newTodo.onkeydown = (event) => {
    // An IME uses Enter while it composes
    if (event.key !== "Enter" || event.isComposing) return;
    const title = newTodo.value.trim();
    if (title === "") return;
    set(todos, [...todos.v, { id: newId(), title, completed: false }]);
    newTodo.value = "";
  };
  toggleAll.onchange = () => {
    const completed = toggleAll.checked;
    set(
      todos,
      todos.v.map((item) => (item.completed === completed ? item : { ...item, completed })),
    );
  };
  clear.onclick = () => {
    set(
      todos,
      todos.v.filter((item) => !item.completed),
    );
  };

  // One handler for a row's three controls. At rest, a row's item is in todos.v
  todoList.onclick = (event) => {
    const control = (event.target as Element).closest("button, input");
    if (!control) return;
    const { className } = control;
    if (className === "edit-button") {
      edit(control.closest("li") as Row);
      return;
    }
    if (className !== "toggle" && className !== "destroy") return;
    const { item } = control.closest("li") as Row;
    const index = todos.v.indexOf(item);
    set(
      todos,
      className === "toggle"
        ? todos.v.with(index, { ...item, completed: !item.completed })
        : todos.v.toSpliced(index, 1),
    );
  };
  todoList.ondblclick = (event) => {
    const label = event.target as Element;
    if (label.localName === "label") edit(label.closest("li") as Row);
  };
  todoList.onkeydown = (event) => {
    const { key } = event;
    // An IME uses Enter and Escape while it composes
    if ((key !== "Enter" && key !== "Escape") || event.isComposing) return;
    const field = event.target as Element;
    const row = field.closest("li") as Row;
    if (field !== row.field) return;
    // Uncancelled, the Enter would go on to press Edit, which has the focus by then
    event.preventDefault();
    endEdit(row, key === "Escape");
    // Its field hides: the focus goes to its Edit, shown again first, or on, if its row went
    if (row.isConnected) row.edit.focus();
  };
  // focusout bubbles, blur does not. While a row is edited, only its field can lose the focus: the
  // rest of the row is hidden
  todoList.addEventListener("focusout", (event) => {
    endEdit((event.target as Element).closest("li") as Row);
  });

  return () => {
    dispose(route);
    stopStorage();
    stopShow();
    root.remove();
  };
};
