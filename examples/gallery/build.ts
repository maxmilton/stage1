import { rm } from "node:fs/promises";
import { catalogue } from "./catalogue.ts";
import {
  buildInfo,
  bundle,
  distDir,
  indexHtml,
  measure,
  type Size,
  withNavigation,
} from "./gallery.ts";

const build = buildInfo();
const sizes = new Map<string, Size>();
await rm(distDir, { force: true, recursive: true });
for (const example of catalogue) {
  const assets = await bundle(example, true);
  sizes.set(example.slug, await measure(assets));
  for (const { blob, path } of assets) {
    const output = path === "index.html" ? await withNavigation(blob, example, build) : blob;
    await Bun.write(`${distDir}${example.slug}/${path}`, output);
  }
}
await Bun.write(`${distDir}index.html`, indexHtml(build, sizes));
await Bun.write(`${distDir}sizes.json`, `${JSON.stringify(Object.fromEntries(sizes), null, 2)}\n`);
console.info(`Built ${catalogue.length} examples in ${distDir}`);
