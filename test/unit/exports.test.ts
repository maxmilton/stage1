import { describe, expect, expectTypeOf, test } from "bun:test";
import { TaskStatus as PublishedTaskStatus } from "stage1";
import type * as publishedIndex from "stage1";
import type * as publishedLegacy from "stage1/legacy";
import type * as publishedLite from "stage1/lite";
import type * as publishedMacro from "stage1/macro";
import type * as publishedSemilite from "stage1/semilite";
import type * as publishedStandalone from "stage1/standalone";
import type * as publishedUltralite from "stage1/ultralite";
import type { Reloadable } from "../../src/composables/reloadable.ts";
import type { Idle, Task, TaskState, TaskStatus } from "../../src/composables/task.ts";
import type { Transactable } from "../../src/composables/transact.ts";
import type { Sync, Transaction } from "../../src/composables/transaction.ts";
import * as indexExports from "../../src/index.ts";
import * as legacyExports from "../../src/legacy/index.ts";
import * as keyedExports from "../../src/legacy/reconcile/keyed.ts";
import * as nonKeyedExports from "../../src/legacy/reconcile/non-keyed.ts";
import * as reuseLiteExports from "../../src/legacy/reconcile/reuse-lite.ts";
import * as reuseNodesExports from "../../src/legacy/reconcile/reuse-nodes.ts";
import type { Transaction as LiteTransaction } from "../../src/lite/composables/transaction.ts";
import * as liteExports from "../../src/lite/index.ts";
import { list as liteList } from "../../src/lite/reconcile.ts";
import type {
  AnySignal as LiteAnySignal,
  Effect as LiteEffect,
  ReadonlySignal as LiteReadonlySignal,
  Scheduler as LiteScheduler,
  Signal as LiteSignal,
} from "../../src/lite/signal.ts";
import * as macroExports from "../../src/macro.ts";
import type { Transaction as SemiliteTransaction } from "../../src/semilite/composables/transaction.ts";
import * as semiliteExports from "../../src/semilite/index.ts";
import type {
  AnySignal as SemiliteAnySignal,
  Computed as SemiliteComputed,
  Effect as SemiliteEffect,
  ReadonlySignal as SemiliteReadonlySignal,
  Scheduler as SemiliteScheduler,
  Signal as SemiliteSignal,
} from "../../src/semilite/signal.ts";
import type {
  AnySignal,
  Computed,
  Context,
  Effect,
  ReadonlySignal,
  Scheduler,
  Scope,
  Signal,
} from "../../src/signal.ts";
import * as standaloneExports from "../../src/standalone/index.ts";
import type { FlatRefs, InferRefs, RefKeys, Refs } from "../../src/types.ts";
import * as ultraliteExports from "../../src/ultralite/index.ts";
import type {
  AnySignal as UltraliteAnySignal,
  Effect as UltraliteEffect,
  ReadonlySignal as UltraliteReadonlySignal,
  Signal as UltraliteSignal,
} from "../../src/ultralite/signal.ts";

