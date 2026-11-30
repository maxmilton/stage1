// Direct: listen() on the element, its cleanup the current owner's (an element that goes with its
// component does not need it).
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { listen } from "stage1/src/events.ts";
import { defer, owner } from "stage1/src/signal.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler } from "../groups.ts";

export const start = noop;
export const attach = (element: Element, handler: Handler): void => {
  const off = listen(element, "click", handler);
  if (owner()) defer(off);
};
export const mount = (): (() => void) => noop;

// ── adapter ──
export { noop as dispatch } from "stage1/src/utils.ts";
export const meta = { listens: "element", handlers: "added", plain: false, shadow: true } as const;
