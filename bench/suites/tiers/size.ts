// The tiers suite's size entries (tool/size.ts runs Bun → terser and → swc → brotli 11): what an
// app ships for N bindings on the variant's tier, from the API every tier shares. Entries:
//   state        one signal read and written (signal, get, set)
//   sub1, sub8   N bindings: a signal shown in a node by a subscription, written by the node's
//                click handler, the subscription disposed by the returned teardown

// Bindings are numbered `i`, as the entries name their signals (s0, s1, …)
// oxlint-disable id-length

import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";

/** Variant -> [its tier's source, the package export apps import it as]. */
const PATHS: Record<string, [path: string, name: string]> = {
  full: ["src/signal.ts", "stage1"],
  semilite: ["src/semilite/signal.ts", "stage1/semilite"],
  lite: ["src/lite/signal.ts", "stage1/lite"],
  ultralite: ["src/ultralite/signal.ts", "stage1/ultralite"],
};

const view = (from: string, count: number): string =>
  [
    `import { dispose, get, set, signal, sub } from ${from};`,
    "export const view = (nodes) => {",
    ...Array.from({ length: count }, (_, i) => [
      `  const s${i} = signal(0);`,
      `  const h${i} = sub(s${i}, (value) => { nodes[${i}].textContent = value; });`,
      `  nodes[${i}].onclick = () => { set(s${i}, get(s${i}) + 1); };`,
    ]).flat(),
    `  return () => { ${Array.from({ length: count }, (_, i) => `dispose(h${i});`).join(" ")} };`,
    "};",
  ].join("\n");

export const sizeEntries = (variant: string): Promise<SizeSet> => {
  const tier = PATHS[variant] as [path: string, name: string] | undefined;
  if (tier === undefined)
    return Promise.reject(new Error(`No size entry for variant ${variant} (size.ts PATHS)`));
  const [path, name] = tier;
  const from = JSON.stringify(`${TREE}/${path}`);
  return Promise.resolve({
    files: {},
    entries: {
      state: [
        `import { get, set, signal } from ${from};`,
        "export const counter = () => { const s = signal(0); return () => set(s, get(s) + 1); };",
      ].join("\n"),
      sub1: view(from, 1),
      sub8: view(from, 8),
    },
    info: `${name} (${path})`,
  });
};
