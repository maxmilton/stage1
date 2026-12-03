// Calibration times the production collector on detached clones; no parsing or cloning is timed.
// oxlint-disable id-length -- short loop indices and encoded path names

import { collect, h } from "stage1/src/runtime.ts";
import { measure, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import { type Case, encode, previsited, walk } from "./fixtures.ts";

export function run(cases: Case[]): Row[] {
  const rows: Row[] = [];
  // Use a common, mixed-opcode collector call site; train on real DOM before timing.
  const warmRoot = h("<div><div><b></b><span></span></div><i></i></div>");
  // Valid paths covering every opcode, including reset.
  const paths = ["22", "24", "223", "220", "45", "221", "245"].map((steps) => encode(steps));
  for (let i = 0; i < 30_000; i++) bench.benchSink = collect(warmRoot, paths[i % paths.length]);
  for (const c of cases) {
    const template = h(c.html);
    const oracle = walk(template, c.p);
    const ids = oracle.refs.map((node) => (node as Element).id);
    if (ids.join(",") !== c.expected.join(","))
      throw new Error(`${c.name}: ${ids.join(",")} != ${c.expected.join(",")}`);
    const features = c.warm ? previsited(oracle.features) : oracle.features;
    if (features.join(",") !== c.features.join(",")) throw new Error(`${c.name}: feature mismatch`);
    // Clone setup, wrapper retention and output validation are outside timed samples.
    const count = n(c.count);
    const { repeats } = c;
    let roots: Node[] = [];
    // oxlint-disable-next-line unicorn/no-new-array -- slots for the return values
    const out = new Array<Node[]>(count);
    const samples = measure(
      () => {
        for (let r = 0; r < repeats; r++)
          for (let i = 0; i < count; i++) out[i] = collect(roots[i], c.p);
      },
      () => {
        // Release results from the previous sample. None of these empty arrays is mutated.
        // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type
        out.fill([]);
        roots = Array.from({ length: count }, () => template.cloneNode(true));
        // Only previsit the warm fixtures. Keep their exact wrappers strongly reachable.
        bench.benchSink = c.warm ? roots.map((root) => walk(root, c.p).seen) : [];
      },
      () => {
        for (let i = 0; i < count; i++) {
          const refs = out[i];
          if (
            refs.length !== c.expected.length
            || refs.some((node, j) => (node as Element).id !== c.expected[j])
          )
            throw new Error(`${c.name}: bad ref`);
        }
        bench.benchSink = out;
        roots = [];
      },
    );
    rows.push([c.name, count * repeats, samples]);
  }
  return rows;
}
