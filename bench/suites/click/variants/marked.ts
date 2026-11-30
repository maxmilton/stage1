// `listen` with a dispatcher that handles an event once: it marks the event, so a second listener on
// its way up does nothing. An event handled once cannot be dispatched again, so the walk group, which
// reuses its events, is n/a.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { listen, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

type Target = (Node & { [ONCLICK]?: Handler }) | null;

const handleClick = (event: Event & { [ONCLICK]?: true }): unknown => {
  if (event[ONCLICK]) return undefined;
  let node = event.target as Target;

  while (node) {
    if (node[ONCLICK]) {
      event[ONCLICK] = true;
      return node[ONCLICK](event);
    }
    node = node.parentNode;
  }
  return undefined;
};

export const start = noop;
export const attach = (element: Element & { [ONCLICK]?: Handler }, handler: Handler): void => {
  element[ONCLICK] = handler;
};
export const mount = (root: Root): (() => void) => listen(root, "click", handleClick);

// ── adapter ──
export { handleClick as dispatch };
export const meta = { listens: "root", handlers: "each", plain: false, shadow: true } as const;
