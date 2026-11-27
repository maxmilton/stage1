// Usage: bench-bun bun-host.ts <bundle.mjs> — runs one bundle in JSC (Bun) and prints
// {"rows": Row[], "load": ms, "self": {nice, policy}, "proc": {stat, schedstat, smaps}, "cpus": n}
// as JSON: load = import to the entry's first statement; self = this process's nice and scheduling
// policy at exit (/proc/self/stat fields 19 and 41; 5 = SCHED_IDLE, which run.ts flags); proc = its
// /proc/self stat, schedstat and smaps_rollup texts at exit (machine.ts hostCovariates reads them);
// cpus = the CPU count the engine sees (navigator.hardwareConcurrency). The bundle's error goes to
// stderr.
// It loads nothing before the bundle: a static import of node:fs changed what JSC did with an
// identical bundle (the store suite's fast-model read4_after: 1.5 instead of 7.3 ns/op), so the
// bundle is the first module this host loads. bun:jsc loads at the first benchHeap call (mem cases
// read the heap once before they allocate), node:fs after the bundle reports. run.ts starts it in
// config.ts HOST_ENV and HOST_CWD.

// A script, never imported; it waits for the bundle it loads
// oxlint-disable node/no-top-level-await node/no-sync

import type { heapStats } from "bun:jsc";
import type { BenchGlobals, Row } from "./globals.ts";

const bench = globalThis as unknown as BenchGlobals;
bench.benchEngine = "bun";
bench.gc = (): void => {
  Bun.gc(true);
};
bench.benchHeap = (): number =>
  (import.meta.require("bun:jsc") as { heapStats: typeof heapStats }).heapStats().heapSize;
const done = Promise.withResolvers<[Row[], string | undefined]>();
bench.benchReport = (rows, error): void => {
  done.resolve([rows, error]);
};
const start = performance.now();
await import(Bun.argv[2]);
const [rows, error] = await done.promise;
const load = (bench.benchLoaded ?? Number.NaN) - start;
const { existsSync, readFileSync } = await import("node:fs");
const stat = readFileSync("/proc/self/stat", "utf8");
const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
const self = { nice: Number(fields[16]), policy: Number(fields[38]) };
// A kernel without schedstats or smaps_rollup: those covariates are left out, the rows stay
const text = (path: string): string | undefined =>
  existsSync(path) ? readFileSync(path, "utf8") : undefined;
const proc = {
  stat,
  schedstat: text("/proc/self/schedstat"),
  smaps: text("/proc/self/smaps_rollup"),
};
const cpus = navigator.hardwareConcurrency;
if (error) process.stderr.write(`${error}\n`);
process.stdout.write(JSON.stringify({ rows, load, self, proc, cpus }));
