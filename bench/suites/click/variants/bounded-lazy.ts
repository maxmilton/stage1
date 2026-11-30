// `bounded`, optimised: the target's own handler is tried before the boundary is read (a DOM getter),
// and the root's parent is never read. An event always has a target where a listener runs.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return typescript/no-non-null-assertion -- as app code has it
import { listen, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

type Target = (Node & { [ONCLICK]?: Handler }) | null;

const handleClick = (event: Event): unknown => {
  let node = event.target as Target;
  if (node![ONCLICK]) return node![ONCLICK](event);

  const boundary = event.currentTarget;
  while (node !== boundary && (node = node!.parentNode)) {
    if (node[ONCLICK]) return node[ONCLICK](event);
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
