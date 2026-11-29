// The lite base: stage1/lite's transaction (src/lite/composables/transaction.ts), the same handle
// as stage1's, published through lite's `batch` and `set`.
export { transaction } from "stage1/src/lite/composables/transaction.ts";

// ── adapter ──
export { signal, watch } from "./_lite.ts";
export const meta = { tier: "lite", staged: true, rollback: true };
