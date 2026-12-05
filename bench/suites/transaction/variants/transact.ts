// stage1's transact (src/composables/transact.ts): the base's staging with `errdefer`
// compensation in its savepoint and abort paths.
export { transact as transaction } from "stage1/src/composables/transact.ts";

// ── adapter ──
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: true, rollback: true, errdefer: true };
