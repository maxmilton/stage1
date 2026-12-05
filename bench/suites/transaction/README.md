# The transaction suite

What stage1's `transaction` (`src/composables/transaction.ts` and
`src/lite/composables/transaction.ts`) and `transact` (`src/composables/transact.ts`) cost
against the designs weighed with it and against a plain `batch`. Columns are `variants/*.ts`
(variants/README.md has the adapter contract):

| variant            | tier   | design                                                                                                                     |
| ------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| `transaction`      | stage1 | stage1's: two parallel arrays per transaction (signals, values) searched with `indexOf`, one `batch` at the end (the base) |
| `flat`             | stage1 | one interleaved `[signal, value, …]` array per handle                                                                      |
| `map`              | stage1 | one Map per handle, copied on savepoint entry                                                                              |
| `eager`            | stage1 | writes made at once inside a batch, undone newest first on a throw (an undo journal)                                       |
| `batch`            | stage1 | writes made at once inside a batch and kept on a throw: what an app writes without `transaction`                           |
| `transact`         | stage1 | stage1's `transact`: the base's staging with `errdefer` compensation in its savepoint and abort paths                      |
| `lite-transaction` | lite   | stage1/lite's: the same handle, published through lite's `batch` and `set` (the lite base)                                 |
| `lite-batch`       | lite   | lite's `set` inside one lite batch                                                                                         |

`flat`, `map` and `eager` keep the base's staging and rollback semantics for the benchmark workloads (read-your-writes,
nothing published on a throw, savepoints), except that `eager`'s writes reach `get`, `.v` and computeds before the callback
returns. The lite columns run on their own, with `lite-transaction` first; `pub_shared_8` and
`pub_diamond` use stage1's effects and computeds, so they are n/a there.

## Groups and cases

One op is one `transaction` call (with its catch, for the throwing cases) and what it publishes:

