// The context suite's cases: one exported function per group (groups.ts), run on a column's adapter
// through suite.ts's entry. Method (as the store suite's):
// - Each case builds its own owners and keys, untimed, providing while the tree is built (before
//   the children, as an app would), and providing objects, as apps provide signals and services
//   (replace, rerun and subcall provide the numbers their source holds).
// - A lookup runs in `within(from, …)` of the owner it resolves from, alternating two keys provided
//   alike (a loop-invariant lookup would be hoisted), and is checked once first: a column that
//   finds the wrong value stops with an error.
// - Each case has its own loop code, so no timed call site sees two cases' functions.
// - Sizes aim at ~10 ms per sample on `inject` (the base), per engine `[bun, node, chromium]`; rows
//   carry the ops each sample times.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/consistent-function-scoping no-empty-function
// oxlint-disable unicorn/number-literal-case oxclippy/similar-names prefer-destructuring
// oxlint-disable unicorn/no-useless-undefined -- explicit undefined is a case's value

import {
  computed,
  defer,
  dispose,
  type Effect,
  effect,
  get,
  type Scope,
  scope,
  set,
  signal,
  sub,
  within,
} from "stage1/src/signal.ts";
import { collect, measure, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { ContextApi, Key } from "./groups.ts";

type Owner = Effect | Scope;

let sink = 0;

const noop = (): void => {};

/**
 * Nested scopes, levels 0 (the root) to `depth`: `at(level)` runs first in each level's body (its
 * providers), then the next level is made, then `filler` siblings after it (scopes, computeds and
 * cleanups in turn), so with `filler` > 0 each level is its owner's oldest child. Returns the
 * levels' owners.
 */
const chain = (depth: number, at: (level: number) => void, filler = 0): Owner[] => {
  const out: Owner[] = [];
  const body = (level: number): void => {
    at(level);
    if (level < depth) {
      out[level + 1] = scope(() => {
        body(level + 1);
      });
      for (let f = 0; f < filler; f++) {
        if (f % 3 === 0) scope(noop);
        else if (f % 3 === 1) computed(() => f);
        else defer(noop);
      }
    }
  };
  out[0] = scope(() => {
    body(0);
  });
  return out;
};

/** What apps provide: an object (a signal, a service), read through by the loops. */
interface Value {
  n: number;
}
const ONE: Value = { n: 1 };
const TWO: Value = { n: 2 };

/**
 * Two keys provided (ONE) `up` owners above the deepest of `depth`, and one more key on every
 * owner.
 */
const above = (
  { context, provide }: ContextApi,
  up: number,
  depth: number,
): { keys: Key[]; nodes: Owner[] } => {
  const keys = [context(), context()];
  const other = context();
  const nodes = chain(depth, (level) => {
    if (level === depth - up) for (const key of keys) provide(key, ONE);
    provide(other, TWO);
  });
  return { keys, nodes };
};

/** A providing owner (two keys, ONE) with `width` child scopes, oldest first. */
const wide = (
  { context, provide }: ContextApi,
  width: number,
): { keys: Key[]; kids: Owner[]; root: Owner } => {
  const keys = [context(), context()];
  const kids: Owner[] = [];
  const root = scope(() => {
    for (const key of keys) provide(key, ONE);
    for (let i = 0; i < width; i++) kids.push(scope(noop));
  });
  return { keys, kids, root };
};

/** Throws unless `inject` finds `expected` for every key from `from`. */
const check = (
  { inject }: ContextApi,
  name: string,
  from: Owner,
  keys: readonly Key[],
  expected: unknown,
): void => {
  for (const key of keys) {
    const got = within(from, () => inject(key));
    if (got !== expected) {
      throw new Error(`${name}: inject found ${String(got)}, not ${String(expected)}`);
    }
  }
};

/** Lookups along one chain of owners: ops = injects. */
export const lookupGroup = (api: ContextApi, want: CaseFilter): Row[] => {
  const { context, provide, inject } = api;
  const rows: Row[] = [];
  if (want("self")) {
    const { keys, nodes } = above(api, 0, 4);
    const from = nodes[4];
    check(api, "self", from, keys, ONE);
    const ops = n([4_000_000, 1_000_000, 700_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["self", ops, samples ?? null]);
  }
  if (want("parent")) {
    const { keys, nodes } = above(api, 1, 4);
    const from = nodes[4];
    check(api, "parent", from, keys, ONE);
    const ops = n([800_000, 600_000, 750_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["parent", ops, samples ?? null]);
  }
  if (want("up8")) {
    const { keys, nodes } = above(api, 8, 8);
    const from = nodes[8];
    check(api, "up8", from, keys, ONE);
    const ops = n([200_000, 180_000, 240_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["up8", ops, samples ?? null]);
  }
  if (want("up64")) {
    const { keys, nodes } = above(api, 64, 64);
    const from = nodes[64];
    check(api, "up64", from, keys, ONE);
    const ops = n([28_000, 26_000, 40_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["up64", ops, samples ?? null]);
  }
  // Provided, but in another root: nothing on the way
  if (want("miss8")) {
    const keys = [context(), context()];
    const elsewhere = scope(() => {
      for (const key of keys) provide(key, ONE);
    });
    const other = context();
    const nodes = chain(8, () => {
      provide(other, TWO);
    });
    const from = nodes[8];
    check(api, "miss8", from, keys, undefined);
    const ops = n([200_000, 230_000, 250_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) {
          if (inject(keys[i & 1]) === undefined) sink = (sink + 1) & 0xfffff;
        }
      }),
    );
    dispose(nodes[0]);
    dispose(elsewhere);
    bench.benchSink = sink;
    rows.push(["miss8", ops, samples ?? null]);
  }
  // Provided nowhere
  if (want("empty8")) {
    const keys = [context(), context()];
    const other = context();
    const nodes = chain(8, () => {
      provide(other, TWO);
    });
    const from = nodes[8];
    check(api, "empty8", from, keys, undefined);
    const ops = n([200_000, 230_000, 250_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) {
          if (inject(keys[i & 1]) === undefined) sink = (sink + 1) & 0xfffff;
        }
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["empty8", ops, samples ?? null]);
  }
  // An explicit undefined on the parent shadows the root's value
  if (want("undef")) {
    const keys = [context(), context()];
    const nodes = chain(4, (level) => {
      if (level === 0) for (const key of keys) provide(key, ONE);
      if (level === 3) for (const key of keys) provide(key, undefined);
    });
    const from = nodes[4];
    check(api, "undef", from, keys, undefined);
    const ops = n([780_000, 680_000, 1_000_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) {
          if (inject(keys[i & 1]) === undefined) sink = (sink + 1) & 0xfffff;
        }
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["undef", ops, samples ?? null]);
  }
  // Providers at the root and 2 owners up: the nearer one
  if (want("shadow")) {
    const keys = [context(), context()];
    const nodes = chain(8, (level) => {
      if (level === 0) for (const key of keys) provide(key, ONE);
      if (level === 6) for (const key of keys) provide(key, TWO);
    });
    const from = nodes[8];
    check(api, "shadow", from, keys, TWO);
    const ops = n([460_000, 530_000, 650_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["shadow", ops, samples ?? null]);
  }
  // 99 other keys on every owner, the two at the root
  if (want("keys100")) {
    const keys = [context(), context()];
    const others = Array.from({ length: 99 }, () => context());
    const nodes = chain(8, (level) => {
      for (const key of others) provide(key, TWO);
      if (level === 0) for (const key of keys) provide(key, ONE);
    });
    const from = nodes[8];
    check(api, "keys100", from, keys, ONE);
    const ops = n([190_000, 220_000, 240_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["keys100", ops, samples ?? null]);
  }
  return rows;
};

/** Lookups from older children: each newer sibling is a step of the owner walk. ops = injects. */
export const widthGroup = (api: ContextApi, want: CaseFilter): Row[] => {
  const { inject } = api;
  const rows: Row[] = [];
  if (want("w10_oldest")) {
    const { keys, kids, root } = wide(api, 10);
    const from = kids[0];
    check(api, "w10_oldest", from, keys, ONE);
    const ops = n([380_000, 380_000, 370_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(root);
    bench.benchSink = sink;
    rows.push(["w10_oldest", ops, samples ?? null]);
  }
  if (want("w100_oldest")) {
    const { keys, kids, root } = wide(api, 100);
    const from = kids[0];
    check(api, "w100_oldest", from, keys, ONE);
    const ops = n([55_000, 58_000, 47_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(root);
    bench.benchSink = sink;
    rows.push(["w100_oldest", ops, samples ?? null]);
  }
  if (want("w1000_middle")) {
    const { keys, kids, root } = wide(api, 1000);
    const from = kids[500];
    check(api, "w1000_middle", from, keys, ONE);
    const ops = n([9000, 9000, 9600]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(root);
    bench.benchSink = sink;
    rows.push(["w1000_middle", ops, samples ?? null]);
  }
  if (want("w1000_oldest")) {
    const { keys, kids, root } = wide(api, 1000);
    const from = kids[0];
    check(api, "w1000_oldest", from, keys, ONE);
    const ops = n([5500, 4400, 4700]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(root);
    bench.benchSink = sink;
    rows.push(["w1000_oldest", ops, samples ?? null]);
  }
  if (want("w10000_oldest")) {
    const { keys, kids, root } = wide(api, 10_000);
    const from = kids[0];
    check(api, "w10000_oldest", from, keys, ONE);
    const ops = n([400, 440, 460]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(root);
    bench.benchSink = sink;
    rows.push(["w10000_oldest", ops, samples ?? null]);
  }
  // 4 owners up, each owner on the way the oldest of 100 children (scopes, computeds, cleanups)
  if (want("oldest100_x4")) {
    const { context, provide } = api;
    const keys = [context(), context()];
    const nodes = chain(
      4,
      (level) => {
        if (level === 0) for (const key of keys) provide(key, ONE);
      },
      99,
    );
    const from = nodes[4];
    check(api, "oldest100_x4", from, keys, ONE);
    const ops = n([10_000, 6400, 10_000]);
    const samples = within(from, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) sink = (sink + (inject(keys[i & 1]) as Value).n) & 0xfffff;
      }),
    );
    dispose(nodes[0]);
    bench.benchSink = sink;
    rows.push(["oldest100_x4", ops, samples ?? null]);
  }
  return rows;
};

/** Throws unless `got` is `expected`, for a column that resolves (meta.lookup). */
const verify = ({ meta }: ContextApi, name: string, got: unknown, expected: unknown): void => {
  if (meta.lookup && got !== expected) {
    throw new Error(`${name}: inject found ${String(got)}, not ${String(expected)}`);
  }
};

/** Provider work: registration, replacement and removal, with what it rides on. */
export const provideGroup = (api: ContextApi, want: CaseFilter): Row[] => {
  const { context, provide, inject } = api;
  const rows: Row[] = [];
  // A scope that provides one key, made and disposed: ops = scopes
  if (want("mount")) {
    const key = context();
    const body = (): void => {
      provide(key, ONE);
    };
    let got: unknown;
    dispose(
      scope(() => {
        body();
        got = inject(key);
      }),
    );
    verify(api, "mount", got, ONE);
    const ops = n([66_000, 83_000, 82_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) dispose(scope(body));
    });
    rows.push(["mount", ops, samples]);
  }
  // The same with 10 keys: ops = scopes
  if (want("mount_10keys")) {
    const keys = Array.from({ length: 10 }, () => context());
    const body = (): void => {
      for (let k = 0; k < 10; k++) provide(keys[k], ONE);
    };
    let got: unknown;
    dispose(
      scope(() => {
        body();
        got = inject(keys[9]);
      }),
    );
    verify(api, "mount_10keys", got, ONE);
    const ops = n([9300, 10_000, 10_600]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) dispose(scope(body));
    });
    rows.push(["mount_10keys", ops, samples]);
  }
  // 1000 rows under one root, each a scope that provides one key, made and disposed: ops = rows
  if (want("rows1000")) {
    const key = context();
    const row = (): void => {
      provide(key, ONE);
    };
    const rowsBody = (): void => {
      for (let j = 0; j < 1000; j++) scope(row);
    };
    let got: unknown;
    dispose(
      scope(() => {
        rowsBody();
        got = within(scope(row), () => inject(key));
      }),
    );
    verify(api, "rows1000", got, ONE);
    const cycles = n([25, 70, 62]);
    const samples = measure(() => {
      for (let i = 0; i < cycles; i++) dispose(scope(rowsBody));
    });
    rows.push(["rows1000", cycles * 1000, samples]);
  }
  // A repeat `provide` on the same owner (a subscription's later call): ops = `provide` calls
  if (want("replace")) {
    const key = context();
    const host = scope(() => {
      provide(key, 0);
    });
    const ops = n([10_000_000, 1_350_000, 1_400_000]);
    const samples = within(host, () =>
      measure(() => {
        for (let i = 0; i < ops; i++) provide(key, i & 0xfffff);
      }),
    );
    verify(
      api,
      "replace",
      within(host, () => inject(key)),
      (ops - 1) & 0xfffff,
    );
    dispose(host);
    rows.push(["replace", ops, samples ?? null]);
  }
  // An effect that provides on every run (its re-run removes, then registers again): ops = writes
  if (want("rerun")) {
    const key = context();
    const source = signal(0);
    let c = 0;
    const handle = effect(() => {
      provide(key, get(source));
    });
    const ops = n([88_000, 75_000, 82_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) set(source, (c = (c + 1) & 0xfffff));
    });
    verify(
      api,
      "rerun",
      within(handle, () => inject(key)),
      c,
    );
    dispose(handle);
    rows.push(["rerun", ops, samples]);
  }
  // A subscription that provides its value on every call (a replace after the first): ops = writes
  if (want("subcall")) {
    const key = context();
    const source = signal(0);
    let c = 0;
    const handle = sub(source, (value) => {
      provide(key, value);
    });
    const ops = n([740_000, 330_000, 370_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) set(source, (c = (c + 1) & 0xfffff));
    });
    verify(
      api,
      "subcall",
      within(handle, () => inject(key)),
      c,
    );
    dispose(handle);
    rows.push(["subcall", ops, samples]);
  }
  return rows;
};

/** Bytes per providing owner: 20 000 scopes, each providing one key, held after a collection. */
export const memGroup = ({ context, provide }: ContextApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (!want("mem_provide")) return rows;
  const heap = (): number => {
    collect();
    return bench.benchHeap();
  };
  const key = context();
  const body = (): void => {
    provide(key, ONE);
  };
  const count = n(20_000);
  const placeholder = scope(noop);
  const run = (): number => {
    const all: Scope[] = Array.from({ length: count }, () => placeholder);
    const before = heap();
    for (let i = 0; i < count; i++) all[i] = scope(body);
    bench.benchSink = all;
    const bytes = (heap() - before) / count;
    bench.benchSink = undefined;
    for (const s of all) dispose(s);
    return bytes;
  };
  run();
  rows.push(["mem_provide", 1, [run()]]);
  dispose(placeholder);
  return rows;
};
