# The collect suite

Measures the costs used by the path planner in `src/macro/paths.ts`. The `collect` column imports
the production `h` and `collect` from `src/runtime.ts`. Only `collect` is timed, on detached
clones. One operation is one call, including the result array. The suite needs a DOM and defaults
to Chrome, Chrome Maglev, Firefox and WebKit.

## Cases

All cases run in a single group (`walk`), after warming the collector on paths using every opcode.

| Cases                                              | What the walk does                                                                                                                      |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `reset_{16,40,64}`                                 | Repeated root resets, saving the root once                                                                                              |
| `{first,last,next,previous}_{new,seen}_{16,40,64}` | Descend a chain or cross a sibling list in one direction, saving the last node                                                          |
| `climb_{16,40,64}`, `climb_reset_{16,40,64}`       | Descend the same previsited chain, then climb back or reset to the root                                                                 |
| `mixed_{0…5}_{plan,head}_{new,seen}`               | Six templates, collecting the same refs using the compiler's plan or resetting to the root and entering each sibling list from its head |

Each sample builds fresh clones outside the timed region. A `new` clone's descendants have not
been accessed from JS; it is collected once. A `seen` clone has its route previsited, with every
visited wrapper held strongly reachable, and is collected repeatedly. This measures first and
subsequent traversal, not the browser's wrapper allocation in isolation. An independent DOM walk
checks the feature counts and the ref IDs before timing; the timed collector's returned IDs are
checked afterwards. The record includes each template, encoded path, feature counts and planner
costs. The host compiler generates the same paths for all columns, including with `--root`.

## Running

```sh
bun run bench list collect
bun run bench run collect --mode=smoke
bun run bench run collect --mode=confirm --rounds=9 --budget=20m --no-aa
bun bench/suites/collect/calibrate.ts bench/records/collect/<run>.json
```

Use `--no-aa` for absolute calibration; the independent rounds provide variability estimates.
The full run takes substantially longer than its timed samples because clone setup and GC are
outside the timer. Use the runner's quiet-machine checks and shared lock (see [bench/README.md](../../README.md)).

The calibration command takes the median time per call in each clean round, then derives:

- `COST_STEP`: slope of root-reset time against path length.
- `COST_NEW` and `COST_SEEN`: slope of each direction's time against path length, less
  `COST_STEP`, averaged across the four directions.
- `COST_UP`: slope of climb time minus the matched reset time, less `COST_STEP`.

Slopes use lengths 16 and 64, with the midpoint residual at 40 indicating departures from a
linear model. Reported costs are medians of round estimates, with their min–max range. Do not
add the fixed cost of allocating the ref array to the planner's move costs.

For mixed paths, compare the measured difference between the two routes with the predictions from
the fitted coefficients and the constants recorded by the planner. Both routes save identical
refs, so their fixed ref-array overhead is not part of the predicted difference. These comparisons
test the cost model, not the performance of a compiler reconfigured to use the new costs.

## Initial calibration (2026-12-03)

The external study that preceded this suite ran 57 cases on a Ryzen 7 7735HS with Playwright 1.65.1.
Twelve rounds yielded 12 clean rounds for each Chrome configuration and 10 for each other browser.
The original record is `bench/records/path-cost-study/confirm-20261203.json`; the same calibration
command accepts it. These are historical measurements, not a timed run of the cleaned-up suite.

| Engine                     | New (ns) | Seen (ns) | Up (ns) | Step (ns) |
| -------------------------- | -------: | --------: | ------: | --------: |
| Chrome 159.0.8154.6        |    54.47 |     11.34 |    6.65 |      2.16 |
| Chrome Maglev 159.0.8154.6 |    54.23 |     11.07 |    6.40 |      2.38 |
| Firefox 159.0              |    75.78 |     13.44 |    5.42 |      2.79 |
| WebKit 27.2                |   165.11 |     11.67 |    2.49 |      1.68 |

WebKit ran in the pinned Playwright container and has no forced GC between samples. Its first-visit
times were markedly nonlinear, especially for child walks, and are not a reliable universal
per-move estimate. Backward sibling revisits cost more than forward revisits on all four engines.
The proposed compromise (new 55, seen 11, up 6, step 2 ns) reduced mean absolute prediction error
on fresh mixed paths on all engines compared with the original constants (48, 20, 11, 2).
