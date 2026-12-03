// A list loaded with `task` (src/composables/task.ts), with optimistic adds: add()
// shows the todo at once and saves it; if the save fails only that todo goes. reload() loads the
// list again. The list is empty (the task's fallback) until the first load lands. Errors are not
// shown here (examples/profile.ts shows them).
//
// What was added is an overlay over the loaded list, not written into it (a write there and a load
// in flight cannot both stay): a load that lands meanwhile takes nothing away, and a failed save
// has nothing to put back. A saved todo leaves the overlay for the list when the next load begins
// (one in flight may have begun before the save): what that load lands says if it is still there.
//
//   const todos = Todos(
//     panel,
//     () => fetch("/api/todos").then((r) => r.json()),
//     (todo) =>
//       fetch("/api/todos", { method: "POST", body: JSON.stringify(todo) }).then((r) => {
//         if (!r.ok) throw new Error(r.statusText);
//       }),
//   );
//   todos.add("milk");
//   todos.reload();
//   dispose(todos.scope);

import {
  computed,
  get,
  list,
  reloadable,
  type Scope,
  scope,
  set,
  signal,
  sub,
  type Task,
  task,
  untracked,
} from "stage1";

export interface Todo {
  /** Made on the client, so the saved todo keeps its row. */
  readonly id: string;
  readonly title: string;
}

const NONE: readonly Todo[] = [];

/** The `todos` that are not among `others`. */
const without = (todos: readonly Todo[], others: readonly Todo[]): readonly Todo[] =>
  todos.filter(({ id }) => others.every((other) => other.id !== id));

export const Todos = (
  parent: Element,
  load: () => Promise<readonly Todo[]>,
  save: (todo: Todo) => Promise<unknown>,
): { scope: Scope; add: (title: string) => void; reload: () => void } => {
  const fetchTodos = reloadable(() => untracked(load));
  // Made in the scope (its owner), used by add and reload
  let todos!: Task<readonly Todo[], readonly Todo[]>;
  const added = signal(NONE);
  // Those of added that are saved
  let stored = NONE;
  return {
    scope: scope(() => {
      const ul = parent.appendChild(document.createElement("ul"));
      todos = task(fetchTodos, NONE);
      // Skips the landings that keep the array (pending, error)
      const loaded = computed(() => get(todos).value);
      sub(
        // A load may list what was added, whether or not its save has settled
        computed(() => [...get(loaded), ...without(get(added), get(loaded))]),
        list(
          ul,
          "id",
          (item: Todo) => {
            const li = document.createElement("li");
            li.textContent = item.title;
            return li;
          },
          // A reload returns new objects with the same ids: their rows are kept
          (li, item) => {
            li.textContent = item.title;
          },
        ),
      );
    }),
    add: (title) => {
      // randomUUID needs a secure context (HTTPS or localhost)
      const todo: Todo = { id: crypto.randomUUID(), title };
      set(added, [...added.v, todo]);
      const failed = (): void => {
        set(added, without(added.v, [todo]));
      };
      try {
        save(todo).then(() => {
          stored = [...stored, todo];
        }, failed);
      } catch {
        failed();
      }
    },
    reload: () => {
      const { value } = todos.v;
      // The list first: a todo in neither would lose its row
      set(todos, { ...todos.v, value: [...value, ...without(stored, value)] });
      set(added, without(added.v, stored));
      stored = NONE;
      fetchTodos.reload();
    },
  };
};
