// @ts-nocheck -- plain node script
// Usage: bench-node --expose-gc [V8 flags] node-host.mjs <bundle.mjs> — runs one bundle in V8 (node
// as an engine host only) and prints {"rows": Row[], "load": ms, "self": {nice, policy}, "proc":
// {stat, schedstat, smaps}, "cpus": n} as JSON (bun-host.ts says what they are; cpus is
// os.availableParallelism()); the bundle's error goes to stderr.
// It loads nothing before the bundle (as bun-host.ts): node:v8 alone loaded 25 internal modules
// (streams included), and the lazy `performance` global 11 (perf_hooks). So the bundle's absolute
// path resolves against this file's URL (no node:url), the heap is process.memoryUsage().heapUsed
// (= node:v8's used_heap_size), the load time starts from process.hrtime, and node:fs loads after
// the bundle reports. run.ts starts it in config.ts HOST_ENV and HOST_CWD.
// A plain node script: it waits for the bundle it loads
// oxlint-disable node/no-top-level-await node/no-sync unicorn/prefer-type-error typescript/no-unsafe-assignment typescript/no-confusing-void-expression

const host = globalThis;
const realGc = host.gc;
if (typeof realGc !== "function") throw new Error("run node with --expose-gc");
host.benchEngine = "node";
host.gc = () => realGc();
host.benchHeap = () => process.memoryUsage().heapUsed;
const done = Promise.withResolvers();
host.benchReport = (rows, error) => done.resolve([rows, error]);
const start = process.hrtime.bigint();
// An absolute path (run.ts's bundles: no `%` or `#`) is a URL path relative to this file's URL
await import(process.argv.at(-1));
const [rows, error] = await done.promise;
// `start` on performance.now()'s timeline: both clocks tick together, so their offset now converts it
const startMs = performance.now() - Number(process.hrtime.bigint() - start) / 1e6;
const load = (host.benchLoaded ?? Number.NaN) - startMs;
const { existsSync, readFileSync } = await import("node:fs");
const stat = readFileSync("/proc/self/stat", "utf8");
const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
const self = { nice: Number(fields[16]), policy: Number(fields[38]) };
// A kernel without schedstats or smaps_rollup: those covariates are left out, the rows stay
const SCHEDSTAT = "/proc/self/schedstat";
const SMAPS = "/proc/self/smaps_rollup";
const proc = {
  stat,
  schedstat: existsSync(SCHEDSTAT) ? readFileSync(SCHEDSTAT, "utf8") : undefined,
  smaps: existsSync(SMAPS) ? readFileSync(SMAPS, "utf8") : undefined,
};
const os = await import("node:os");
const cpus = os.availableParallelism();
if (error) process.stderr.write(`${error}\n`);
process.stdout.write(JSON.stringify({ rows, load, self, proc, cpus }));

// A module by its .mjs name already; this marks it for linters without importing anything
// oxlint-disable-next-line unicorn/require-module-specifiers
export {};
