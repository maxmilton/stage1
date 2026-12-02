// `size`: the size pipeline over a suite's entries (suite.size): Bun.build (minify, browser,
// NODE_ENV "production", src/ resolved into the root tree) → terser and → swc with the options apps
// use (config.ts) → brotli 11. Judge by the second passes: what an app ships.
// Tables: brotli then minified bytes for Bun + terser and Bun + swc, Bun alone's brotli last; rows =
// variants as "value (Δ vs the first)", columns = entries.
//   bun bench/tool/bench.ts size <suite> [variant…] [--json=<file>] [--root=<tree>]

// oxlint-disable no-console no-await-in-loop -- a report command; builds run one at a time

import { brotli, bunBundle, minifierVersions, type Minify, secondPass } from "./bundle.ts";
import { SCRATCH } from "./config.ts";
import { columnProvenance } from "./env.ts";
import type { ColumnSources, Suite } from "./suite.ts";

/** [minified bytes, brotli bytes] per pipeline. */
type Sizes = Record<Minify, [number, number]>;

const delta = (value: number, from: number): string => {
  if (value === from) return "±0";
  return value > from ? `+${value - from}` : `${value - from}`;
};

export const size = async (
  suite: Suite,
  variants: string[],
  sources: ColumnSources,
  json: string | undefined,
): Promise<number> => {
  if (suite.size === undefined) throw new Error(`Suite ${suite.name} defines no sizes`);
  const columnSources = columnProvenance(sources);
  const sizes: Record<string, Record<string, Sizes>> = {};
  const codes: Record<string, Record<string, string>> = {};
  const infos: string[] = [];
  const sanity: string[] = [];
  let serial = 0;
  for (const label of variants) {
    const { variant, root, git: tree } = columnSources[label];
    const set = await suite.size.entries(variant);
    infos.push(`- ${label} (${variant} from ${root} ${tree.sha ?? "?"}): ${set.info}`);
    sizes[label] = {};
    for (const [entry, code] of Object.entries(set.entries)) {
      const path = `${SCRATCH}/.size-entry-${serial++}.js`;
      const bun = await bunBundle({ entry: path, files: { ...set.files, [path]: code }, root });
      const texts: Record<Minify, string> = {
        bun,
        terser: await secondPass(bun, "terser"),
        swc: await secondPass(bun, "swc"),
      };
      sizes[label][entry] = {
        bun: [Buffer.byteLength(texts.bun), brotli(texts.bun)],
        terser: [Buffer.byteLength(texts.terser), brotli(texts.terser)],
        swc: [Buffer.byteLength(texts.swc), brotli(texts.swc)],
      };
      (codes[entry] ??= {})[label] = code;
      const problem = suite.size.sanity?.(entry, variant, bun);
      if (problem !== undefined) sanity.push(problem);
    }
  }
  const [first] = variants;
  const entries = Object.keys(sizes[first]);
  const table = (pipe: Minify, index: 0 | 1): string[] => [
    "",
    `${index === 1 ? "brotli" : "minified"} bytes, Bun${pipe === "bun" ? "" : ` + ${pipe}`}; Δ vs ${first}`,
    "",
    `| variant | ${entries.join(" | ")} |`,
    `|---|${entries.map(() => "---:").join("|")}|`,
    ...variants.map((variant) => {
      const cells = entries.map((entry) => {
        const value = sizes[variant][entry][pipe][index];
        return variant === first
          ? String(value)
          : `${value} (${delta(value, sizes[first][entry][pipe][index])})`;
      });
      return `| ${variant} | ${cells.join(" | ")} |`;
    }),
  ];
  const tools = { bun: Bun.version, ...minifierVersions() };
  const tree = columnSources[first].git;
  console.log(
    [
      `${suite.name} sizes: bun ${tools.bun} · terser ${tools.terser} · swc ${tools.swc} · brotli q11 · NODE_ENV "production" · base root ${tree.dir} ${tree.sha ?? "?"}${tree.dirty ? ` +${tree.dirty} changed` : ""}`,
      ...infos,
      ...table("terser", 1),
      ...table("swc", 1),
      ...table("terser", 0),
      ...table("swc", 0),
      ...table("bun", 1),
      "",
      `Sanity: ${sanity.length === 0 ? "ok" : sanity.join("; ")}`,
    ].join("\n"),
  );
  if (json !== undefined)
    await Bun.write(
      json,
      JSON.stringify(
        {
          suite: suite.name,
          tools,
          root: tree,
          columnSources,
          variants,
          entries: codes,
          sizes,
          sanity,
        },
        null,
        1,
      ),
    );
  return sanity.length === 0 ? 0 : 1;
};
