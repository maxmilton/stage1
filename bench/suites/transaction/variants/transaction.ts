// The base: stage1's transaction (src/composables/transaction.ts): two parallel arrays per handle,
// published once the callback returns.
export { transaction } from "stage1/src/composables/transaction.ts";

// ── adapter ──
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: true, rollback: true };