| group      | case                           | what one op is                                                                       |
| ---------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| `stage`    | `write_1`                      | one staged write, no subscribers                                                     |
|            | `write_8` (pick `write`)       | 8 writes to 8 signals                                                                |
|            | `write_32`                     | 32 writes to 32 signals                                                              |
|            | `rmw_8`                        | 8 read-modify-writes of unstaged signals                                             |
|            | `read_8`                       | 8 reads of unstaged signals, nothing staged                                          |
|            | `abort_8` (pick `abort`)       | 8 writes, then a throw                                                               |
|            | `abort_early`                  | a throw before any write                                                             |
| `nest`     | `nest_ok_8` (pick `savepoint`) | 4 writes, then a savepoint that reads and writes 6, 2 of them the parent's           |
|            | `nest_abort_8`                 | the same savepoint throws, and its parent catches it                                 |
|            | `siblings_16`                  | 16 writes, then 16 sibling savepoints of one write each                              |
|            | `deep_8`                       | 8 nested savepoints, one write each; the innermost reads all 8                       |
| `publish`  | `pub_one`                      | one write, one subscriber (the adapter's `watch`: `effect` on stage1, `sub` on lite) |
|            | `pub_each_8` (pick `publish`)  | 8 writes, a subscriber on each                                                       |
|            | `pub_shared_8`                 | 8 writes, one effect reading all 8 (stage1 only)                                     |
|            | `pub_diamond`                  | one write through a → b, c → d → an effect (stage1 only)                             |
|            | `repeat_128`                   | 128 writes to one signal one subscriber reads                                        |
|            | `repeat_1024_fan32`            | 1024 writes to one signal 32 subscribers read                                        |
| `scale`    | `write_128`, `write_1024`      | writes to that many signals, no subscribers                                          |
| `errdefer` | `ed_ok_1`                      | one `tx.errdefer` and one write; returns, so the fn is dropped                       |
|            | `ed_ok_8`                      | 8 fns and 8 writes; returns                                                          |
|            | `ed_abort_8`                   | 8 fns and 8 writes, then a throw: the 8 fns run                                      |
|            | `ed_nest_abort_8`              | 4 writes and 2 fns, then a savepoint of 4 writes and 4 fns that throws (caught)      |

The `errdefer` group is n/a on columns whose meta lacks `errdefer: true` (every column but
`transact`); run it with `--base=transact` among designs that have it.

Every op writes values no earlier op wrote (a counter), so every write is a change. Cases size at
~12 ms per sample on the base; `batch`, `lite-batch` and `eager` run `repeat_1024_fan32` 9–21×
longer, so their samples run long by design. Every bundle first calls `prelude.ts`, the store
suite's core state plus a batch.

## Running

```sh
T=bench/tool/bench.ts
bun $T run transaction --mode=smoke                                         # harness check
bun $T plan transaction --target=geo:2%
bun $T run transaction --mode=confirm --rounds=9 --engines=bun,node         # adds transaction~aa
bun $T run transaction --mode=confirm --rounds=9 --engines=chrome,chrome-maglev
bun $T run transaction lite-transaction lite-batch --mode=confirm --rounds=9
bun $T size transaction transaction flat map eager batch                    # Δ vs transaction
bun $T size transaction lite-transaction lite-batch                         # Δ vs lite-transaction
```

The default columns are the five stage1 ones. With the A/A twin a round of them on all four judged
engines takes ~94 s here, so 9 rounds plus gates crowd the 20 min budget: they run as two engine
pairs. `size` entries (size.ts) are built on the core the variant's library imports: `base` (its
`signal`, `get`, `set`, `batch` and `effect` or lite's `sub`), `lib` (`base` + `transaction`) and
`app` (a three-field form: an input stages a field and the total, a check throws on a bad total, an
optional discount runs in a savepoint, a subscriber renders the total). Each variant's library is the
text above its `// ── adapter ──` line.

## transact (2026-12-05)

Four designs of `transact` were timed against `transaction` (confirm, 12 rounds per engine
pair, A/A within ±1% on every geomean; bun 1.4.5, node 26.13.1, Chrome for Testing 159 TurboFan and
Maglev; 16-thread desktop): the shipped one, a copy of the base's staging with compensation in its
own savepoint and abort paths; a wrapping handle that forwards `get` and `set` to a `transaction`
handle; the base handle with `errdefer` added and its `transaction` replaced, its root run as a
savepoint; and the same with a root `try` of its own. Geomeans over the 19 shared cases, ratios to
`transaction`:

| design                         | bun  | node | chrome    | chrome-maglev |
| ------------------------------ | ---- | ---- | --------- | ------------- |
| shipped (own staging)          | 1.06 | 1.02 | 1.03      | 1.04          |
| wrapping handle                | 1.39 | 1.30 | 1.28      | 1.41          |
| augmented base, root savepoint | 1.43 | 1.87 | 1.61      | 1.33          |
| augmented base, root `try`     | 1.27 | 1.61 | (not run) | (not run)     |

- The layers lose on V8's abort paths: a function that always exits by a throw never reaches the
  `return` that spends its tier-up budget, so it stays interpreted, and a layer adds such frames
  (`abort_early` 9.0× node, 13× chrome TurboFan for the augmented base; 1.3–1.5× for the wrapping
  handle). The augmented base also deoptimized `transaction` repeatedly on node
  (allocation-site tenuring, embedded objects), and the wrapping handle pays for forwarding
  (`read_8` 1.4–2.1×).
- The shipped design is within 4% of `transaction` on V8's geomeans. Per case it is within 17%
  (worst: aborts and `write_1`, where one more closure is most of the difference), except bun
  `write_8` at 1.41× (`write_1` 1.09×, `write_32` 1.00×). V8 is at 1.00–1.04× on `write_8`.
- Per op on the shipped design (bun / node / chrome / chrome-maglev): `ed_ok_1` 53 / 77 / 48 /
  70 ns, `ed_ok_8` 157 / 161 / 119 / 158 ns, `ed_abort_8` 512 / 441 / 238 / 807 ns,
  `ed_nest_abort_8` 574 / 850 / 311 / 388 ns.
- Sizes (brotli, Bun + terser / Bun + swc) over an app on the full core with `transaction`: the
  shipped design adds 76 / 80 B in place of `transaction` and 156 / 150 B beside it; the augmented
  base 72 / 79 B (89 / 97 B beside it); the wrapping handle 133 / 150 B.

## First runs (2026-11-29)

These measurements predate the shared-handle closure implementation and unconditional batching.

A 2-vCPU cloud VM through the cloud kit's setup: bun 1.4.5, node 26.13.1, Chromium 159.0.8154.6 at
Playwright's pin, tree accounting. `confirm`, 9 rounds in each of three runs (records
`tx-confirm3-bun-node`, `tx-confirm3-chrome`, `tx-lite-confirm3`), 0 of 288 cells unclean. The A/A
twin held `*` to differences of about 7–9% on the geomean and 17–29% per case (lite: 9–12% and
23–33%). Geomeans over every case, ratios to `transaction`:

| column  | bun   | node  | chrome | chrome-maglev |
| ------- | ----- | ----- | ------ | ------------- |
| `flat`  | 1.02  | 1.01  | 1.04   | 1.01          |
| `map`   | 1.48* | 1.41* | 1.71*  | 1.22*         |
| `eager` | 1.22* | 0.91* | 1.13*  | 0.91*         |
| `batch` | 0.39* | 0.26* | 0.35*  | 0.36*         |

Where the designs part, ratios to `transaction` and its own time per op:

