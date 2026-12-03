# The cold suite

A graph of computeds that consumers open (an effect reading every leaf) and close again, under each
lifetime strategy: how leaseScope works as an explicit cold computed (root README "Cold computeds,
explicitly"). Columns are `variants/*.ts` (variants/README.md has the adapter contract):

| variant      | strategy                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------- |
| `lease`      | a `leaseScope` generation: built at the first open, disposed at the last close (the base) |
| `persistent` | built once and kept; consumers only observe it (stage1 computeds never go cold alone)     |

Graphs are N computeds over 4 sources, with cheap Smi getters:

- `layered`: layers of 32, each node reading two of the layer before (diamonds); the leaves are the
  last layer's 32;
- `fanout`: every node reads one source (a write's direct subscribers are N/4); every node a leaf.

## Groups and cases

| group      | case                 | ops (per sample)     | what one op is                                                                      |
| ---------- | -------------------- | -------------------- | ----------------------------------------------------------------------------------- |
| `inactive` | `inactive_layered`   | source writes        | a write while closed (after one open and close), layered N=1000                     |
|            | `inactive_fanout100` | source writes        | the same, fanout N=100                                                              |
|            | `inactive_fanout`    | source writes        | the same, fanout N=1000                                                             |
| `active`   | `active_layered`     | source writes        | a write while a consumer is open, layered N=1000                                    |
|            | `active_fanout`      | source writes        | the same, fanout N=1000                                                             |
|            | `shared_m100`        | source writes        | one expensive computed read by 100 open consumers                                   |
| `churn`    | `churn_layered`      | open + close pairs   | a write while closed, then a consumer opens (reading every leaf) and closes, N=1000 |
|            | `churn_fanout`       | open + close pairs   | the same, fanout N=1000                                                             |
|            | `churn_fanout_quiet` | open + close pairs   | the same with no write while closed                                                 |
| `mem`      | `mem_released`       | bytes per graph node | 20 graphs of 1000 held after one open and close, after a full collection            |

Cases size at ~12 ms per sample on `lease`, except `inactive_fanout`: `persistent` walks N/4
subscribers per write there (100×+ slower), so the base's samples are ~1 ms and the slow column's
stay under ~300 ms. Every bundle first calls `prelude.ts`.

## Running

```sh
T=bench/tool/bench.ts
bun $T run cold --mode=smoke
bun $T plan cold --target=geo:2%
bun $T run cold --mode=confirm --rounds=12        # adds lease~aa itself
```

**Research variants.** Other libraries' cold computeds (Preact Signals') would add a dependency to
bench/, so they run from a directory outside the repo through `BENCH_VARIANTS`, as the store suite's
research variants do. That directory holds every variant the run names (link `lease.ts` and
`persistent.ts` into it) and a `node_modules` with the library; a variant there imports only
`../groups.ts`'s types, which are erased. A Preact variant:

```ts
// preact.ts: a graph built once that goes cold on its own (unsubscribes with its last subscriber)
import { computed as make, effect, signal } from "@preact/signals-core";

export const meta = { strategy: "cold" };
export const source = (value: number): object => signal(value);
export const write = (s: object, value: number): void => {
  (s as { value: number }).value = value;
};
export const read = (source: object): number => (source as { readonly value: number }).value;
export const computed = (fn: () => number): object => make(fn);
export const subsystem = (build: () => readonly object[]) => {
  const leaves = build();
  return { open: (observe: (leaves: readonly object[]) => void) => effect(() => observe(leaves)) };
};
```

```sh
BENCH_VARIANTS=<that dir> bun $T run cold lease persistent preact --mode=confirm --rounds=12
```

## First runs (2026-11-28)

The lease suite's machine and setup (its README). `confirm`, 12 rounds, with `@preact/signals-core`
1.14.5 as the research column; 0 of 144 cells unclean, A/A spread 11–15% on the geomean. Ratios to
`lease`:

| case                                         | bun             | node            | chrome          | chrome-maglev   |
| -------------------------------------------- | --------------- | --------------- | --------------- | --------------- |
| `persistent` inactive_layered                | 13.2*           | 5.30*           | 5.16*           | 6.67*           |
| `persistent` inactive_fanout                 | 476*            | 172*            | 252*            | 202*            |
| `preact` inactive_layered                    | 4.07*           | 1.36*           | 1.26*           | 2.89*           |
| `persistent` active_layered                  | 1.10            | 1.12            | 1.05            | 1.20            |
| `preact` active_layered                      | 1.18            | 2.00*           | 2.16*           | 1.62*           |
| `persistent` churn_layered                   | 0.41*           | 0.39*           | 0.33*           | 0.57*           |
| `preact` churn_layered                       | 0.84            | 2.18*           | 1.63*           | 1.49*           |
| mem_released, B: lease / persistent / preact | 2.9 / 255 / 270 | 1.8 / 299 / 292 | 2.2 / 150 / 145 | 2.0 / 150 / 147 |

A released generation costs one write to a source with no subscribers; keeping the graph costs
little while open (`active`) and rebuilding costs 1.8–3× a re-observe (`churn`): lease pays off when
inactive periods see many writes, or when the alternative keeps effects running.
