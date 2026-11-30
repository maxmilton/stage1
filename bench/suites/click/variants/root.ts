// A listener per root, its onclick property: it goes with the root, so there is nothing to clean up.
// oxlint-disable unicorn/prefer-export-from -- as app code has it
import { handleClick, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

export const start = noop;
export const attach = (element: Element & { [ONCLICK]?: Handler }, handler: Handler): void => {
  element[ONCLICK] = handler;
};
export const mount = (root: Root): (() => void) => {
  (root as HTMLElement).onclick = handleClick;
  return noop;
};

// ── adapter ──
export { handleClick as dispatch } from "stage1/src/events.ts";
// A shadow root has no onclick
export const meta = { listens: "root", handlers: "each", plain: true, shadow: false } as const;