| case                                    | bun     | node    | chrome  | chrome-maglev |
| --------------------------------------- | ------- | ------- | ------- | ------------- |
| `transaction` write_8, per op           | 88.4 ns | 171 ns  | 119 ns  | 167 ns        |
| `flat` write_1                          | 0.75*   | 0.66*   | 0.75    | 0.75*         |
| `flat` write_128                        | 1.30*~  | 1.50*~  | 1.25*   | 1.43*         |
| `map` write_8                           | 3.33*~  | 1.82*   | 2.09*   | 1.31*         |
| `map` read_8                            | 0.26*   | 1.60*   | 1.38*~  | 1.25*         |
| `map` siblings_16                       | 4.13*   | 7.12*   | 8.51*   | 7.08*         |
| `map` write_128                         | 1.55*   | 0.67*   | 0.85    | 0.86          |
| `map` write_1024                        | 0.45*~  | 0.21*~  | 0.46*   | 0.43*~        |
| `eager` nest_ok_8                       | 0.59*   | 0.39*   | 0.40*   | 0.53*         |
| `eager` abort_8                         | 1.88*   | 1.58*   | 5.92*   | 1.62*         |
| `eager` write_1024                      | 0.28*~  | 0.15*~  | 0.31*   | 0.24*         |
| `transaction` write_1024, per op        | 91.1 µs | 205 µs  | 72.2 µs | 73.4 µs       |
| `batch` write_1                         | 0.84*   | 0.07*   | 0.12*   | 0.39*         |
| `batch` write_8                         | 0.54*   | 0.28*   | 0.32*   | 0.35*         |
| `batch` pub_each_8                      | 0.70*   | 0.55*   | 0.55*   | 0.69*         |
| `transaction` repeat_1024_fan32, per op | 4.37 µs | 8.27 µs | 6.61 µs | 6.66 µs       |
| `batch` repeat_1024_fan32               | 16.8*~  | 8.90*   | 12.5*~  | 13.5*~        |
| `eager` repeat_1024_fan32               | 20.8*~  | 10.3*   | 14.1*   | 14.6*         |

Read together:

- Two arrays and `indexOf` are the fastest at the 1–32 signals a transaction usually stages; their
  O(n²) shows from 128 on. `flat` (one array) wins where allocation is most of the cost (one
  signal or none: write_1, pub_one, abort_early; and V8's deep savepoints), ties on the geomean,
  and loses 1.3–1.8× from 32 signals on V8 and 128 on JSC, where its search is twice as long.
- A `Map` costs 1.3–3.3× at 8 signals and 4.1–8.5× on sibling savepoints (a copy per entry). It
  wins from about 128 signals on V8 (0.67–0.86, `*` on node only) and between 128 and 1024 on JSC:
  only for transactions staging hundreds of signals, which a `batch` serves better.
- JSC's `indexOf` call is the base's weak spot: on read_8 (8 lookups, nothing staged) `flat`, which
  also searches with `indexOf`, gets to 0.73 and `map` to 0.26. V8 shows no such gap.
- An undo journal (`eager`) is faster on savepoints and large write sets (a write goes straight to
  its signal, nothing to search) and 0.91 on V8's geomean, but its writes reach `get` and
  computeds early, it is 1.6–5.9× on aborts (writes made, then undone), and each repeated write
  marks the subscribers, as a `batch` does.
- A `batch` of the same writes is 0.26–0.39× on the geomean. On V8 a one-write batch is 0.07–0.39×:
  there a transaction's cost is mostly its handle and two arrays (`flat`, one array fewer, takes up
  to a third off). Staging wins it back on repeated writes: 1024 writes to a signal 32 effects read
  publish once, 9–17× faster than a batch.

lite, ratios to `lite-transaction`:

| case                                         | bun     | node    | chrome  | chrome-maglev |
| -------------------------------------------- | ------- | ------- | ------- | ------------- |
| `lite-batch` geomean                         | 0.37*   | 0.20*   | 0.25*   | 0.25*         |
| `lite-transaction` write_8, per op           | 93.4 ns | 149 ns  | 112 ns  | 136 ns        |
| `lite-batch` write_8                         | 0.50*~  | 0.22*   | 0.25*~  | 0.22*~        |
| `lite-transaction` repeat_1024_fan32, per op | 3.78 µs | 7.69 µs | 6.33 µs | 5.94 µs       |
| `lite-batch` repeat_1024_fan32               | 19.7*~  | 8.66*~  | 11.5*~  | 14.0*         |

Sizes (`size`, brotli, Bun + terser; Bun + swc within 10 B): `transaction` adds 190 B to `base`
(513 B minified) on stage1 and 197 B on lite. Δ vs `transaction`, lib / app: `flat` +8 / +7,
`map` −51 / −47, `eager` −27 / −24, `batch` −155 / −141; `lite-batch` vs `lite-transaction`
−163 / −161.

Not in this suite: the earlier per-study harness this suite replaces also ran the designs on V8
5.1 and 6.8 (Node 6 and 10, for TV-era Chromium), where `flat` and `map` stood about where they
do here; the tool has no old-Chromium engine yet.
