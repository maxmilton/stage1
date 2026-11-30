// One listener on the document, held by a lease that each root acquires: roots that may nest, or share
// a container.
// oxlint-disable unicorn/prefer-export-from typescript/strict-void-return -- as app code has it
import { lease } from "stage1/src/composables/lease.ts";
import { handleClick, listen, ONCLICK } from "stage1/src/events.ts";
import { noop } from "stage1/src/utils.ts";
import type { Handler } from "../groups.ts";

const clicks = lease(() => listen(document, "click", handleClick));

export const start = noop;
export const attach = (element: Element & { [ONCLICK]?: Handler }, handler: Handler): void => {
  element[ONCLICK] = handler;
};
export const mount = (): (() => void) => clicks();

// ── adapter ──
export { handleClick as dispatch } from "stage1/src/events.ts";
export const meta = { listens: "page", handlers: "each", plain: true, shadow: false } as const;
