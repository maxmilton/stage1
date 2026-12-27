// Shared status lines, refresh controls and word counts for feed, story and user pages.

import {
  clone,
  collect,
  h,
  type ReadonlyTask,
  type Source,
  sub,
  type TaskState,
  TaskStatus,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };

export const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const statusMeta = compile(`
  <p class=status role=status>@message<button @retry hidden>Retry</button></p>
`);
const statusView = h(statusMeta.html);

/** A load's status line: "Loading…" while it loads, its error and Retry once it fails. */
export const Status = (parent: Element, state: Source<TaskState>, retry: () => void): void => {
  const line = parent.appendChild(clone(statusView));
  const refs = collect(line, statusMeta.p);
  const message = refs[statusMeta.ref.message];
  const button = refs[statusMeta.ref.retry];
  button.onclick = retry;
  // Where the focus goes when Retry, focused, hides: a keyboard user stays at the load
  line.tabIndex = -1;
  sub(state, (load) => {
    const failed = load.status === TaskStatus.Error;
    if (failed) {
      const { error } = load;
      message.nodeValue = error instanceof Error ? error.message : String(error);
    } else {
      message.nodeValue = load.status === TaskStatus.Pending ? "Loading…" : "";
    }
    if (!failed && button === document.activeElement) line.focus();
    button.hidden = !failed;
  });
};

/**
 * Loads again, unless the load is still on its way: a press then joins it (else presses faster
 * than the answer would land nothing).
 */
export const Refresh = (parent: Element, state: ReadonlyTask, reload: () => void): void => {
  const button = parent.appendChild(h<HTMLButtonElement>("<button>Refresh</button>"));
  button.onclick = () => {
    if (state.v.status !== TaskStatus.Pending) reload();
  };
};
