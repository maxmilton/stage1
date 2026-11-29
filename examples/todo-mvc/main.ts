import { computed, get, list, set, signal, sub } from "stage1";

interface Todo {
  id: string;
  title: string;
  done: boolean;
}

const storageKey = "stage1/todo-mvc";
function isTodo(value: unknown): value is Todo {
  return (
    typeof value === "object"
    && value !== null
    && "id" in value
    && typeof value.id === "string"
    && "title" in value
    && typeof value.title === "string"
    && "done" in value
    && typeof value.done === "boolean"
  );
}

function load(): Todo[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(data) ? data.filter((item) => isTodo(item)) : [];
  } catch {
    return [];
  }
}

const todos = signal(load());
const filter = signal(window.location.hash);
const visible = computed(() => {
  const items = get(todos);
  switch (get(filter)) {
    case "#active":
      return items.filter((todo) => !todo.done);
    case "#completed":
      return items.filter((todo) => todo.done);
    default:
      return items;
  }
});
const remaining = computed(() => get(todos).filter((todo) => !todo.done).length);
const listNode = document.querySelector<HTMLUListElement>("#todos")!;
const count = document.querySelector<HTMLOutputElement>("#remaining")!;
const clear = document.querySelector<HTMLButtonElement>("#clear")!;
const input = document.querySelector<HTMLInputElement>("#new-todo")!;

function update(id: string, patch: Partial<Todo>): void {
  set(
    todos,
    todos.v.map((todo) => (todo.id === id ? { ...todo, ...patch } : todo)),
  );
}

function paint(row: HTMLLIElement, todo: Todo): void {
  const [check, title] = row.querySelectorAll("input");
  check.checked = todo.done;
  title.value = todo.title;
}

const rows = list(
  listNode,
  "id",
  (todo: Todo) => {
    const row = document.createElement("li");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.setAttribute("aria-label", "Completed");
    const title = document.createElement("input");
    title.setAttribute("aria-label", "Edit todo");
    const remove = document.createElement("button");
    remove.textContent = "Delete";
    row.append(check, title, remove);
    paint(row, todo);
    check.onchange = () => {
      update(todo.id, { done: check.checked });
    };
    title.onchange = () => {
      const next = title.value.trim();
      if (next) update(todo.id, { title: next });
      else title.value = todos.v.find((item) => item.id === todo.id)?.title ?? "";
    };
    title.onkeydown = (event) => {
      if (event.key === "Enter") title.blur();
    };
    remove.onclick = () => {
      set(
        todos,
        todos.v.filter((item) => item.id !== todo.id),
      );
    };
    return row;
  },
  paint,
);

sub(visible, rows);
sub(remaining, (value) => {
  count.value = `${value} remaining`;
});
sub(todos, (items) => {
  clear.disabled = !items.some((todo) => todo.done);
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch {
    // The in-memory app is still usable when browser storage is unavailable.
  }
});
window.addEventListener("hashchange", () => {
  set(filter, window.location.hash);
});
document.querySelector<HTMLFormElement>("#add")!.onsubmit = (event) => {
  event.preventDefault();
  const title = input.value.trim();
  if (!title) return;
  set(todos, [...todos.v, { id: crypto.randomUUID(), title, done: false }]);
  input.value = "";
};
clear.onclick = () => {
  set(
    todos,
    todos.v.filter((todo) => !todo.done),
  );
};
