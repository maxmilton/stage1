# The context suite

What stage1's `context`, `provide` and `inject` (`src/signal.ts`) cost against the designs weighed
with them, and against no context at all. `inject` finds the nearest owner that provided a key by
walking owners: one WeakMap get per owner climbed, plus one step per newer sibling of each (an owner
reaches its owner through its newer siblings: `ownerOf`, src/signal.ts I3). Columns are
`variants/*.ts` (variants/README.md has the adapter contract). `inlined` differs from `inject` only in
the walk; the other columns that walk owners inline it too, so compare them with `inlined`:

| column     | design                                                                                  |
| ---------- | --------------------------------------------------------------------------------------- |
| `inject`   | stage1's: a WeakMap per key from owner to a box `{ v }`, the walk `ownerOf` (the base)  |
| `inlined`  | the same storage, the walk inlined                                                      |
| `sentinel` | the value itself, an explicit undefined as a private object: a replace is a WeakMap set |
| `unboxed`  | the value itself, undefined told from none by `has()`: two lookups per owner on a miss  |
| `counted`  | a provider count per key: a key provided nowhere returns at once                        |
| `map`      | a strong `Map` per key: an owner never disposed stays reachable                         |
| `indexed`  | one registry for every key: owner → `Map` of key → box, one cleanup per owner           |
| `arrays`   | parallel arrays per key: an `indexOf` per owner climbed, a `splice` per removal         |
| `none`     | no context: the floor of the provide and mem groups (its lookup cases are n/a)          |

## Groups and cases

| group     | case                            | ops (per sample) | what one op is                                                                            |
| --------- | ------------------------------- | ---------------- | ----------------------------------------------------------------------------------------- |
| `lookup`  | `self`, `parent`, `up8`, `up64` | injects          | the provider on the current owner, its owner, 8 or 64 owners up                           |
|           | `miss8`, `empty8`               | injects          | 8 deep, nothing on the way (`miss8`: provided in another root; `empty8`: nowhere)         |
|           | `undef`, `shadow`               | injects          | an explicit undefined on the parent shadows the root's; the nearer of two                 |
|           | `keys100`                       | injects          | 8 up, with 99 other keys provided on every owner                                          |
| `width`   | `w<N>_oldest`, `w1000_middle`   | injects          | from a child of the providing owner with N children (10, 100, 1000, 10 000)               |
|           | `oldest100_x4`                  | injects          | 4 owners up, each the oldest of 100 children (scopes, computeds, cleanups)                |
| `provide` | `mount`, `mount_10keys`         | scopes           | a scope that provides 1 or 10 keys, made and disposed                                     |
|           | `rows1000`                      | rows             | 1000 providing row scopes under a root, made and disposed                                 |
|           | `replace`                       | provides         | a repeat `provide` on the same owner                                                      |
|           | `rerun`, `subcall`              | writes           | `effect` callback calls `provide` each run; `sub` callback calls `provide` with its value |
| `mem`     | `mem_provide`                   | bytes per owner  | 20 000 providing scopes held, after a collection                                          |

Every lookup runs in `within(from, …)` of the owner it resolves from, alternating two keys
provided alike (a loop-invariant lookup would be hoisted), and checks once that it finds the
right value: a column that does not stops with an error. Providers are registered while the tree
is built, before the children, and provide objects (`{ n }`), as apps provide signals and services:
JSC compiles a WeakMap get whose result is an object differently from one whose result is a Smi
("First runs"). Cases size at ~10 ms per sample on `inject`. Every bundle first
calls `prelude.ts`, the lease suite's core state plus a cleanup node and a `within`.

## Running

```sh
T=bench/tool/bench.ts
bun $T run context --mode=smoke                  # inject hasfirst inlined sentinel none
bun $T plan context --target=geo:2%
bun $T run context --mode=confirm --rounds=12    # adds inject~aa itself
bun $T run context inject unboxed counted map indexed arrays --mode=confirm --cases='^(?!mem)'
bun $T report bench/records/context/<name>.json --base=none --cases   # provider cost over none
bun $T size context inject hasfirst inlined sentinel unboxed counted map indexed arrays none
```

