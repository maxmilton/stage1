# CTV benchmark kit

Run the `collect` suite on historical Chromium engines and a matched modern Chrome control.
Connected-TV (CTV) applications often run on engine versions much older than desktop browsers.
The TV model year, rather than the year Chrome was released, is the useful reference.

| TV model year | Samsung Tizen Chromium | LG webOS Chromium |
| ------------- | ---------------------: | ----------------: |
| 2020          |                     69 |                68 |
| 2021          |                     76 |                79 |
| 2022          |                     85 |                87 |
| 2023          |                     94 |                94 |
| 2024          |                    108 |               108 |

See the [Samsung web engine specification](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)
and [LG web engine specification](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine).
M69 and M94 bracket the 2020 and 2023 generations. The kit uses upstream Linux x64 Chromium, not
the TV vendors' builds or ARM hardware. Compare engine behaviour on the same host; do not interpret
these results as timings on an actual TV.

## Provision

Install the root and bench dependencies as in [bench/README.md](../README.md). The kit requires Linux
x64, Bun, rootless Podman, a systemd user manager, curl and unzip. Install the current Playwright
Chromium and pull the matching local Playwright image if they are missing. For example, with the
1.65.1 client used in the initial study:

```sh
bun playwright install --no-shell chromium
podman pull mcr.microsoft.com/playwright:v1.65.1-resolute
bun bench/ctv/setup.ts
```

The setup command verifies each cached archive rather than redownloading it. It resumes incomplete
downloads and publishes a ZIP only after its SHA-256 matches the pin in [config.ts](config.ts).
If a checksum fails, inspect or remove the invalid file and retry setup; it is never used to run a
browser. The cache is `bench/.browsers/ctv/` on disk, ignored by Git. Extracted builds are generated
in a temporary directory per run and discarded on normal exit. Keep the archives: the continuous
build archive may drop historical snapshots, and the initial downloads took several minutes.
The image is resolved to its full local ID and is never pulled by the timed runner.

The original official [Chromium snapshots](https://www.chromium.org/getting-involved/download-chromium/)
are:

| Engine | Snapshot revision | Actual version |
| ------ | ----------------: | -------------- |
| M69    |            571375 | 69.0.3477.0    |
| M94    |            907409 | 94.0.4595.0    |

Revision 907428 (Playwright 1.14's M94 pin) returned 404 in the continuous build archive; 907409
was available and reported the same browser version. These snapshots are not the exact patched
versions of Chrome shipped to consumers.

## Run and analyse

From the repository root:

```sh
bun bench/ctv/run.ts collect --mode=smoke
bun bench/ctv/run.ts collect --mode=confirm
# Narrow the engine set if the full comparison cannot fit its budget.
bun bench/ctv/run.ts collect --mode=confirm --engines=69,94

record=bench/records/collect/ctv-confirm-20261203T113719.json
bun bench/suites/collect/calibrate.ts "$record"
```

The standalone runner starts a fresh container and browser for each cell. It uses the same
`collect` suite, production imports, minifier, warmup, sample counts, correctness checks and
record schema as the main runner. It currently supports only this workload. One artifact bundle
is used for every browser. There is no per-engine transpilation or CPU throttle.

Smoke runs **one full-size round**, including three warmups and seven measured samples.
Confirmation targets nine clean rounds per engine, at most 17 attempted rounds and 20 minutes.
This is an absolute cost calibration, not a comparison of variants; there is no A/A column.
The runner checks idle before taking the shared benchmark lock, checks again inside its systemd
scope (6 GiB, no swap), and measures load using the main tool's accounting helpers. If the machine
is no longer quiet before a cell, it stops and releases the lock. Cells over the clean threshold
stay in the raw record but are masked from analysis. A run short of the requested clean cells
exits nonzero. Keep other CPU-intensive work off the machine until it exits.

Records are written under `bench/records/collect/`, including partial runs. The adjacent hidden
`.<run>-artifacts/` directory holds the exact bundle, generated pages, container helper and gate
logs. The calibration script accepts complete, non-smoke CTV records without modification.
Use the modern control from the same CTV run for cross-generation comparisons, rather than
comparing absolute values from a different host or runner.

## Why a separate browser driver?

The normal Chromium runner targets the current Playwright protocol and validates modern V8 flags
and tier natives. Those checks are not meaningful on versions predating Maglev and Turbolev.
Passing an old executable through `CHROMIUM=` does not make it a supported modern engine.

Instead the kit serves the bundled script over HTTP to localhost **inside** the container. An
old-compatible classic-script head defines `globalThis` for M69 and supplies the bench globals.
The result is posted after timing via an XHR to that same local server. This avoids both dependence
on modern CDP commands and old `--dump-dom` navigation/serialization behaviour. No additional
browser APIs are polyfilled. A workload using unsupported language syntax or APIs fails rather
than silently timing a different implementation.

The gate verifies the full executable version as well as the page's major version (modern user
agents hide patch versions), exposed GC, a positive measured clock quantum, and optimizer
activity after 40 bursts of calls with event-loop yields. The historical native status bit 16
was observed set on M69 and M94 (status 49); M69 also emitted a TurboFan optimization trace. On the
modern control the gate checks `%ActiveTierIsTurbofan` and launches with `--no-turbolev`.
Natives and optimization tracing are diagnostic only, not passed to timed browsers.

M69 exposes a 100 µs clock step; M94 and the modern Chrome control expose 5 µs with the
cross-origin isolation headers. Shortened smoke samples rounded to zero on M69. Keeping full
samples preserves the workload without changing its population or allocating substantially more
DOM to compensate for timer precision. The shortest historical M69 median sample was about
1.5 ms (15 ticks), so the absolute slope estimates have coarser resolution.

## Isolation

On the measurement host M69's native-sandbox launch stalled before returning results, both
headless and on a disposable X display. Fontconfig warnings and lost GPU-context messages were
observed, but did not establish the underlying cause. Disabling the browser sandbox **on the
host** would be an inappropriate workaround.

The verified solution is a rootless Podman container with no external network, read-only rootfs,
no capabilities, no new privileges, and a disposable tmpfs profile. Only the browser files,
benchmark artifact directory and Bun binary are mounted read-only; no host home or credentials
are mounted. The browser's internal sandbox is disabled only inside this isolated container.
All three engines use this environment to avoid comparing a legacy container with a modern
native browser. Containers are labelled with the benchmark owner's identity for leftover
cleanup. Do not run these unpatched historical binaries against untrusted content.

## Historical results

The [collect suite's CTV results](../suites/collect/README.md#ctv-calibration-2026-12-03) use
the original experimental driver. The successful measurement and its preserved artifacts are
`bench/records/collect/ctv-confirm-20261203T113719.json` and
`bench/records/collect/.ctv-confirm-20261203T113719-artifacts/`. The latter includes the exact
bundle, driver and launch diagnostics, with a SHA-256 manifest. The cleaned-up kit is a successor,
not a new nine-round measurement.
