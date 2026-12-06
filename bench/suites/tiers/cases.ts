// The tiers suite's cases: one exported function per group (groups.ts). Each case builds its own
// signals and subscriptions once per case and has its own loop; values written grow across samples,
// so no write is a no-op unless the case says so. Each subscription has its own signal (ultralite
// holds one per signal), except in MULTI_SUB_CASES, n/a on ultralite. Cases with an outcome to get
// wrong (a relay, a batch, a nested write) check it once, untimed, before measuring. View nodes are
// plain objects, so every engine runs every group. Samples run ~2–50 ms: up to ~50 ms on full, at
// least ~2 ms on the fastest tier (bun, chromium; 2026-12-06).

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/number-literal-case no-continue oxclippy/similar-names

import { collect, measure, measureParts, n, random } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { Handle, Source, TierApi } from "./groups.ts";

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};

/** Items per repetition of the life cases. */
const ITEMS = 1000;

const heap = (): number => {
  collect();
  return bench.benchHeap();
};

const holder = <T extends object>(count: number): T[] =>
  Array.from({ length: count }, () => holder as unknown as T);

/** Throws unless the case did what it claims (run once, untimed, before measuring). */
const check = (ok: boolean, what: string): void => {
  if (!ok) throw new Error(`self-check failed: ${what}`);
};

/** A view node, as a subscription writes one. */
interface El {
  textContent: unknown;
  className: string;
}
const el = (): El => ({ textContent: "", className: "" });