`size` entries (size.ts): `base` (the core's signal, effect and scope exports), `lib` (`context`,
`provide`, `inject` alone), `app` (a theme signal provided on an app scope, injected by a view)
and `plain` (the same app passing the signal as an argument). Each variant's library is the text
above its `// ── adapter ──` line.

## First runs (2026-11-29)

These ran while `inject` inlined the walk and `boxed` was a column that called `ownerOf`: what they
call `inject` is now `inlined`, and `boxed` is near today's `inject` (it also calls `owner()`).

A 2-vCPU cloud VM (Xeon @ 2.10 GHz, docker, uid 0) set up as the cloud kit does it: bun 1.4.5 and
node 26.13.1 at the pins (node from npm), Playwright's pinned Chromium 159.0.8154.6 from Chrome for
Testing, tree accounting. `confirm` runs, 0 unclean cells in each:

- `context-confirm3`: the default columns, 9 rounds. A/A geomeans 0.995–1.01; `*` caught 80% at
  4.9–5.9% on geomeans and 5.3–12% per median case.
- `context-confirm2`: `inject` against `unboxed`, `counted`, `map`, `indexed`, `arrays`, 6 rounds
  (`*` at about 8–13% on geomeans), before the cases provided objects: its lookups provided Smis,
  so its JSC lookup rows (below) do not hold for object values.

`inject`, per op (bun / node / chrome / chrome-maglev):

| case                                      | per op                       |
| ----------------------------------------- | ---------------------------- |
| parent                                    | 16.7 / 16.7 / 10.5 / 15.3 ns |
| up8                                       | 65.7 / 73.0 / 40.4 / 62.1 ns |
| up64                                      | 463 / 524 / 281 / 448 ns     |
| miss8                                     | 68.0 / 74.4 / 41.0 / 63.1 ns |
| w1000_oldest                              | 2.41 / 4.01 / 2.61 / 2.62 µs |
| w10000_oldest                             | 24 / 26 / 28 / 29 µs         |
| mount (scope + provide)                   | 102 / 397 / 250 / 218 ns     |
| rows1000, per row                         | 138 / 420 / 364 / 282 ns     |
| replace                                   | 1.5 / 11.2 / 7.1 / 14.0 ns   |
| rerun (`effect` callback calls `provide`) | 73 / 150 / 126 / 150 ns      |
| subcall (`sub` callback calls `provide`)  | 16.6 / 38.8 / 30.5 / 46.8 ns |
| mem_provide, B per owner                  | 325 / 339 / 170 / 170        |

Ratios to `inject` (context-confirm3; `*` real):

| column / case                   | bun       | node       | chrome     | chrome-maglev |
| ------------------------------- | --------- | ---------- | ---------- | ------------- |
| `hasfirst` parent               | 0.41*     | 1.35*      | 1.57*      | 1.43*         |
| `hasfirst` up8                  | 0.43*     | 1.03       | 1.48*      | 1.11*         |
| `hasfirst` geomean              | 0.75*     | 1.05*      | 1.17*      | 1.09*         |
| `boxed` up8                     | 1.01      | 1.41*      | 1.11*      | 1.17*         |
| `boxed` geomean                 | 1.06*     | 1.07*      | 1.00       | 1.07*         |
| `sentinel` replace              | 10.1*     | 1.61*      | 1.69*      | 1.38*         |
| `sentinel` subcall              | 1.77*     | 1.19*      | 1.07       | 1.05          |
| `sentinel` geomean              | 1.18*     | 1.00       | 0.99       | 1.02*         |
| any variant file, w10000_oldest | 0.99–1.03 | 0.84–0.85* | 0.84–0.85* | 1.00–1.01     |
| `none` mount                    | 0.41*     | 0.18*      | 0.17*      | 0.16*         |
| `none` rerun                    | 0.24*     | 0.12*      | 0.10*      | 0.15*         |
| `none` subcall                  | 0.74*     | 0.37*      | 0.43*      | 0.51*         |

