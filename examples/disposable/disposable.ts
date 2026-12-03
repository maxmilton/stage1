// Disposal with `using` (README "Owners"): run once at startup, before the first `using`. It sets
// `Symbol.dispose` once on the prototype every stage1 node shares, so handles returned by `effect`, `sub`,
// their scheduled variants, `scope` or `computed` are disposable with `using`. No node changes shape (a property
// on each node would slow the core), and nothing runs per node. The augmentation types every
// handle as Disposable in the whole program that includes this file (TypeScript cannot scope it to
// a file): this directory has its own tsconfig.json for that reason. Full tier (`stage1`) only.
//
//   using app = scope(() => { … }); // disposed when the block ends

import { type Computed, dispose, type Effect, type Scope, signal } from "stage1";

declare module "stage1" {
  // oxlint-disable typescript/no-empty-interface typescript/no-empty-object-type
  interface Effect extends Disposable {}
  interface Scope extends Disposable {}
  interface Computed<T> extends Disposable {}
}

Object.defineProperty(Object.getPrototypeOf(signal(0)), Symbol.dispose, {
  value(this: Effect | Scope | Computed<unknown>): void {
    dispose(this);
  },
});