describe("index", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<keyof typeof publishedIndex>().toEqualTypeOf<keyof typeof indexExports>();
    // Declared as a plain enum: a const one fails to read under verbatimModuleSyntax (TS2748)
    expectTypeOf(PublishedTaskStatus.Ready).toExtend<number>();
    expectTypeOf<indexExports.Lease>().toEqualTypeOf<() => () => void>();
    expectTypeOf<publishedIndex.Lease>().toEqualTypeOf<indexExports.Lease>();
    expectTypeOf<indexExports.Source<number>>().toEqualTypeOf<
      indexExports.ReadonlySignal<number> | indexExports.Computed<number>
    >();
    expectTypeOf<publishedIndex.Source<number>>().toEqualTypeOf<
      publishedIndex.ReadonlySignal<number> | publishedIndex.Computed<number>
    >();
    expectTypeOf<indexExports.ReadonlyTask>().toEqualTypeOf<
      indexExports.ReadonlySignal<indexExports.TaskState>
    >();
    expectTypeOf<publishedIndex.ReadonlyTask>().toEqualTypeOf<
      publishedIndex.ReadonlySignal<publishedIndex.TaskState>
    >();
    expectTypeOf<indexExports.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<indexExports.InferRefs<Refs>>().toEqualTypeOf<InferRefs<Refs>>();
    expectTypeOf<indexExports.FlatRefs<Refs>>().toEqualTypeOf<FlatRefs<Refs>>();
    expectTypeOf<indexExports.RefKeys<Refs>>().toEqualTypeOf<RefKeys<Refs>>();
    expectTypeOf<indexExports.AnySignal<number>>().toEqualTypeOf<AnySignal<number>>();
    expectTypeOf<indexExports.AnySignal<number, 1>>().toEqualTypeOf<AnySignal<number, 1>>();
    expectTypeOf<indexExports.Signal<number>>().toEqualTypeOf<Signal<number>>();
    expectTypeOf<indexExports.ReadonlySignal<number>>().toEqualTypeOf<ReadonlySignal<number>>();
    expectTypeOf<indexExports.Computed<number>>().toEqualTypeOf<Computed<number>>();
    expectTypeOf<indexExports.Effect>().toEqualTypeOf<Effect>();
    expectTypeOf<indexExports.Scope>().toEqualTypeOf<Scope>();
    expectTypeOf<indexExports.Scheduler>().toEqualTypeOf<Scheduler>();
    expectTypeOf<indexExports.Context<number>>().toEqualTypeOf<Context<number>>();
    expectTypeOf<indexExports.Task<number, string>>().toEqualTypeOf<Task<number, string>>();
    expectTypeOf<indexExports.TaskState<number, string>>().toEqualTypeOf<
      TaskState<number, string>
    >();
    expectTypeOf<indexExports.TaskStatus>().toEqualTypeOf<TaskStatus>();
    expectTypeOf<indexExports.Idle>().toEqualTypeOf<Idle>();
    expectTypeOf<indexExports.Reloadable<number>>().toEqualTypeOf<Reloadable<number>>();
    expectTypeOf<indexExports.Transaction>().toEqualTypeOf<Transaction>();
    expectTypeOf<indexExports.Transactable>().toEqualTypeOf<Transactable>();
    expectTypeOf<indexExports.Sync<number>>().toEqualTypeOf<Sync<number>>();
  });

  const publicExports = [
    ["h", "Function"],
    ["collect", "Function"],
    ["ONCLICK", "Symbol"],
    ["handleClick", "Function"],
    ["listen", "Function"],
    ["list", "Function"],
    ["signal", "Function"],
    ["computed", "Function"],
    ["effect", "Function"],
    ["scope", "Function"],
    ["defer", "Function"],
    ["get", "Function"],
    ["set", "Function"],
    ["dispose", "Function"],
    ["sub", "Function"],
    ["batch", "Function"],
    ["untracked", "Function"],
    ["owner", "Function"],
    ["ownerOf", "Function"],
    ["within", "Function"],
    ["context", "Function"],
    ["provide", "Function"],
    ["inject", "Function"],
    ["trigger", "Function"],
    ["scheduledEffect", "Function"],
    ["scheduledSub", "Function"],
    ["abortable", "Function"],
    ["task", "Function"],
    // A const enum, yet an object at runtime: Bun emits it (and inlines the members code reads)
    ["TaskStatus", "Object"],
    ["IDLE", "Object"],
    ["reloadable", "Function"],
    ["lease", "Function"],
    ["leaseScope", "Function"],
    ["transact", "Function"],
    ["transaction", "Function"],
    ["when", "Function"],
    ["noop", "Function"],
    ["fragment", "Function"],
    ["text", "Function"],
    ["create", "Function"],
    ["clone", "Function"],
    ["append", "Function"],
    ["prepend", "Function"],
    ["insert", "Function"],
    ["replace", "Function"],
    ["$", "Function"],
    ["$$", "Function"],
  ] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(indexExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(indexExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in indexExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(indexExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(indexExports).not.toHaveProperty("default");
  });
});

