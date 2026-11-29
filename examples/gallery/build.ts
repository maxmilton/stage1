import { mkdtemp, rename, rm } from "node:fs/promises";
import { catalogue } from "./catalogue.ts";
import {
  buildInfo,
  bundle,
  distDir,
  examplesDir,
  indexHtml,
  measure,
  type Size,
  withNavigation,
} from "./gallery.ts";

const paths = new Set(
  await Array.fromAsync(new Bun.Glob("*/package.json").scan({ cwd: examplesDir })),
);
for (const { slug } of catalogue) {
  if (!/^[a-z0-9-]+$/u.test(slug) || !paths.delete(`${slug}/package.json`)) {
    throw new Error(`Duplicate or missing app directory: ${slug}`);
  }
}
if (paths.size > 0) throw new Error(`Apps missing from the catalogue: ${[...paths].join(", ")}`);

const build = buildInfo();
const sizes = new Map<string, Size>();
const staging = await mkdtemp(`${examplesDir}.examples-`);
try {
  for (const example of catalogue) {
    const assets = await bundle(example, true);
    const size = await measure(assets);
    sizes.set(example.slug, size);
    for (const { blob, path } of assets) {
      const output =
        path === "index.html" ? await withNavigation(blob, example, build, size) : blob;
      await Bun.write(`${staging}/${example.slug}/${path}`, output);
    }
  }
  await Bun.write(`${staging}/index.html`, indexHtml(build, sizes));
  await Bun.write(
    `${staging}/sizes.json`,
    `${JSON.stringify(Object.fromEntries(sizes), null, 2)}\n`,
  );
  await rm(distDir, { force: true, recursive: true });
  await rename(staging, distDir);
} finally {
  await rm(staging, { force: true, recursive: true });
}
console.info(`Built ${catalogue.length} examples in ${distDir}`);
