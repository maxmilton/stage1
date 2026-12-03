# Context suite variants: the adapter contract

One file per variant, `variants/<name>.ts`; every file not starting with `_` or `.` is a variant.
Each imports the library as `stage1/src/…` (the root tree's, or `--root`'s: tool/bundle.ts
`rootPlugin`). `inlined` differs from `inject` only in the walk; the others that walk
owners differ from `inlined` in one thing:

| variant    | design                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------- |
| `inject`   | stage1's `context`, `provide`, `inject`: a WeakMap per key of boxes `{ v }`, walk `ownerOf` (base) |
| `hasfirst` | `inlined`, `has()` before `get()`: the get result is read only on a hit (JSC keeps its intrinsics) |
| `inlined`  | the same storage, the owner walk inlined                                                           |
| `sentinel` | the value itself, an explicit undefined as a private object (a replace is a WeakMap set)           |
| `unboxed`  | the value itself, undefined told from none by `has()` (two lookups per owner on a miss)            |
| `counted`  | `inlined`'s storage plus a provider count per key (a key provided nowhere returns at once)         |
| `map`      | a strong `Map` per key (owners never disposed stay reachable)                                      |
| `indexed`  | one registry for every key: owner → `Map` of key → box, one cleanup per owner                      |
| `arrays`   | parallel arrays per key, owners and values (an `indexOf` per owner climbed)                        |
| `none`     | no context: provide does nothing, inject finds nothing (the provide and mem groups' floor)         |

Adapter exports (all required):

| export                | does                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `meta`                | `{ lookup: boolean }`: false makes the lookup and width cases n/a (groups.ts)             |
| `context()`           | a new key                                                                                 |
| `provide(key, value)` | registers `value` on the current owner; again there, replaces it; removed at disposal     |
| `inject(key)`         | the value of the nearest owner, from the current one up, or undefined; subscribes nothing |

Rules:

- The adapter's functions are the only context sites the cases use, called as app code would call
  them: `inject` from the current owner (the cases run it in `within` of the owner), `provide` in
  an owner's body.
- A variant that walks owners itself reads the core's `p` and `s` fields (src/signal.ts I3) the way
  `ownerOf` does, inlined: compare it with `inlined`. These variants call `owner()` where `inject`
  reads the core's variable: a call the optimizing tiers inline.
- Size (`bench.ts size context`): the text above the `// ── adapter ──` line is what would ship, so
  it exports `context`, `provide` and `inject` and nothing else.