describe("semilite", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<keyof typeof publishedSemilite>().toEqualTypeOf<keyof typeof semiliteExports>();
    expectTypeOf<semiliteExports.Lease>().toEqualTypeOf<() => () => void>();
    expectTypeOf<publishedSemilite.Lease>().toEqualTypeOf<semiliteExports.Lease>();
    expectTypeOf<semiliteExports.Source<number>>().toEqualTypeOf<
      semiliteExports.ReadonlySignal<number> | semiliteExports.Computed<number>
    >();
    expectTypeOf<publishedSemilite.Source<number>>().toEqualTypeOf<
      publishedSemilite.ReadonlySignal<number> | publishedSemilite.Computed<number>
    >();
    expectTypeOf<semiliteExports.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<semiliteExports.InferRefs<Refs>>().toEqualTypeOf<InferRefs<Refs>>();
    expectTypeOf<semiliteExports.FlatRefs<Refs>>().toEqualTypeOf<FlatRefs<Refs>>();
    expectTypeOf<semiliteExports.RefKeys<Refs>>().toEqualTypeOf<RefKeys<Refs>>();
    expectTypeOf<semiliteExports.AnySignal<number>>().toEqualTypeOf<SemiliteAnySignal<number>>();
    expectTypeOf<semiliteExports.AnySignal<number, 1>>().toEqualTypeOf<
      SemiliteAnySignal<number, 1>
    >();
    expectTypeOf<semiliteExports.Signal<number>>().toEqualTypeOf<SemiliteSignal<number>>();
    expectTypeOf<semiliteExports.ReadonlySignal<number>>().toEqualTypeOf<
      SemiliteReadonlySignal<number>
    >();
    expectTypeOf<semiliteExports.Computed<number>>().toEqualTypeOf<SemiliteComputed<number>>();
    expectTypeOf<semiliteExports.Effect>().toEqualTypeOf<SemiliteEffect>();
    expectTypeOf<semiliteExports.Scheduler>().toEqualTypeOf<SemiliteScheduler>();
    expectTypeOf<semiliteExports.Transaction>().toEqualTypeOf<SemiliteTransaction>();
    expectTypeOf<semiliteExports.Sync<number>>().toEqualTypeOf<Sync<number>>();
  });

  const publicExports = [
    ["h", "Function"],
    ["collect", "Function"],
    ["ONCLICK", "Symbol"],
    ["handleClick", "Function"],
    ["listen", "Function"],
    ["list", "Function"],
    ["signal", "Function"],
    ["computed", "Function"],
    ["get", "Function"],
    ["set", "Function"],
    ["effect", "Function"],
    ["sub", "Function"],
    ["dispose", "Function"],
    ["batch", "Function"],
    ["untracked", "Function"],
    ["trigger", "Function"],
    ["scheduledEffect", "Function"],
    ["scheduledSub", "Function"],
    ["transaction", "Function"],
    ["lease", "Function"],
    ["noop", "Function"],
    ["fragment", "Function"],
    ["text", "Function"],
    ["create", "Function"],
    ["clone", "Function"],
    ["append", "Function"],
    ["prepend", "Function"],
    ["insert", "Function"],
    ["replace", "Function"],
    ["$", "Function"],
    ["$$", "Function"],
  ] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(semiliteExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(semiliteExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in semiliteExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(semiliteExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(semiliteExports).not.toHaveProperty("default");
  });
  test("exports the size-oriented keyed list", () => {
    expect.assertions(1);
    expect(semiliteExports.list).toBe(liteList);
  });
  test("shares lease with stage1 (it needs no signals)", () => {
    expect.assertions(1);
    expect(semiliteExports.lease).toBe(indexExports.lease);
  });
});

describe("lite", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<keyof typeof publishedLite>().toEqualTypeOf<keyof typeof liteExports>();
    expectTypeOf<liteExports.Lease>().toEqualTypeOf<() => () => void>();
    expectTypeOf<publishedLite.Lease>().toEqualTypeOf<liteExports.Lease>();
    expectTypeOf<liteExports.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<liteExports.InferRefs<Refs>>().toEqualTypeOf<InferRefs<Refs>>();
    expectTypeOf<liteExports.FlatRefs<Refs>>().toEqualTypeOf<FlatRefs<Refs>>();
    expectTypeOf<liteExports.RefKeys<Refs>>().toEqualTypeOf<RefKeys<Refs>>();
    expectTypeOf<liteExports.AnySignal<number>>().toEqualTypeOf<LiteAnySignal<number>>();
    expectTypeOf<liteExports.AnySignal<number, 1>>().toEqualTypeOf<LiteAnySignal<number, 1>>();
    expectTypeOf<liteExports.Signal<number>>().toEqualTypeOf<LiteSignal<number>>();
    expectTypeOf<liteExports.ReadonlySignal<number>>().toEqualTypeOf<LiteReadonlySignal<number>>();
    expectTypeOf<liteExports.Effect>().toEqualTypeOf<LiteEffect>();
    expectTypeOf<liteExports.Scheduler>().toEqualTypeOf<LiteScheduler>();
    expectTypeOf<liteExports.Transaction>().toEqualTypeOf<LiteTransaction>();
    expectTypeOf<liteExports.Sync<number>>().toEqualTypeOf<Sync<number>>();
  });

  const publicExports = [
    ["h", "Function"],
    ["collect", "Function"],
    ["ONCLICK", "Symbol"],
    ["handleClick", "Function"],
    ["listen", "Function"],
    ["list", "Function"],
    ["signal", "Function"],
    ["get", "Function"],
    ["set", "Function"],
    ["sub", "Function"],
    ["dispose", "Function"],
    ["batch", "Function"],
    ["trigger", "Function"],
    ["scheduledSub", "Function"],
    ["transaction", "Function"],
    ["lease", "Function"],
    ["noop", "Function"],
    ["fragment", "Function"],
    ["text", "Function"],
    ["create", "Function"],
    ["clone", "Function"],
    ["append", "Function"],
    ["prepend", "Function"],
    ["insert", "Function"],
    ["replace", "Function"],
    ["$", "Function"],
    ["$$", "Function"],
  ] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(liteExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(liteExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in liteExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(liteExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(liteExports).not.toHaveProperty("default");
  });
  test("exports the size-oriented keyed list", () => {
    expect.assertions(1);
    expect(liteExports.list).toBe(liteList);
  });
  test("shares lease with stage1 (it needs no signals)", () => {
    expect.assertions(1);
    expect(liteExports.lease).toBe(indexExports.lease);
  });
});

