import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import project from "../../package.json";
import { catalogue, type Example } from "./catalogue.ts";

export const examplesDir = fileURLToPath(new URL("../", import.meta.url));
export const distDir = fileURLToPath(new URL("../../dist/examples/", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
const upstream = "https://github.com/maxmilton/stage1";

function git(...args: string[]): string {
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
}

export interface Asset {
  blob: Blob;
  path: string;
}

export async function bundle(example: Example, production: boolean): Promise<Asset[]> {
  const directory = `${examplesDir}${example.slug}/`;
  if (example.nativeModules) {
    const { buildModules } = await import("../standalone-templates/build.ts");
    return buildModules(production);
  }
  const result = await Bun.build({
    entrypoints: [`${directory}index.html`],
    target: "browser",
    publicPath: "./",
    splitting: true,
    minify: production,
    sourcemap: production ? "none" : "inline",
    define: { "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development") },
  });
  return result.outputs.map((blob) => ({ blob, path: blob.path.replace(/^\.\//u, "") }));
}

export async function measure(assets: readonly Asset[]): Promise<Size> {
  const size = { js: 0, brotli: 0, assets: 0 };
  const scripts = [];
  for (const { blob, path } of assets) {
    size.assets += blob.size;
    if (path.endsWith(".js") || path.endsWith(".mjs")) scripts.push(blob.arrayBuffer());
  }
  for (const bytes of await Promise.all(scripts)) {
    size.js += bytes.byteLength;
    // oxlint-disable-next-line node/no-sync -- keep quality-11 compression bounded to one file at a time
    size.brotli += brotliCompressSync(new Uint8Array(bytes), {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length;
  }
  return size;
}

function escapeHtml(value: string): string {
  return Bun.escapeHTML(value);
}

function sourceUrl(example: Example, build: BuildInfo): string {
  return `${upstream}/tree/${build.revision || "examples-apps"}/examples/${example.slug}`;
}

function label(example: Example): string {
  return `${example.tier}${example.experimental ? " · experimental API" : ""}`;
}

function stamp(build: BuildInfo): string {
  return `Stage1 ${escapeHtml(build.version)} · <code>${escapeHtml(build.description)}</code>`;
}

export function indexHtml(build: BuildInfo, sizes?: ReadonlyMap<string, Size>): string {
  const groups = Map.groupBy(catalogue, (example) => example.group);
  const content = [...groups]
    .map(
      ([group, examples]) =>
        `<section><h2>${escapeHtml(group)}</h2><ul>${examples
          .map((example) => {
            const size = sizes?.get(example.slug);
            const metrics = size
              ? ` · ${size.js.toLocaleString("en")} B JS (${size.brotli.toLocaleString("en")} B Brotli) · ${size.assets.toLocaleString("en")} B total`
              : "";
            return `<li><h3><a href="./${example.slug}/">${escapeHtml(example.title)}</a></h3><p>${escapeHtml(example.description)}</p><small>${label(example)}${metrics}</small></li>`;
          })
          .join("")}</ul></section>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stage1 examples</title><style>
  body{font:1rem/1.5 system-ui,sans-serif;color-scheme:light dark;max-width:70rem;margin:2rem auto;padding:0 1rem}
  main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:1.5rem}
  ul{list-style:none;margin:0;padding:0}li{border-block-start:1px solid GrayText;padding:.75rem 0}
  h3,p{margin:0}footer{margin-block:2rem}
  </style></head><body><h1>Stage1 examples</h1><main>${content}</main><footer>${stamp(build)}${sizes ? "<p>Production outputs before gallery navigation. Brotli quality 11, summed per JS file. Total includes emitted HTML and other local assets. External requests are excluded.</p>" : ""}</footer></body></html>`;
}

function adjacentLink(adjacent: Example, direction: "Previous" | "Next"): string {
  return `<a href="../${adjacent.slug}/">${direction}: ${escapeHtml(adjacent.title)}</a>`;
}

export async function withNavigation(
  html: Blob,
  example: Example,
  build: BuildInfo,
): Promise<Blob> {
  const position = catalogue.indexOf(example);
  const previous = catalogue.at(position - 1 < 0 ? catalogue.length : position - 1);
  const next = catalogue.at(position + 1);
  const navigation = `<nav aria-label="Stage1 examples" style="border-bottom:1px solid GrayText;padding-bottom:.75rem"><a href="../">All examples</a> · ${previous ? `${adjacentLink(previous, "Previous")} · ` : ""}${next ? `${adjacentLink(next, "Next")} · ` : ""}<a href="${sourceUrl(example, build)}">Source</a><br><small>${label(example)} · ${stamp(build)}</small></nav>`;
  const response = new HTMLRewriter()
    .on("body", {
      element(body) {
        body.prepend(navigation, { html: true });
      },
    })
    .transform(new Response(html));
  return new Blob([await response.text()], { type: "text/html;charset=utf-8" });
}