- **JSC deoptimizes `inject`'s WeakMap get.** Code that reads through the result (`e.v`) has its
  type speculated at the call; a miss's undefined exits the FTL code there (`BadType`), and the
  recompiles call `WeakMap.prototype.get` generically (`diag context inject --case=parent
  --engine=bun`: a `Call` node and ~300 exits; also with the cases reordered). A Smi result, or a
  result that is only compared and returned (`unboxed`), keeps the intrinsic. `hasfirst` tests
  `has()` first and runs bun's lookups 2.0–2.4× faster, but V8 pays for the second lookup on a hit
  (chrome geomean 1.17*, parent 1.57*). stage1 keeps `inject`: V8 (Chrome, Chromium TVs) is the
  target, and the JSC cost is about 10 ns for a lookup one owner up (about 5 ns per owner climbed),
  paid at setup.
- **The inlined walk** beats a call to `ownerOf` on lookups (`boxed` geomean 1.06–1.07*, but 1.00
  on chrome). On walks over 10 000 newer siblings, every column in a variant file runs 15% faster
  than `inject` on node and chrome, with the same walk code, the same tiers and the same inlining
  (diag `--case=w10000_oldest --engine=node`: TurboFan 25.7 µs against 21–22 µs; Maglev equal):
  open.
- **Providers cost more than lookups.** Over `none` (the same work without context), a provide
  makes a scope's mount and disposal 2.4–6.3× as costly, ten of them 20–50×, a providing row
  3.4–8.3×, an effect re-run that calls `provide` 4–10× and a `sub` callback that calls `provide` again 1.4–2.7×. Provide
  a signal rather than providing again from an effect. A providing owner holds +250 B (node) and
  +125 B (chrome) over a bare scope (`none`: 88.7 and 44.4 B); bun's `none` reads −7.6 B, so read
  bun's mem only as differences between columns.
- **`sentinel`** saves the box (−32 B node, −16 B chrome), but a replace is a WeakMap set
  (1.4–10×), and with object values its lookups deopt on JSC as `inject`'s do.

The other designs (context-confirm2; geomean, bun / node / chrome / chrome-maglev; mem in B):

| column    | geomean                   | notable cases                                              | mem (node, chrome) |
| --------- | ------------------------- | ---------------------------------------------------------- | ------------------ |
| `unboxed` | 0.82 / 1.25 / 1.25 / 1.26 | V8 lookups 1.3–2.2× (two lookups a miss); replace 1.4–8.8× | 307, 154           |
| `counted` | 0.89 / 0.87 / 0.87 / 0.92 | empty8 0.04–0.08; the rest about 1                         | 339, 170           |
| `map`     | 0.80 / 0.90 / 1.07 / 1.10 | keeps owners never disposed; rows1000 1.0–1.25×            | 358, 179           |
| `indexed` | 0.95 / 1.23 / 1.35 / 1.34 | V8 lookups 1.5–2.1×; mount_10keys 0.40–0.59                | 515, 257           |
| `arrays`  | 1.02 / 0.86 / 1.00 / 0.97 | rows1000 1.0–1.7× (an indexOf and a splice per row)        | 299, 149           |

`size` (brotli after terser, Δ vs `inject`): `inject`'s `lib` 290 B; its `app` 1302 B against
1200 B for `plain` (the signal passed as an argument): context costs +102 B there. `hasfirst`
+2 B, `boxed` +8 B, `sentinel` +6 B, `unboxed` −1 B, `map` −3 B, `counted`, `indexed`, `arrays`
+28–29 B (`lib`).

Calling `ownerOf` against inlining it, in `src/signal.ts` itself (2026-11-30, Bun then terser / swc,
brotli): `lib` +9 / +10 B, an `app` +1 / +7 B (minified +22 B), since an app that does not import
`ownerOf` then ships it. With `ownerOf` imported too: `lib` −13 / −20 B, `app` −9 / −7 B (minified
−44 B); all of `stage1`: −10 / −3 B.

Engines older than the tool runs (Chromium in 2016–2019 TVs) are not in it yet. An earlier harness ran Node 6, 8 and 10 (V8 5.1, 6.2, 6.8): on V8 6.2 and 6.8 inject's
lookups cost about what they cost on Node 22; on V8 5.1 3.5–6× more, and a miss 8 owners deep 600 ns
(its WeakMap) against 40–65 ns on V8 6.x.
