# The lease suite

What stage1's shared lifetimes (`src/composables/lease.ts`, `src/composables/lease-scope.ts`) cost
against the designs weighed with them. Columns are `variants/*.ts` (variants/README.md has the
adapter contract):

| column       | design                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `lease`      | stage1's `lease` and `leaseScope` (the base)                                                   |
| `idempotent` | a lease returning an idempotent release per acquisition (a closure each), `leaseScope` over it |
| `direct`     | stage1's `lease`; `leaseScope` written out as one counter (what the composition costs)         |
| `noshare`    | no shared lifetime: each acquisition starts its own generation (a producer per consumer)       |

## Groups and cases

| group        | case              | ops (per sample)        | what one op is                                                                    |
| ------------ | ----------------- | ----------------------- | --------------------------------------------------------------------------------- |
| `hot`        | `acquire_running` | acquire + release pairs | `acquire()()` while another holder keeps the resource running (only counting)     |
|              | `cycle`           | acquire + release pairs | 0 → 1 → 0: a trivial start and its cleanup                                        |
|              | `cycle_1024`      | acquire + release pairs | the same over 1024 leases in turn (megamorphic start and cleanup calls)           |
| `consumer`   | `consumer_defer`  | consumers               | a scope with `defer(acquire())` and an effect, made and disposed                  |
|              | `consumer_scope`  | consumers               | the same with `scope(acquire)`                                                    |
|              | `concurrent256`   | consumers               | 256 consumers made, then disposed newest first (the first starts, the last stops) |
| `generation` | `generation`      | acquire + release pairs | 0 → 1 → 0 of a generation that makes a computed and an effect                     |
|              | `shared_m100`     | source writes           | one expensive computed per generation read by 100 consumers (`noshare`: 100)      |
| `mem`        | `mem_consumer`    | bytes per live consumer | 20 000 consumers held, after a full collection                                    |

Cases size at ~12 ms per sample on `lease`. `noshare` runs `shared_m100` 12–25× slower (a
computed per consumer), so its samples run long by design. Every bundle first calls `prelude.ts`,
the store suite's core state plus a scope disposed.

## Running

```sh
T=bench/tool/bench.ts
bun $T run lease --mode=smoke                     # harness check
bun $T plan lease --target=geo:2%
bun $T run lease --mode=confirm --rounds=9        # adds lease~aa itself
bun $T size lease lease direct idempotent noshare # Δ vs lease
```

`size` entries (size.ts): `base` (the core's signal, effect and scope exports), `lease` (`lease`
alone, no signals), `scope` (`base` + `leaseScope`) and `app` (a provider, a generation with a
computed and an effect, and a consumer view holding it with `defer(acquire())`). Each variant's
library is the text above its `// ── adapter ──` line.

## First runs (2026-11-28)

A 2-vCPU cloud VM through the cloud kit's setup: node 26.13.1, Chrome for Testing 153.0.8010.12
through `CHROMIUM` (not Playwright's pin: compare only with records of that build), tree accounting.
`confirm`, 9 rounds, 0 of 108 cells unclean; the A/A spread was 11–16% on the geomean, so `*` held
only for differences of about 16–23%. Ratios to `lease`:

| case                                          | bun             | node             | chrome          | chrome-maglev   |
| --------------------------------------------- | --------------- | ---------------- | --------------- | --------------- |
| `idempotent` acquire_running                  | 8.16*           | 8.20*            | 2.74*           | 5.66*           |
| `noshare` shared_m100                         | 22.0*           | 15.0*            | 12.0*           | 24.6*           |
| `noshare` consumer_defer                      | 2.66*           | 1.84*            | 3.29*           | 3.67*           |
| `direct` geomean                              | 0.99            | 0.98             | 0.93            | 0.94            |
| mem_consumer, B: lease / idempotent / noshare | 336 / 416 / 896 | 392 / 489 / 1051 | 197 / 245 / 526 | 197 / 245 / 525 |

`size` (brotli after terser): `lease` 105 B; `scope` 100 B over `base`; `direct` −9 B (−21 B after
swc).
