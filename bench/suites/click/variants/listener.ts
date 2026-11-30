// Direct: addEventListener on the element. No dispatcher.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { noop } from "stage1/src/utils.ts";
import type { Handler } from "../groups.ts";

export const start = noop;
export const attach = (element: Element, handler: Handler): void => {
  element.addEventListener("click", handler);
};
export const mount = (): (() => void) => noop;

// ── adapter ──
export { noop as dispatch } from "stage1/src/utils.ts";
export const meta = { listens: "element", handlers: "added", plain: false, shadow: true } as const;
