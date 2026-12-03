// The cold suite's cases: one exported function per group (groups.ts), run on a column's adapter
// through suite.ts's entry. A subsystem is a graph of computeds over 4 sources, read by consumers
// that open it (an effect over every leaf) and close it again. Shapes, N computeds:
// - layered: layers of 32, each node reading two of the layer before (diamonds); the leaves are the
//   last layer's 32;
// - fanout: every node reads one source (a write's direct subscribers are N/4); every node a leaf.
// Getters are cheap Smi arithmetic: what is timed is the engine's own work. Method as the store
// suite's (cases build their own graphs, loops per case, values grow across samples). Sizes aim at
// ~12 ms per sample on `lease` (the base), per engine `[bun, node, chromium]`, except where a column
// runs 100×+ slower (inactive_fanout: `persistent` walks N/4 subscribers per write), whose base
// samples are shorter so the slow column's stay under ~300 ms.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/consistent-function-scoping
// oxlint-disable unicorn/number-literal-case oxclippy/similar-names

import { collect, measure, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { ColdApi, Observe, Source, Subsystem } from "./groups.ts";

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};

const SOURCES = 4;
const WIDTH = 32;

/** Cheap mixing that stays a small integer: values keep changing, rarely repeat. */
const mix = (a: number, b: number): number => (a + b + 1) % 65_521;

/** A deliberately expensive pure function of one value (256 adds). */
const expensive = (value: number): number => {
  let total = 0;
  for (let j = 0; j < 256; j++) total = (total + ((value + j) & 7)) & 0xfffff;
  return total;
};

/** The builder of a `shape` graph of `count` computeds over `sources` (run in the subsystem). */
const graph =
  (api: ColdApi, shape: "layered" | "fanout", sources: readonly Source[], count: number) =>
  (): Source[] => {
    const { computed, read } = api;
    if (shape === "fanout") {
      return Array.from({ length: count }, (_, i) => {
        const s = sources[i % SOURCES];
        return computed(() => (read(s) * 2 + i) & 0xfffff);
      });
    }
    let layer: Source[] = [];
    for (let i = 0; i < WIDTH; i++) {
      const a = sources[i % SOURCES];
      const b = sources[(i + 1) % SOURCES];
      layer.push(computed(() => mix(read(a), read(b))));
    }
    for (let made = WIDTH; made < count;) {
      const prev = layer;
      layer = [];
      for (let i = 0; i < WIDTH && made < count; i++, made++) {
        const a = prev[i % prev.length];
        const b = prev[(i + 1) % prev.length];
        layer.push(computed(() => mix(read(a), read(b))));
      }
    }
    return layer;
  };

/** An effect body summing every leaf, one per case. */
const observer =
  ({ read }: ColdApi): Observe =>
  (leaves) => {
    let total = 0;
    for (const c of leaves) total = (total + read(c)) & 0xfffff;
    add(total);
  };

interface Fixture {
  sources: Source[];
  system: Subsystem;
  observe: Observe;
}

const fixture = (api: ColdApi, shape: "layered" | "fanout", count: number): Fixture => {
  const sources = Array.from({ length: SOURCES }, () => api.source(1));
  return {
    sources,
    system: api.subsystem(graph(api, shape, sources, count)),
    observe: observer(api),
  };
};

/** Writes while no consumer is open (after one has opened and closed it): ops = writes. */
export const inactiveGroup = (api: ColdApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  const { write } = api;
  const inactive = (name: string, shape: "layered" | "fanout", count: number, size: number) => {
    if (!want(name)) return;
    const { sources, system, observe } = fixture(api, shape, count);
    system.open(observe)();
    const ops = n(size);
    let value = 1;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) write(sources[i & 3], ++value & 0xfffff);
    });
    bench.benchSink = sink;
    rows.push([name, ops, samples]);
  };
  inactive("inactive_layered", "layered", 1000, 2_000_000);
  inactive("inactive_fanout100", "fanout", 100, 2_000_000);
  inactive("inactive_fanout", "fanout", 1000, 200_000);
  return rows;
};

/** Writes while consumers are open (the active steady state): ops = writes. */
export const activeGroup = (api: ColdApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  const { write } = api;
  const active = (
    name: string,
    shape: "layered" | "fanout",
    count: number,
    size: readonly [number, number, number],
  ) => {
    if (!want(name)) return;
    const { sources, system, observe } = fixture(api, shape, count);
    const close = system.open(observe);
    const ops = n(size);
    let value = 1;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) write(sources[i & 3], ++value & 0xfffff);
    });
    close();
    bench.benchSink = sink;
    rows.push([name, ops, samples]);
  };
  active("active_layered", "layered", 1000, [300, 300, 250]);
  active("active_fanout", "fanout", 1000, [900, 900, 600]);
  // One expensive computed, read by 100 open consumers
  if (want("shared_m100")) {
    const source = api.source(1);
    const system = api.subsystem(() => [api.computed(() => expensive(api.read(source)))]);
    const observe = observer(api);
    const closes = Array.from({ length: 100 }, () => system.open(observe));
    const ops = n([11_000, 9000, 9000]);
    let value = 1;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) write(source, ++value & 0xfffff);
    });
    for (const close of closes) close();
    bench.benchSink = sink;
    rows.push(["shared_m100", ops, samples]);
  }
  return rows;
};

/**
 * Churn: per op, a write while closed (none in the _quiet case), then a consumer opens the graph
 * (reading every leaf) and closes it: ops = open + close pairs.
 */
export const churnGroup = (api: ColdApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  const { write } = api;
  const churn = (
    name: string,
    shape: "layered" | "fanout",
    writes: boolean,
    size: readonly [number, number, number],
  ) => {
    if (!want(name)) return;
    const { sources, system, observe } = fixture(api, shape, 1000);
    system.open(observe)();
    const ops = n(size);
    let value = 1;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        if (writes) write(sources[i & 3], ++value & 0xfffff);
        system.open(observe)();
      }
    });
    bench.benchSink = sink;
    rows.push([name, ops, samples]);
  };
  churn("churn_layered", "layered", true, [90, 150, 120]);
  churn("churn_fanout", "fanout", true, [100, 80, 70]);
  churn("churn_fanout_quiet", "fanout", false, [100, 80, 70]);
  return rows;
};

/** Bytes per graph node still held after a consumer opened and closed it (layered, N=1000). */
export const memGroup = (api: ColdApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (!want("mem_released")) return rows;
  const heap = (): number => {
    collect();
    return bench.benchHeap();
  };
  const graphs = n(20);
  const run = (): number => {
    const held: Subsystem[] = [];
    const before = heap();
    for (let g = 0; g < graphs; g++) {
      const { system, observe } = fixture(api, "layered", 1000);
      system.open(observe)();
      held.push(system);
    }
    bench.benchSink = held;
    const bytes = (heap() - before) / (graphs * 1000);
    bench.benchSink = undefined;
    return bytes;
  };
  run();
  rows.push(["mem_released", 1, [run()]]);
  return rows;
};
