// `listen` with the browser's own path instead of a walk: event.composedPath(), up to the element
// listened on.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { listen, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

type Target = EventTarget & { [ONCLICK]?: Handler };

const handleClick = (event: Event): unknown => {
  for (const node of event.composedPath() as Target[]) {
    if (node[ONCLICK]) return node[ONCLICK](event);
    if (node === event.currentTarget) return undefined;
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
