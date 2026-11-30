// `listen` with a walk that goes on past the element listened on, to the top of the tree.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { listen, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

type Target = (Node & { [ONCLICK]?: Handler }) | null;

const handleClick = (event: Event): unknown => {
  let node = event.target as Target;

  while (node) {
    if (node[ONCLICK]) return node[ONCLICK](event);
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
export const meta = { listens: "root", handlers: "each", plain: true, shadow: true } as const;
