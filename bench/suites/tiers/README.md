# The tiers suite

What stage1's four signal tiers cost on the API they share: `signal`, `get`, `set`, `sub` and
`dispose`, plus `batch` where a tier has one. One column per tier (`variants/*.ts`):

| variant     | source                    | delivery                                                         |
| ----------- | ------------------------- | ---------------------------------------------------------------- |
| `full`      | `src/signal.ts`           | a flush over the reactive graph (computeds, effects, owners)     |
| `semilite`  | `src/semilite/signal.ts`  | a flush over a smaller graph                                     |
| `lite`      | `src/lite/signal.ts`      | each signal's subscriptions in turn; writes made meanwhile queue |
| `ultralite` | `src/ultralite/signal.ts` | the signal's one subscription, called inside `set` (writes nest) |

A variant states what it lacks: one that exports `batch = undefined` cannot run the `batch` group,
and one that exports `singleSub = true` (a signal holds one subscription) cannot run `set_fan16` or
the `shared` group. Ultralite does both, so it runs 22 of the 27 timed cases. Each group's cases
run in one process in the order below, so a case measures in the JIT state the cases before it
leave; a case n/a on ultralite comes last in its group.

## Groups and cases

| group     | case                                      | what one op is                                                                                                      |
| --------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `rw`      | `get`                                     | a read of one of 64 signals                                                                                         |
|           | `set_idle`                                | a write to a signal with no subscription                                                                            |
|           | `set_sub`, `set_many64`                   | a write to a subscribed signal (one, or one of 64 in turn)                                                          |
|           | `set_equal`                               | a write of the value a subscribed signal holds (no delivery)                                                        |
|           | `set_sub_fresh`                           | a write of a new one-element array, as a list's items are written                                                   |
|           | `set_fan16`                               | a write to a signal with 16 subscriptions                                                                           |
| `scale`   | `get_16k`, `set_many_16k`                 | a read of, or a write to, one of 16 384 signals (subscribed for the write) in a seeded random order                 |
| `cascade` | `chain8`                                  | a write relayed by subscriptions through 8 more signals to the last one's                                           |
|           | `self_clamp`                              | an odd write that its subscription rounds up by writing its own signal (2 deliveries)                               |
| `batch`   | `batch_k16`                               | a batch of 16 writes to one subscribed signal (1 delivery)                                                          |
|           | `batch_many16`                            | a batch writing 16 subscribed signals once each                                                                     |
| `life`    | `create_signal`                           | a signal made                                                                                                       |
|           | `create_sub`, `dispose_sub`               | a subscription made, or disposed, on a signal of its own (1000 per timed interval)                                  |
| `shared`  | `create_sub_shared`, `dispose_sub_shared` | the same with all 1000 on one signal, disposed in the order made                                                    |
| `ui`      | `component8`                              | a view mounted (8 signals, each shown in a node by a subscription), written twice, unmounted                        |
|           | `input`                                   | a keystroke: the text shown, and a `valid` signal derived from it shown as a class name                             |
|           | `toggle`, `counter`                       | `set(s, !get(s))` shown as a class name; `set(s, get(s) + 1)` shown as text                                         |
| `rows`    | `rows_create`, `rows_create10k`           | a row made: a node, a label and a selected signal, each shown by a subscription (1000 or 10 000 per timed interval) |
|           | `rows_update10th`                         | a label write to every 10th of 1000 rows                                                                            |
|           | `rows_select`                             | a selection: the old row's `selected` written false, the new one's true                                             |
|           | `rows_clear`                              | a row's two subscriptions disposed (1000 per timed interval)                                                        |
| `app`     | `cart_quantity`                           | one quantity edit with reactive line total, cart summary and delivery threshold                                     |
|           | `seat_feed`                               | one batch of four seat sales, with an order update when a pick is lost                                              |
|           | `detail_select`                           | select a record and update a pane whose effect reads that record                                                    |
| `mem`     | `mem_signal`, `mem_sub`                   | bytes per signal, and per subscription, of 100 000 held after a collection                                          |

The `app` group uses native computeds and effects in full and semilite. Lite and ultralite show
these cases as n/a. The seat-map case restores mounted fixtures outside the timed intervals.

Nodes are plain objects, so every engine runs every group. Values written differ from the last one,
except in `set_equal`, so a write is never skipped unless the case says so. Cases with an outcome
to get wrong (`set_equal`, `chain8`, `self_clamp`, the `batch` cases, the `ui` cases,
`rows_update10th` and `rows_select`) check it once, untimed, and fail the cell if it is not what
they claim. Samples run up to ~50 ms on `full` and at least ~2 ms on the fastest tier; the per-interval cases
(`create_sub`, `dispose_sub`, the `shared` cases, `rows_clear`) take enough intervals to average out
chromium's 5 µs timer step.

Every bundle first calls `prelude.ts`: on every tier, a signal holding a string, an object and a
double under subscriptions of three callback functions, all disposed, so no tier keeps fields
Smi-only or call sites monomorphic that apps generalize. With one callback function, JSC inlined it
into ultralite's `set` and `set_idle`'s loop recompiled over and over (`bench diag … --what=jsc`).

Two engine effects to read around (screens of 2026-12-05):

- On bun, the `rw` and `scale` cases are bimodal across processes: ~1.1–1.2× between rounds on
  `set_idle` and `set_many64`, ~1.2–1.5× on `set_equal`, `set_sub_fresh` and `set_many_16k` (A/A
  twin ±20–35% per case over 6 rounds). Ultralite `set_equal`'s loop recompiled 5 times through OSR
  exits (BadType in ultralite's `set`, BadConstantValue in the loop) while its samples settled.
  Longer samples do not help: a process keeps the compile it ends up with. Judge these cases on bun
  by per-round ratios over more rounds, or by `diag`.
- On chrome and chrome-maglev, `rows_create` on semilite and ultralite has one sample ~1.7–2× slow
  at the same place in every round (maglev OSR exits and field-constness deopts before TurboFan
  settles); the median and the paired ratio hold (±2–4%).

## Running

```sh
T=bench/tool/bench.ts
bun $T run tiers --mode=smoke
bun $T run tiers --mode=screen --rounds=6 --budget=20m   # ~100 s per round on three engines
bun $T run tiers --cases='^(rows|ui)' --mode=confirm
bun $T run tiers full semilite --cases='^(cart_quantity|seat_feed|detail_select)$' --mode=smoke
bun $T size tiers                                        # state, sub1, sub8
bun $T diag tiers ultralite --case=set_idle --engine=bun --what=jsc
```

`size` entries (size.ts) are what an app ships for one signal read and written (`state`) and for N
bindings, each a signal shown in a node by a subscription and written by the node's click handler
(`sub1`, `sub8`). The `table` suite runs js-framework-benchmark's operations on each tier with its
keyed list and a real DOM.