describe("ultralite", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<keyof typeof publishedUltralite>().toEqualTypeOf<keyof typeof ultraliteExports>();
    expectTypeOf<ultraliteExports.Lease>().toEqualTypeOf<() => () => void>();
    expectTypeOf<publishedUltralite.Lease>().toEqualTypeOf<ultraliteExports.Lease>();
    expectTypeOf<ultraliteExports.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<ultraliteExports.InferRefs<Refs>>().toEqualTypeOf<InferRefs<Refs>>();
    expectTypeOf<ultraliteExports.FlatRefs<Refs>>().toEqualTypeOf<FlatRefs<Refs>>();
    expectTypeOf<ultraliteExports.RefKeys<Refs>>().toEqualTypeOf<RefKeys<Refs>>();
    expectTypeOf<ultraliteExports.AnySignal<number>>().toEqualTypeOf<UltraliteAnySignal<number>>();
    expectTypeOf<ultraliteExports.AnySignal<number, 1>>().toEqualTypeOf<
      UltraliteAnySignal<number, 1>
    >();
    expectTypeOf<ultraliteExports.Signal<number>>().toEqualTypeOf<UltraliteSignal<number>>();
    expectTypeOf<ultraliteExports.ReadonlySignal<number>>().toEqualTypeOf<
      UltraliteReadonlySignal<number>
    >();
    expectTypeOf<ultraliteExports.Effect>().toEqualTypeOf<UltraliteEffect>();
  });

  const publicExports = [
    ["h", "Function"],
    ["collect", "Function"],
    ["ONCLICK", "Symbol"],
    ["handleClick", "Function"],
    ["listen", "Function"],
    ["list", "Function"],
    ["signal", "Function"],
    ["get", "Function"],
    ["set", "Function"],
    ["sub", "Function"],
    ["dispose", "Function"],
    ["lease", "Function"],
    ["noop", "Function"],
    ["fragment", "Function"],
    ["text", "Function"],
    ["create", "Function"],
    ["clone", "Function"],
    ["append", "Function"],
    ["prepend", "Function"],
    ["insert", "Function"],
    ["replace", "Function"],
    ["$", "Function"],
    ["$$", "Function"],
  ] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(ultraliteExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(ultraliteExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in ultraliteExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(ultraliteExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(ultraliteExports).not.toHaveProperty("default");
  });
  test("exports the size-oriented keyed list", () => {
    expect.assertions(1);
    expect(ultraliteExports.list).toBe(liteList);
  });
  test("shares lease with stage1 (it needs no signals)", () => {
    expect.assertions(1);
    expect(ultraliteExports.lease).toBe(indexExports.lease);
  });
});

describe("macro", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<publishedMacro.CompileOptions>().toEqualTypeOf<macroExports.CompileOptions>();
    expectTypeOf<publishedMacro.CompileResult<{ foo: Text }>>().toEqualTypeOf<
      macroExports.CompileResult<{ foo: Text }>
    >();
  });

  const publicExports = [["compile", "Function"]] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(macroExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(macroExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in macroExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(macroExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(macroExports).not.toHaveProperty("default");
  });
});

