// The base: stage1's context, provide and inject (src/signal.ts): a WeakMap per key from owner to
// a box `{ v }`, the owner walk (ownerOf's) inlined into inject.
export { context, inject, provide } from "stage1/src/signal.ts";

// ── adapter ──
export const meta = { lookup: true };
