// One listener on the root and closest(), nothing per element: for elements that share a handler.
// oxlint-disable unicorn/prefer-export-from -- as app code has it
import { noop } from "stage1/src/utils.ts";
import type { Handler, Root } from "../groups.ts";

let shared: Handler = noop;

export const start = noop;
export const attach = (_element: Element, handler: Handler): void => {
  shared = handler;
};
const handle = (event: Event): void => {
  if ((event.target as Element).closest("button")) shared(event);
};
export const mount = (root: Root): (() => void) => {
  (root as HTMLElement).onclick = handle;
  return noop;
};

// ── adapter ──
export { handle as dispatch };
export const meta = { listens: "root", handlers: "one", plain: false, shadow: false } as const;
