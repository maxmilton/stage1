// A listener per root through listen(), its cleanup the owner's: for an element the component does not
// make, and for a shadow root.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { handleClick, listen, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

export const start = noop;
export const attach = (element: Element & { [ONCLICK]?: Handler }, handler: Handler): void => {
  element[ONCLICK] = handler;
};
export const mount = (root: Root): (() => void) => listen(root, "click", handleClick);

// ── adapter ──
export { handleClick as dispatch } from "stage1/src/events.ts";
export const meta = { listens: "root", handlers: "each", plain: true, shadow: true } as const;
