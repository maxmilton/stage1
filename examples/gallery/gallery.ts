import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import project from "../../package.json";
import { catalogue, type Example } from "./catalogue.ts";

export const examplesDir = fileURLToPath(new URL("../", import.meta.url));
export const distDir = fileURLToPath(new URL("../dist/", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
const upstream = "https://github.com/maxmilton/stage1";

function git(...args: string[]): string {
  if (!Bun.which("git")) return "";
  // oxlint-disable-next-line node/no-sync -- local build provenance, from a short-lived command
  const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore" });
  return result.success ? result.stdout.toString().trim() : "";
}

interface BuildInfo {
  version: string;
  revision: string;
  description: string;
}

export function buildInfo(): BuildInfo {
  return {
    version: project.version,
    revision: git("rev-parse", "HEAD"),
    description: git("describe", "--always", "--dirty=-dev", "--broken") || "unknown revision",
  };
}

export interface Size {
  js: number;
  brotli: number;
  assets: number;
  initial: number;
  initialBrotli: number;
}

export interface Asset {
  blob: Blob;
  path: string;
  initial: boolean;
}

export async function bundle(example: Example, production: boolean): Promise<Asset[]> {
  if (example.nativeModules) {
    const { buildModules } = await import("../standalone-templates/build.ts");
    return buildModules(production);
  }
  const result = await Bun.build({
    entrypoints: [`${examplesDir}${example.slug}/index.html`],
    target: "browser",
    publicPath: "./",
    naming: {
      chunk: `./${example.slug}-[hash].[ext]`,
    },
    splitting: true,
    minify: production,
    metafile: true,
    sourcemap: production ? "linked" : "inline",
    define: { "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development") },
  });
  const initial = new Set(
    result.outputs.filter((asset) => asset.kind === "entry-point").map((asset) => asset.path),
  );
  const outputs = result.metafile?.outputs;
  if (!outputs) throw new Error("Bun did not emit the asset dependency graph");
  // Adding members while iterating visits their static imports too.
  for (const entry of initial) {
    for (const dependency of outputs[entry].imports) {
      if (dependency.kind !== "dynamic-import" && Object.hasOwn(outputs, dependency.path)) {
        initial.add(dependency.path);
      }
    }
  }
  return result.outputs.map((blob) => ({
    blob,
    path: blob.path.replace(/^\.\//u, ""),
    initial: initial.has(blob.path),
  }));
}

export async function measure(assets: readonly Asset[]): Promise<Size> {
  const size = { js: 0, brotli: 0, assets: 0, initial: 0, initialBrotli: 0 };
  const sources = await Promise.all(
    assets.map(async ({ blob, path, initial }) => ({
      initial,
      path,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    })),
  );
  for (const { bytes, path, initial } of sources) {
    size.assets += bytes.byteLength;
    const script = path.endsWith(".js") || path.endsWith(".mjs");
    // oxlint-disable-next-line eslint/no-continue -- lazy non-JavaScript files have no compressed metric
    if (!initial && !script) continue;
    // oxlint-disable-next-line node/no-sync -- keep quality-11 compression bounded to one asset at a time
    const brotli = brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length;
    if (script) {
      size.js += bytes.byteLength;
      size.brotli += brotli;
    }
    if (initial) {
      size.initial += bytes.byteLength;
      size.initialBrotli += brotli;
    }
  }
  return size;
}

function sourceLink(example: Example, build: BuildInfo): string {
  if (!build.revision) return "Source revision unavailable";
  return `<a href="${upstream}/tree/${build.revision}/examples/${example.slug}" aria-label="Source for ${Bun.escapeHTML(example.title)}">Source</a>`;
}

function metricsLabel(size: Size): string {
  return `${size.js.toLocaleString("en")} B JS (${size.brotli.toLocaleString("en")} B Brotli) · ${size.initial.toLocaleString("en")} B initial (${size.initialBrotli.toLocaleString("en")} B Brotli)`;
}

function label(example: Example): string {
  return `${example.tier}${example.experimental ? " · experimental API" : ""}`;
}

function stamp(build: BuildInfo): string {
  return `Stage1 ${Bun.escapeHTML(build.version)} · <code>${Bun.escapeHTML(build.description)}</code>`;
}

export function indexHtml(build: BuildInfo, sizes?: ReadonlyMap<string, Size>): string {
  const content = [...Map.groupBy(catalogue, (example) => example.group)]
    .map(
      ([group, examples]) =>
        `<section><h2>${Bun.escapeHTML(group)}</h2><ul>${examples
          .map((example) => {
            const size = sizes?.get(example.slug);
            const metrics = size ? ` · ${metricsLabel(size)}` : "";
            return `<li><h3><a href="./${example.slug}/">${Bun.escapeHTML(example.title)}</a></h3><p>${Bun.escapeHTML(example.description)}</p><small>${label(example)}${metrics} · ${sourceLink(example, build)}</small></li>`;
          })
          .join("")}</ul></section>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stage1 examples</title><style>
  body{font:1rem/1.5 system-ui,sans-serif;color-scheme:light dark;max-width:70rem;margin:2rem auto;padding:0 1rem}
  main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:1.5rem}
  ul{list-style:none;margin:0;padding:0}li{border-block-start:1px solid GrayText;padding:.75rem 0}
  h3,p{margin:0}footer{margin-block:2rem}
  </style></head><body><h1>Stage1 examples</h1><main>${content}</main><footer>${stamp(build)}${sizes ? "<p>Production sizes before gallery navigation. JS includes lazy chunks. Initial payload covers the HTML and its static local dependencies. Brotli quality 11 is summed per asset. External requests are excluded.</p>" : ""}</footer></body></html>`;
}

function adjacentLink(adjacent: Example, direction: "Previous" | "Next"): string {
  return `<a href="../${adjacent.slug}/">${direction}: ${Bun.escapeHTML(adjacent.title)}</a>`;
}

export async function withNavigation(
  html: Blob,
  example: Example,
  build: BuildInfo,
  size?: Size,
): Promise<Blob> {
  const position = catalogue.indexOf(example);
  const previous = position > 0 ? catalogue[position - 1] : undefined;
  const next = catalogue.at(position + 1);
  const navigation = `<nav aria-label="Stage1 examples" style="border-bottom:1px solid GrayText;padding-bottom:.75rem"><a href="../">All examples</a> · ${previous ? `${adjacentLink(previous, "Previous")} · ` : ""}${next ? `${adjacentLink(next, "Next")} · ` : ""}${sourceLink(example, build)}<br><small>${label(example)} · ${stamp(build)}${size ? ` · ${metricsLabel(size)}` : ""}</small></nav>`;
  const response = new HTMLRewriter()
    .on("body", {
      element(body) {
        body.prepend(navigation, { html: true });
      },
    })
    .transform(new Response(html));
  return new Blob([await response.text()], { type: "text/html;charset=utf-8" });
}
