# The scheduled suite

What `scheduledEffect` and `scheduledSub` (`src/signal.ts`, and `scheduledSub` in
`src/lite/signal.ts`) cost and save against the forms an app has without them. One op is a window:
K writes, then the drain of a manual scheduler that every column shares, so the numbers are the
core's, not the event loop's. Columns are `variants/*.ts` (variants/README.md has the adapter
contract):

| variant          | tier   | runners                                                                                 |
| ---------------- | ------ | --------------------------------------------------------------------------------------- |
| `effect`         | stage1 | `effect()` and `sub()`: fn on every write (the stage1 base)                             |
| `scheduled`      | stage1 | `scheduledEffect()` and `scheduledSub()`                                                |
| `composed`       | stage1 | an effect (or subscription) that schedules fn in a `within` of itself, behind a flag    |
| `lite-sub`       | lite   | lite `sub()`: fn on every write (the lite base)                                         |
| `lite-scheduled` | lite   | lite `scheduledSub()`                                                                   |
| `lite-composed`  | lite   | a lite subscription that keeps the latest value and schedules fn with it, behind a flag |

The effect cases are n/a on lite, so lite runs with `--cases=sub` and its own base first.

## Groups and cases

| group    | case                                   | ops (per sample) | what one op is                                                       |
| -------- | -------------------------------------- | ---------------- | -------------------------------------------------------------------- |
| `window` | `d1_k1`, `d4_k8`, `d16_k64`, `d64_k64` | windows          | one runner observing D signals: K writes round robin, then the drain |
|          | `comp4_k64`                            | windows          | the same with 4 computed dependencies                                |
|          | `batch16_k64`                          | windows          | the 64 writes in one batch, then the drain                           |
|          | `fn2000_k8`                            | windows          | fn folds its sum 2000 times (fn's work dominates)                    |
|          | `dyn_k8`                               | windows          | fn reads a flag, then one of two signals; writes alternate           |
|          | `nest_k8`                              | windows          | each fn run makes 4 effects                                          |
| `fanout` | `fan256_k1`, `fan256_k64`              | windows          | 256 subscribers to one signal                                        |
| `sub`    | `sub_k1`, `sub_k64`, `sub_k1024`       | windows          | one subscription to one signal, trivial fn                           |
|          | `subfan256_k1`, `subfan256_k64`        | windows          | 256 subscribers to one signal                                        |
|          | `subfn2000_k8`                         | windows          | one subscription whose fn folds 2000 times                           |
| `life`   | `create_effect`, `create_sub`          | runners          | 1000 runners of one signal made (then dropped, untimed)              |
|          | `dispose_effect`, `dispose_sub`        | runners          | 1000 runners dropped (made untimed)                                  |
| `mem`    | `mem_effect`, `mem_sub`                | bytes per runner | 100 000 runners of one signal held, drained, after a collection      |

Cases size at ~10 ms per sample on `effect` (the `dispose_*` cases' timed part at ~2 ms, as their
untimed creation is most of the wall). The scheduled columns run the many-write cases 5–14× faster,
so their samples there are short by design. Every bundle first calls `prelude.ts`, the store
suite's core state plus the same for lite (two independent subscriptions on one signal).

## Running

```sh
T=bench/tool/bench.ts
bun $T run scheduled --mode=smoke                  # effect scheduled composed
bun $T plan scheduled --target=geo:2%
bun $T run scheduled --mode=confirm --rounds=9     # adds effect~aa itself
bun $T run scheduled lite-sub lite-scheduled lite-composed --cases=sub --mode=confirm
bun $T report bench/records/scheduled/<name>.json --base=composed   # against the composition
bun $T size scheduled effect scheduled composed    # app1, app8 (effects), sub1, sub8
bun $T size scheduled lite-sub lite-scheduled lite-composed
```

`size` takes its entries from the first variant listed, so list one tier's variants at a time. Its
entries (size.ts) are N bindings, each a signal shown in a node and written by the node's click
handler: `app1`, `app8` in the column's main form (effects on stage1, subscriptions on lite) and `sub1`,
`sub8` as subscriptions; the scheduled forms use `requestAnimationFrame`, and a composition is written once
per app. mem counts bytes, which do not depend on the machine: on a cloud machine leave it out
(`--cases='^(?!mem)'`, bench/cloud/README.md "The cloud profile").

## First runs (2026-11-28)

A 2-vCPU cloud VM: node 26.13.1, Chrome for Testing 153.0.8010.12 through `CHROMIUM` (not
Playwright's pin: compare only with records of that build), tree accounting. `confirm`, 9 rounds
for stage1 (`subfn2000_k8` in a run of its own), 20 for lite; no cell unclean. The A/A twin's
geomean spread was 6.5–14% for stage1 and 6.7–17% for lite, so `*` held only for differences of
about 6–21% on geomeans and 6–37% per case. Ratios to `effect` (stage1) and `lite-sub` (lite):

| case                           | bun   | node  | chrome | chrome-maglev |
| ------------------------------ | ----- | ----- | ------ | ------------- |
| `scheduled` d1_k1              | 2.35* | 2.49* | 2.94*  | 1.63*         |
| `scheduled` d4_k8              | 0.86  | 0.50* | 0.63*  | 0.61*         |
| `scheduled` d16_k64            | 0.23* | 0.21* | 0.23*  | 0.17*         |
| `scheduled` d64_k64            | 0.09* | 0.11* | 0.08*  | 0.07*         |
| `scheduled` batch16_k64        | 1.65* | 0.79  | 1.00   | 0.99          |
| `scheduled` fn2000_k8          | 0.15* | 0.14* | 0.13*  | 0.13*         |
| `scheduled` fan256_k1          | 2.26* | 2.45* | 2.09*  | 2.07*         |
| `scheduled` sub_k1             | 2.25* | 1.85* | 2.11*  | 2.03*         |
| `scheduled` subfn2000_k8       | 0.13* | 0.11* | 0.11*  | 0.13*         |
| `scheduled` create_effect      | 1.75* | 1.59* | 1.14   | 1.51*         |
| `scheduled` geomean (20 cases) | 0.76* | 0.74* | 0.75*  | 0.67*         |
| `composed` geomean (20 cases)  | 1.03  | 1.02  | 1.04   | 1.14*         |
| `composed` create_sub          | 3.40* | 7.69* | 3.36*  | 3.66*         |
| `lite-scheduled` sub_k1        | 2.30* | 3.57* | 2.74*  | 2.85*         |
| `lite-scheduled` sub_k64       | 1.31* | 1.47* | 1.48*  | 1.21          |
| `lite-scheduled` subfan256_k1  | 2.76* | 5.99* | 6.48*  | 6.22*         |
| `lite-scheduled` subfn2000_k8  | 0.13* | 0.11* | 0.11*  | 0.13*         |
| `lite-composed` subfan256_k1   | 1.10  | 3.16* | 4.05*  | 2.63*         |

| mem, B per runner                                | bun             | node            | chrome          | chrome-maglev   |
| ------------------------------------------------ | --------------- | --------------- | --------------- | --------------- |
| effect / scheduled / composed effect             | 144 / 352 / 336 | 160 / 384 / 352 | 80 / 192 / 176  | 80 / 192 / 176  |
| subscription / scheduled / composed subscription | 224 / 368 / 448 | 264 / 384 / 520 | 132 / 192 / 260 | 132 / 192 / 260 |
| lite subscription / scheduled / composed         | 48 / 368 / 224  | 56 / 368 / 240  | 28 / 184 / 120  | 28 / 184 / 120  |

`size` (brotli, Bun then terser / swc, Δ vs the base): `scheduled` app1 +109 / +109 B, sub1 +85 /
+79 B; `composed` app1 +83 / +104 B; `lite-scheduled` sub1 +116 / +130 B; `lite-composed` +48 /
+54 B.

The suite's first smoke run found lite's `scheduledSub` walking every subscriber to its signal per
scheduler callback (`lite-scheduled` subfan256_k1 33.5× on bun); the lite rows above are after
that fix.
