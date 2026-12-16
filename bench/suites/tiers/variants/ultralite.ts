// The ultralite tier: no batch, and one subscription per signal (suite.ts makes those cases n/a).
export { dispose, get, set, signal, sub } from "stage1/src/ultralite/signal.ts";
export const batch = undefined;
export const singleSub = true;
export const computed = undefined;
export const effect = undefined;