export const rwGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, get, set, sub, dispose } = api;
  const rows: Row[] = [];
  if (want("get")) {
    const reps = n(4_000_000);
    const sources = Array.from({ length: 64 }, (_, i) => signal(i));
    const samples = measure(() => {
      let s = 0;
      for (let r = 0; r < reps; r++) s = (s + get(sources[r & 63])) & 0xfffff;
      sink = (sink + s) & 0xfffff;
    });
    rows.push(["get", reps, samples]);
  }
  if (want("set_idle")) {
    const reps = n([2_500_000, 1_000_000, 1_000_000]);
    const a = signal(0);
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(a, ++t);
    });
    rows.push(["set_idle", reps, samples]);
  }
  if (want("set_sub")) {
    const reps = n([2_500_000, 1_000_000, 1_000_000]);
    const a = signal(0);
    const h = sub(a, add);
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(a, ++t);
    });
    dispose(h);
    rows.push(["set_sub", reps, samples]);
  }
  if (want("set_many64")) {
    const reps = n([1_500_000, 1_000_000, 1_000_000]);
    const sources = Array.from({ length: 64 }, (_, i) => signal(i));
    const all = sources.map((s) => sub(s, add));
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(sources[r & 63], ++t);
    });
    for (const h of all) dispose(h);
    rows.push(["set_many64", reps, samples]);
  }
  if (want("set_equal")) {
    const reps = n([5_000_000, 2_000_000, 2_000_000]);
    let calls = 0;
    const a = signal(7);
    const h = sub(a, () => {
      calls++;
    });
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(a, 7);
    });
    check(calls === 1, "set_equal delivered an equal write");
    dispose(h);
    rows.push(["set_equal", reps, samples]);
  }
  if (want("set_sub_fresh")) {
    const reps = n(500_000);
    const a = signal([0]);
    const h = sub(a, (value) => {
      add(value[0]);
    });
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(a, [++t]);
    });
    dispose(h);
    rows.push(["set_sub_fresh", reps, samples]);
  }
  // Last: n/a on ultralite, so the cases before it ran the same on every tier
  if (want("set_fan16")) {
    const reps = n(100_000);
    const a = signal(0);
    const all = holder<Handle>(16);
    for (let i = 0; i < 16; i++) all[i] = sub(a, add);
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(a, ++t);
    });
    for (const h of all) dispose(h);
    rows.push(["set_fan16", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** Signals in the scale cases: past L2 on full once subscribed (~2.8 MB). */
const SCALE = 16_384;

export const scaleGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, get, set, sub, dispose } = api;
  const rows: Row[] = [];
  // A seeded shuffle: every column visits the signals in the same order, none of it prefetchable
  const order = new Uint16Array(SCALE).map((_, i) => i);
  const draw = random(0x5ca1e);
  for (let i = SCALE - 1; i > 0; i--) {
    const j = draw() % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (want("get_16k")) {
    const reps = n(2_000_000);
    const sources = Array.from({ length: SCALE }, (_, i) => signal(i));
    const samples = measure(() => {
      let s = 0;
      for (let r = 0; r < reps; r++) s = (s + get(sources[order[r & (SCALE - 1)]])) & 0xfffff;
      sink = (sink + s) & 0xfffff;
    });
    rows.push(["get_16k", reps, samples]);
  }
  if (want("set_many_16k")) {
    const reps = n(500_000);
    const sources = Array.from({ length: SCALE }, (_, i) => signal(i));
    const all = sources.map((s) => sub(s, add));
    let t = SCALE;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(sources[order[r & (SCALE - 1)]], ++t);
    });
    for (const h of all) dispose(h);
    rows.push(["set_many_16k", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** Writes made by subscriptions: each tier delivers them differently (README.md). */
export const cascadeGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, get, set, sub, dispose } = api;
  const rows: Row[] = [];
  if (want("chain8")) {
    const reps = n(150_000);
    const chain = Array.from({ length: 9 }, () => signal(0));
    let tail = 0;
    const all = chain.map((s, i) =>
      i < 8
        ? sub(s, (value) => {
            set(chain[i + 1], value);
          })
        : sub(s, (value) => {
            tail = value;
            add(value);
          }),
    );
    let t = 100;
    set(chain[0], ++t);
    check(tail === t, "chain8 tail missed the head write");
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(chain[0], ++t);
    });
    for (const h of all) dispose(h);
    rows.push(["chain8", reps, samples]);
  }
  if (want("self_clamp")) {
    const reps = n([1_000_000, 500_000, 500_000]);
    let calls = 0;
    const a = signal(0);
    const h = sub(a, (value) => {
      calls++;
      if (value & 1) set(a, value + 1);
    });
    let t = 1;
    calls = 0;
    set(a, t);
    check(calls === 2 && get(a) === t + 1, `self_clamp: ${calls} calls, value ${get(a)}`);
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(a, (t += 2));
    });
    dispose(h);
    rows.push(["self_clamp", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** n/a without batch (ultralite). */
export const batchGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, set, sub, dispose, batch } = api;
  if (batch === undefined) throw new Error("batch group on a tier without batch");
  const rows: Row[] = [];
  let calls = 0;
  const counted = (value: number): void => {
    calls++;
    add(value);
  };
  let t = 100;
  if (want("batch_k16")) {
    const reps = n(100_000);
    const a = signal(0);
    const h = sub(a, counted);
    const write16 = (): void => {
      for (let k = 0; k < 16; k++) set(a, ++t);
    };
    calls = 0;
    batch(write16);
    check(calls === 1, `batch_k16: ${calls} deliveries`);
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) batch(write16);
    });
    dispose(h);
    rows.push(["batch_k16", reps, samples]);
  }
  if (want("batch_many16")) {
    const reps = n(50_000);
    const sources = Array.from({ length: 16 }, (_, i) => signal(i));
    const all = sources.map((s) => sub(s, counted));
    const write16 = (): void => {
      for (let k = 0; k < 16; k++) set(sources[k], ++t);
    };
    calls = 0;
    batch(write16);
    check(calls === 16, `batch_many16: ${calls} deliveries`);
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) batch(write16);
    });
    for (const h of all) dispose(h);
    rows.push(["batch_many16", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

export const lifeGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, sub, dispose } = api;
  const rows: Row[] = [];
  if (want("create_signal")) {
    const reps = n(2000);
    const all = holder<Source>(ITEMS);
    const samples = measure(() => {
      for (let p = 0; p < reps; p++) for (let i = 0; i < ITEMS; i++) all[i] = signal(i);
    });
    bench.benchSink = all;
    rows.push(["create_signal", reps * ITEMS, samples]);
  }
  // The sub cases time 1000 items at a time, 1–3 µs on ultralite: chromium's 5 µs timer step only
  // averages out over many intervals, and the warm-up samples must carry its tier-up (at 100 reps,
  // 2–4 of the 7 measured samples ran before TurboFan)
  if (want("create_sub")) {
    const reps = n(1000);
    const sources = Array.from({ length: ITEMS }, (_, i) => signal(i));
    const all = holder<Handle>(ITEMS);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        const start = performance.now();
        for (let i = 0; i < ITEMS; i++) all[i] = sub(sources[i], add);
        ms += performance.now() - start;
        for (let i = 0; i < ITEMS; i++) dispose(all[i]);
      }
      return ms;
    });
    rows.push(["create_sub", reps * ITEMS, samples]);
  }
  if (want("dispose_sub")) {
    // ~0.6 µs per interval on ultralite: enough intervals for 2 ms samples there, which also
    // averages out chromium's 5 µs step
    const reps = n([3500, 3500, 4000]);
    const sources = Array.from({ length: ITEMS }, (_, i) => signal(i));
    const all = holder<Handle>(ITEMS);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        for (let i = 0; i < ITEMS; i++) all[i] = sub(sources[i], add);
        const start = performance.now();
        for (let i = 0; i < ITEMS; i++) dispose(all[i]);
        ms += performance.now() - start;
      }
      return ms;
    });
    rows.push(["dispose_sub", reps * ITEMS, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** Subscriptions on one signal: n/a where a signal holds one (ultralite). */
export const sharedGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, sub, dispose } = api;
  const rows: Row[] = [];
  const a = signal(0);
  const all = holder<Handle>(ITEMS);
  if (want("create_sub_shared")) {
    const reps = n(500);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        const start = performance.now();
        for (let i = 0; i < ITEMS; i++) all[i] = sub(a, add);
        ms += performance.now() - start;
        for (let i = 0; i < ITEMS; i++) dispose(all[i]);
      }
      return ms;
    });
    rows.push(["create_sub_shared", reps * ITEMS, samples]);
  }
  if (want("dispose_sub_shared")) {
    const reps = n([1500, 1000, 1000]);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        for (let i = 0; i < ITEMS; i++) all[i] = sub(a, add);
        const start = performance.now();
        for (let i = 0; i < ITEMS; i++) dispose(all[i]);
        ms += performance.now() - start;
      }
      return ms;
    });
    rows.push(["dispose_sub_shared", reps * ITEMS, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** Common view patterns; one op is one mount (component8) or one user action. */
export const uiGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, get, set, sub, dispose } = api;
  const rows: Row[] = [];
  let t = 100;
  if (want("component8")) {
    const reps = n(50_000);
    const nodes = Array.from({ length: 8 }, el);
    const signals = holder<Source<number>>(8);
    const handles = holder<Handle>(8);
    // Mount: a signal per field, each with a subscription writing its node; two writes; unmount
    const mount = (): void => {
      for (let i = 0; i < 8; i++) {
        const node = nodes[i];
        const s = signal(++t);
        signals[i] = s;
        handles[i] = sub(s, (value) => {
          node.textContent = value;
        });
      }
      set(signals[0], ++t);
      set(signals[1], ++t);
      for (let i = 0; i < 8; i++) dispose(handles[i]);
    };
    mount();
    check(nodes[1].textContent === t, "component8 missed a write");
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) mount();
    });
    rows.push(["component8", reps, samples]);
  }
  if (want("input")) {
    const reps = n([1_000_000, 500_000, 500_000]);
    // Keystrokes: a growing text, then cleared; valid from the 8th character
    const ring = Array.from({ length: 16 }, (_, i) => "the quick brown ".slice(0, i + 1));
    const field = el();
    const text = signal("");
    const valid = signal(false);
    const handles = [
      sub(text, (value) => {
        field.textContent = value;
        set(valid, value.length >= 8);
      }),
      sub(valid, (value) => {
        field.className = value ? "" : "invalid";
      }),
    ];
    set(text, ring[7]);
    const set8 = field.className;
    set(text, ring[0]);
    check(set8 === "" && field.className === "invalid", "input: valid did not flip");
    let k = 1;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(text, ring[k++ & 15]);
    });
    for (const h of handles) dispose(h);
    rows.push(["input", reps, samples]);
  }
  if (want("toggle")) {
    const reps = n([2_500_000, 1_000_000, 1_000_000]);
    const node = el();
    const on = signal(false);
    const h = sub(on, (value) => {
      node.className = value ? "on" : "";
    });
    set(on, !get(on));
    check(node.className === "on", "toggle missed a flip");
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(on, !get(on));
    });
    dispose(h);
    rows.push(["toggle", reps, samples]);
  }
  if (want("counter")) {
    const reps = n([2_500_000, 1_000_000, 1_000_000]);
    const node = el();
    const count = signal(0);
    const h = sub(count, (value) => {
      node.textContent = value;
    });
    set(count, get(count) + 1);
    check(node.textContent === 1, "counter missed an increment");
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) set(count, get(count) + 1);
    });
    dispose(h);
    rows.push(["counter", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** Rows in the rows cases (rows_create10k: 10×). */
const ROWS = 1000;

/** Row-local state, jfb-sized: per row a node and two signals, each with its own subscription. */
export const rowsGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, set, sub, dispose } = api;
  const rows: Row[] = [];
  interface Item {
    node: El;
    label: Source<string>;
    selected: Source<boolean>;
    labelSub: Handle;
    selectedSub: Handle;
  }
  const make = (text: string): Item => {
    const node = el();
    const label = signal(text);
    const selected = signal(false);
    return {
      node,
      label,
      selected,
      labelSub: sub(label, (value) => {
        node.textContent = value;
      }),
      selectedSub: sub(selected, (value) => {
        node.className = value ? "danger" : "";
      }),
    };
  };
  const clear = (item: Item): void => {
    dispose(item.labelSub);
    dispose(item.selectedSub);
  };
  const labels = Array.from({ length: ROWS * 10 }, (_, i) => `row ${i}`);
  const bangs = labels.slice(0, ROWS).map((label) => `${label} !!!`);
  const items = holder<Item>(ROWS * 10);
  /** Rows made, `count` per timed interval, cleared untimed. */
  const creates = (name: string, count: number, reps: number): void => {
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        const start = performance.now();
        for (let i = 0; i < count; i++) items[i] = make(labels[i]);
        ms += performance.now() - start;
        for (let i = 0; i < count; i++) clear(items[i]);
      }
      return ms;
    });
    rows.push([name, reps * count, samples]);
  };
  if (want("rows_create")) creates("rows_create", ROWS, n(200));
  if (want("rows_update10th") || want("rows_select")) {
    for (let i = 0; i < ROWS; i++) items[i] = make(labels[i]);
    if (want("rows_update10th")) {
      const reps = n(10_000);
      // Passes alternate base and " !!!" labels, so every write changes its row
      let pass = 1;
      const update = (): void => {
        const marked = (pass++ & 1) === 1;
        for (let i = 0; i < ROWS; i += 10) set(items[i].label, marked ? bangs[i] : labels[i]);
      };
      update();
      check(items[10].node.textContent === bangs[10], "rows_update10th missed a label");
      const samples = measure(() => {
        for (let r = 0; r < reps; r++) update();
      });
      rows.push(["rows_update10th", reps * (ROWS / 10), samples]);
    }
    if (want("rows_select")) {
      const reps = n(500_000);
      let current = 0;
      set(items[current].selected, true);
      // A stride coprime with ROWS visits every row
      const select = (): void => {
        const next = (current + 389) % ROWS;
        set(items[current].selected, false);
        set(items[next].selected, true);
        current = next;
      };
      select();
      check(
        items[0].node.className === "" && items[current].node.className === "danger",
        "rows_select: wrong class names",
      );
      const samples = measure(() => {
        for (let r = 0; r < reps; r++) select();
      });
      rows.push(["rows_select", reps, samples]);
    }
    for (let i = 0; i < ROWS; i++) clear(items[i]);
  }
  if (want("rows_clear")) {
    // 3–6 µs per interval on ultralite: past chromium's 5 µs step only averaged over many
    const reps = n([1600, 800, 1500]);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        for (let i = 0; i < ROWS; i++) items[i] = make(labels[i]);
        const start = performance.now();
        for (let i = 0; i < ROWS; i++) clear(items[i]);
        ms += performance.now() - start;
      }
      return ms;
    });
    rows.push(["rows_clear", reps * ROWS, samples]);
  }
  if (want("rows_create10k")) creates("rows_create10k", ROWS * 10, n(20));
  bench.benchSink = sink;
  return rows;
};

