// The reading pane loads one selected message in its own scope. Opening another disposes that scope
// and cancels its load, so a late answer cannot fill the new message's pane.
//
//   const pane = Pane(side, server, id, () => dispose(pane));

import {
  abortable,
  clone,
  collect,
  h,
  reloadable,
  type Scope,
  scope,
  sub,
  task,
  type TaskState,
  TaskStatus,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Server } from "./mail.ts";

// The message's fields are element refs, empty until it lands (the style hides an empty subject and
// body): a text ref starts as a space
const meta = compile(`
  <article class=pane>
    <h2 @subject></h2>
    <p class=actions>
      <button @refresh type=button aria-label="Refresh message">Refresh</button>
      <button @close type=button aria-label="Close message">Close</button>
    </p>
    <dl><dt>From</dt><dd @from></dd><dt>To</dt><dd @to></dd></dl>
    <p role=status>@status</p>
    <p @body class=body></p>
  </article>
`);

const view = h(meta.html);

/** What a load of `what` says: that it is on its way, why it failed, or nothing once it landed. */
export const says = (state: TaskState, what: string): string => {
  if (state.status === TaskStatus.Pending) return "Loading…";
  if (state.status !== TaskStatus.Error) return "";
  const { error } = state;
  return `Could not load ${what}: ${error instanceof Error ? error.message : String(error)}`;
};

/**
 * Writes `text` into `field` unless it holds it: a rewrite would drop a selection in it, and a
 * status would say it again.
 */
export const write = (field: Node, text: string): void => {
  if (field.textContent !== text) field.textContent = text;
};

/** The message `id` in a pane of its own, in `parent`; its Close calls `close`. */
export const Pane = (parent: Element, server: Server, id: string, close: () => void): Scope =>
  scope(() => {
    const article = parent.appendChild(clone(view));
    const refs = collect(article, meta.p);
    const load = reloadable(() => abortable((abort) => server.message(id, abort)));
    const message = task(load);
    refs[meta.ref.refresh].onclick = () => {
      // Joins a load on its way: presses faster than the answer would land nothing
      if (message.v.status !== TaskStatus.Pending) load.reload();
    };
    refs[meta.ref.close].onclick = close;
    sub(message, (state) => {
      write(refs[meta.ref.status], says(state, "the message"));
      // A reload's pending and error records keep the last message
      const { value } = state;
      if (value === undefined) return;
      write(refs[meta.ref.subject], value.subject);
      write(refs[meta.ref.from], value.from);
      write(refs[meta.ref.to], value.to);
      write(refs[meta.ref.body], value.body);
    });

    return () => {
      article.remove();
    };
  });
