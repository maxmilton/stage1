# Store suite variants: the adapter contract

One file per variant, `variants/<name>.ts`; every file not starting with `_` or `.` is a variant.
Each benchmarks the library as an app would use it, importing it as `stage1/src/…` (the root
tree's, or `--root`'s: tool/bundle.ts `rootPlugin`):

| variant    | form                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `signals`  | a record of signals, read with `get()` and written with `set()` (the base)                          |
| `klass`    | a hand-written class: a `$key` signal field plus a prototype get/set pair per key (README recipe)   |
| `reactive` | `reactive()`, removed from the library, frozen in the variant, on classes with `$key` signal fields |

Research variants (store(), model(), proxies, …) are not here: kept in a directory of their own,
they run through `BENCH_VARIANTS=<that dir>` (and `--root=<the tree they were written against>`
to reproduce their bundles).

Shapes the cases use (fixed, so per-shape designs build them once at module load):

- `S4 = { a, b, c, d }` numbers; `S16 = { k0 … k15 }` numbers.
- Poly shapes, all with key `a` at different positions: `P1 { a, b }`, `P2 { b, a }`,
  `P3 { a, c, d }`, `P4 { e, f, a }`.

Adapter exports (all required; `undefined` where the design cannot do it):

| export                 | does                                                                                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta`                 | `{ tracked: boolean, signalOf: boolean, form: "store" \| "model" \| "class" \| "signals" \| "legacy" }`                                                                                 |
| `make4(seed)`          | a new S4 store with `a..d = seed, seed+1, seed+2, seed+3`, created the way an app would (an init object literal for the store/model/legacy/class forms, `signal()` calls for `signals`) |
| `make16(seed)`         | the same for S16 (`k<i> = seed + i`)                                                                                                                                                    |
| `sum4(s)` / `sum16(s)` | the sum of all keys, read through the design's read syntax (`s.a + …`, or `get(s.a) + …`)                                                                                               |
| `write4(s, v)`         | writes key `a` through the design's write syntax (`s.a = v`, or `set(s.a, v)`)                                                                                                          |
| `signal4(s)`           | the exact signal under key `a` through the design's signal access (`s.$a`, …), or `undefined`                                                                                           |
| `makePoly(seed)`       | `[P1, P2, P3, P4]` stores, each key = seed                                                                                                                                              |
| `readA(s)`             | reads key `a` of any poly store (one read site for four shapes)                                                                                                                         |

Rules:

- The adapter's functions are the only read/write sites the cases use, so write them the way app
  code would be (no helpers that hide a different access path). `meta.tracked` is false only for
  a design without signals (the TRACKED cases are then n/a); `meta.signalOf` false makes the
  SIGNAL_OF cases n/a (variants.ts).
- Keys b, c and d (batch4 and component): the suite adds static access by `meta.form`, `get(s.b)` /
  `set(s.b, v)` for `signals` and `s.b` / `s.b = v` for the other forms (`form-*.ts`).
- Size (`bench.ts size store`): the text above the `// ── adapter ──` line is what would ship, so it
  exports the design's library: the creation export named after the form (`store` for store and
  legacy, `model` for model) plus any signal-access exports (`reactive` its own frozen copy).
  class and signals forms export nothing else. The app entries (app4, app32) write the form's own
  syntax: for the class form that is a hand-written class, so `reactive`'s app sizes are `klass`'s
  and its library shows in `lib+sig` only.
