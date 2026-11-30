// One listener for the page, its onclick property: what an app writes (the base).
import { handleClick, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler } from "../groups.ts";

export const start = (): void => {
  document.onclick = handleClick;
};
export const attach = (element: Element & { [ONCLICK]?: Handler }, handler: Handler): void => {
  element[ONCLICK] = handler;
};
export const mount = (): (() => void) => noop;

// ── adapter ──
export { handleClick as dispatch } from "stage1/src/events.ts";
export const meta = { listens: "page", handlers: "each", plain: true, shadow: false } as const;