/** Bytes per item, retained. */
export const memGroup = (api: TierApi, want: CaseFilter): Row[] => {
  const { signal, sub, dispose } = api;
  const count = n(100_000);
  /**
   * Bytes per item since `before`, with `pinned` held by a global: a local dead after its last use
   * (mem_sub's sources) is no GC root in optimized code, and its collection would count.
   */
  const per = (before: number, ...pinned: object[]): number => {
    bench.benchSink = pinned;
    const bytes = (heap() - before) / count;
    bench.benchSink = undefined;
    return bytes;
  };
  const cases: [name: string, run: () => number][] = [
    [
      "mem_signal",
      () => {
        const all = holder<Source>(count);
        const before = heap();
        for (let i = 0; i < count; i++) all[i] = signal(i);
        return per(before, all);
      },
    ],
    [
      "mem_sub",
      () => {
        const sources = Array.from({ length: count }, (_, i) => signal(i));
        const all = holder<Handle>(count);
        const before = heap();
        for (let i = 0; i < count; i++) all[i] = sub(sources[i], add);
        const bytes = per(before, all, sources);
        for (let i = 0; i < count; i++) dispose(all[i]);
        return bytes;
      },
    ],
  ];
  const rows: Row[] = [];
  for (const [name, run] of cases) {
    if (!want(name)) continue;
    run();
    rows.push([name, 1, [run()]]);
  }
  bench.benchSink = sink;
  return rows;
};
