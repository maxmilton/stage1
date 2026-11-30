// Direct: the element's own onclick property. No dispatcher.
// oxlint-disable unicorn/prefer-export-from -- as app code has it
import { noop } from "stage1/src/utils.ts";
import type { Handler } from "../groups.ts";

export const start = noop;
export const attach = (element: Element, handler: Handler): void => {
  (element as HTMLElement).onclick = handler;
};
export const mount = (): (() => void) => noop;

// ── adapter ──
export { noop as dispatch } from "stage1/src/utils.ts";
export const meta = { listens: "element", handlers: "each", plain: false, shadow: true } as const;
