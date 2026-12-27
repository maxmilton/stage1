// Run this module once before using `using` with full-tier Stage1 handles. It adds `Symbol.dispose`
// to the prototype shared by those handles. The property is defined once, so an individual handle
// needs no extra property. The TypeScript augmentation applies throughout the program that includes
// this module, not only to the file that imports it. This example keeps its own TypeScript program
// for that reason.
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