describe("standalone", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<standaloneExports.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<standaloneExports.InferRefs<Refs>>().toEqualTypeOf<InferRefs<Refs>>();
    expectTypeOf<standaloneExports.FlatRefs<Refs>>().toEqualTypeOf<FlatRefs<Refs>>();
    expectTypeOf<standaloneExports.RefKeys<Refs>>().toEqualTypeOf<RefKeys<Refs>>();
    expectTypeOf<publishedStandalone.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<publishedStandalone.InferRefs<{ foo: Text }>>().toEqualTypeOf<
      InferRefs<{ foo: Text }>
    >();
    expectTypeOf<publishedStandalone.RefKeys<{ foo: Text }>>().toEqualTypeOf<
      RefKeys<{ foo: Text }>
    >();
    expectTypeOf<publishedStandalone.FlatRefs<{ foo: Text }>>().toEqualTypeOf<
      FlatRefs<{ foo: Text }>
    >();
  });

  const publicExports = [
    ["h", "Function"],
    ["html", "Function"],
    ["collect", "Function"],
    ["scan", "Function"],
    ["ONCLICK", "Symbol"],
    ["handleClick", "Function"],
    ["listen", "Function"],
    ["$", "Function"],
    ["$$", "Function"],
    ["create", "Function"],
    ["clone", "Function"],
    ["append", "Function"],
  ] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(standaloneExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(standaloneExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in standaloneExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(standaloneExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(standaloneExports).not.toHaveProperty("default");
  });
});

describe("legacy", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<legacyExports.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<legacyExports.InferRefs<Refs>>().toEqualTypeOf<InferRefs<Refs>>();
    expectTypeOf<legacyExports.FlatRefs<Refs>>().toEqualTypeOf<FlatRefs<Refs>>();
    expectTypeOf<legacyExports.RefKeys<Refs>>().toEqualTypeOf<RefKeys<Refs>>();
    expectTypeOf<publishedLegacy.Refs>().toEqualTypeOf<Refs>();
    expectTypeOf<publishedLegacy.InferRefs<{ foo: Text }>>().toEqualTypeOf<
      InferRefs<{ foo: Text }>
    >();
    expectTypeOf<publishedLegacy.RefKeys<{ foo: Text }>>().toEqualTypeOf<RefKeys<{ foo: Text }>>();
    expectTypeOf<publishedLegacy.FlatRefs<{ foo: Text }>>().toEqualTypeOf<
      FlatRefs<{ foo: Text }>
    >();
  });

  const publicExports = [
    ["h", "Function"],
    ["collect", "Function"],
    ["ONCLICK", "Symbol"],
    ["handleClick", "Function"],
    ["setupSyntheticClick", "Function"],
    ["removeSyntheticClick", "Function"],
    ["noop", "Function"],
    ["fragment", "Function"],
    ["text", "Function"],
    ["create", "Function"],
    ["clone", "Function"],
    ["append", "Function"],
    ["prepend", "Function"],
    ["insert", "Function"],
    ["replace", "Function"],
    ["store", "Function"],
  ] as const;

  test.each(publicExports)('exports public "%s" %s', (name, type) => {
    expect.assertions(2);
    expect(legacyExports).toHaveProperty(name);
    // oxlint-disable-next-line import/namespace
    expect(legacyExports[name]).toHaveObjectType(`[object ${type}]`);
  });

  test("does not export any private internals", () => {
    expect.assertions(publicExports.length + 1);
    const publicExportNames: string[] = publicExports.map(([name, _type]) => name);
    // oxlint-disable-next-line guard-for-in
    for (const name in legacyExports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(legacyExports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(legacyExports).not.toHaveProperty("default");
  });
});

const reconcilers = [
  ["keyed", keyedExports],
  ["non-keyed", nonKeyedExports],
  ["reuse-lite", reuseLiteExports],
  ["reuse-nodes", reuseNodesExports],
] as const;

describe.each(reconcilers)("legacy/reconcile/%s", (_reconciler, exports) => {
  test('exports public "reconcile" Function', () => {
    expect.assertions(2);
    expect(exports).toHaveProperty("reconcile");
    expect(exports.reconcile).toBeInstanceOf(Function);
  });

  test("does not export any private internals", () => {
    expect.assertions(2);
    const publicExportNames = ["reconcile"];
    // oxlint-disable-next-line guard-for-in
    for (const name in exports) {
      expect(publicExportNames).toContain(name);
    }
    expect(publicExportNames).toHaveLength(Object.keys(exports).length);
  });

  test("has no default export", () => {
    expect.assertions(1);
    expect(exports).not.toHaveProperty("default");
  });
});
