// Bundling shared by `run` and `size`: Bun.build (minify, browser, NODE_ENV "production") with every
// stage1 `src/` import redirected into one tree (`root`), then the second pass apps run
// (terser or swc, config.ts), brotli sizes and short hashes.

// oxlint-disable node/no-sync -- small one-shot reads at bundle time

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import type { BunPlugin } from "bun";
import { BROTLI_QUALITY, SWC, SWC_OPTIONS, TERSER, TERSER_OPTIONS } from "./config.ts";

export type Minify = "bun" | "terser" | "swc";
export const MINIFY: readonly Minify[] = ["bun", "terser", "swc"];

type MinifyFn = (code: string, options: object) => Promise<{ code?: string }>;
const minifier = async (path: string): Promise<MinifyFn> => {
  if (!existsSync(path)) throw new Error(`Minifier missing: ${path} (config.ts TERSER/SWC)`);
  // Bun caches the module after the first import
  const module = (await import(path)) as { minify: MinifyFn };
  return module.minify;
};

/** The second pass of `pipeline` over Bun's minified output. */
export const secondPass = async (code: string, pipeline: Minify): Promise<string> => {
  if (pipeline === "bun") return code;
  const minify = await minifier(pipeline === "terser" ? TERSER : SWC);
  const out = await minify(code, pipeline === "terser" ? TERSER_OPTIONS : SWC_OPTIONS);
  return out.code ?? "";
};

const versionOf = (main: string): string => {
  try {
    const pkg = JSON.parse(readFileSync(`${dirname(main)}/package.json`, "utf8")) as {
      version: string;
    };
    return pkg.version;
  } catch {
    return "missing";
  }
};
export const minifierVersions = (): { terser: string; swc: string } => ({
  terser: versionOf(TERSER),
  swc: versionOf(SWC),
});

export const brotli = (text: string): number =>
  brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } }).length;
export const sha = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

const isTree = new Map<string, boolean>();
/** Whether `dir` is a stage1 tree (its package.json names stage1). */
const stage1Tree = (dir: string): boolean => {
  let known = isTree.get(dir);
  if (known === undefined) {
    try {
      known =
        (JSON.parse(readFileSync(`${dir}/package.json`, "utf8")) as { name?: string }).name
        === "stage1";
    } catch {
      known = false;
    }
    isTree.set(dir, known);
  }
  return known;
};

/**
 * Every import that resolves into some stage1 tree's `src/` (this tree's, a variant's own
 * worktree's) resolves into `root`'s `src/` instead, so a bundle holds one copy of the library: the
 * one under test. That covers relative paths and the package's own name (`stage1/src/…`, how the
 * suites import it, at any depth). Verified on Bun 1.4.4 (an undefined result falls through to
 * Bun's resolver).
 */
export const rootPlugin = (dir: string): BunPlugin => {
  const root = resolve(dir);
  return {
    name: "stage1-root",
    setup(build) {
      // null: Bun's own resolution
      build.onResolve({ filter: /\/src\//u }, ({ path, importer }) => {
        if (path.startsWith("stage1/src/")) return { path: path.replace("stage1/", `${root}/`) };
        const target = resolve(dirname(importer), path);
        for (
          let at = target.lastIndexOf("/src/");
          at > 0;
          at = target.lastIndexOf("/src/", at - 1)
        ) {
          const tree = target.slice(0, at);
          if (stage1Tree(tree))
            return tree === root ? null : { path: `${root}${target.slice(at)}` };
        }
        return null;
      });
    },
  };
};

export interface BundleInput {
  /** The entry's path (real or a key of `files`). */
  entry: string;
  /** Virtual files (Bun.build `files`). */
  files?: Record<string, string>;
  root: string;
  define?: Record<string, string>;
}

const build = async (
  { entry, files, root, define }: BundleInput,
  sourcemap: boolean,
): Promise<Bun.BuildOutput> => {
  const built = await Bun.build({
    entrypoints: [entry],
    ...(files !== undefined && { files }),
    target: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"', ...define },
    plugins: [rootPlugin(root)],
    ...(sourcemap && { sourcemap: "external" }),
  });
  if (!built.success) {
    throw new AggregateError(
      built.logs,
      `Build failed: ${entry}: ${built.logs.map((log) => log.message).join("; ")}`,
    );
  }
  return built;
};

/** Bun's minified bundle of `input`. */
export const bunBundle = async (input: BundleInput): Promise<string> => {
  const { outputs } = await build(input, false);
  return outputs[0].text();
};

/**
 * bunBundle's code and its source map (diag). Bun appends a `//# debugId` comment when it writes a
 * map: dropped, so the code is bunBundle's (diag checks that it is).
 */
export const bunBundleMapped = async (
  input: BundleInput,
): Promise<{ code: string; map: string }> => {
  const { outputs } = await build(input, true);
  const map = outputs.find((output) => output.kind === "sourcemap");
  if (map === undefined) throw new Error(`Bun wrote no source map for ${input.entry}`);
  const text = await outputs[0].text();
  const code = text.replace(/\n\/\/# debugId=\w+\n?$/u, "");
  return { code, map: await map.text() };
};

/** secondPass's code and its source map back to Bun's output (none for "bun"). */
export const secondPassMapped = async (
  code: string,
  pipeline: Minify,
): Promise<{ code: string; map?: string }> => {
  if (pipeline === "bun") return { code };
  const minify = await minifier(pipeline === "terser" ? TERSER : SWC);
  const options = pipeline === "terser" ? TERSER_OPTIONS : SWC_OPTIONS;
  const out = (await minify(code, { ...options, sourceMap: true })) as {
    code?: string;
    map?: unknown;
  };
  if (out.map === undefined) throw new Error(`${pipeline} wrote no source map`);
  return {
    code: out.code ?? "",
    map: typeof out.map === "string" ? out.map : JSON.stringify(out.map),
  };
};
