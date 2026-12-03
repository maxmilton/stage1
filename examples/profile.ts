// A keyed load with `task` (src/composables/task.ts): the profile for `id`, loaded
// again when id changes. While a load is pending the last profile stays, under a "loading" class; a
// failed load shows "error: …". The latest id wins: a superseded load never lands, and one still in
// flight is aborted. refresh() loads the same id again.
//
//   const id = signal(1);
//   const card = Profile(panel, id, (key, abort) =>
//     fetch(`/api/users/${key}`, { signal: abort }).then((r) => r.json()),
//   );
//   set(id, 2);
//   card.refresh();
//   dispose(card.scope); // aborts a load in flight

import {
  abortable,
  effect,
  get,
  type ReadonlySignal,
  reloadable,
  type Scope,
  scope,
  task,
  TaskStatus,
  untracked,
} from "stage1";

export interface User {
  readonly name: string;
}

export const Profile = (
  parent: Element,
  id: ReadonlySignal<number>,
  load: (id: number, abort: AbortSignal) => Promise<User>,
): { scope: Scope; refresh: () => void } => {
  const fetchUser = reloadable(() => {
    const key = get(id);
    // untracked: what load reads must not reload the profile
    return abortable((abort) => untracked(() => load(key, abort)));
  });
  return {
    scope: scope(() => {
      const el = parent.appendChild(document.createElement("p"));
      const user = task(fetchUser);
      // In an effect of its own: one that also made the task would make a new one on every landing
      effect(() => {
        const state = get(user);
        el.classList.toggle("loading", state.status === TaskStatus.Pending);
        el.textContent =
          state.status === TaskStatus.Error
            ? `error: ${String(state.error)}`
            : (state.value?.name ?? "…");
      });
    }),
    refresh: fetchUser.reload,
  };
};
