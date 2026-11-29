import { expect, test } from "bun:test";
import { catalogue } from "./catalogue.ts";
import { bundle, examplesDir, measure } from "./gallery.ts";

test("every standalone package appears once in the gallery", async () => {
  const packages = await Array.fromAsync(new Bun.Glob("*/package.json").scan({ cwd: examplesDir }));
  expect(catalogue.map(({ slug }) => `${slug}/package.json`).toSorted()).toEqual(
    packages.toSorted(),
  );
  expect(new Set(catalogue.map(({ slug }) => slug)).size).toBe(catalogue.length);
});

test("payload metrics count UTF-8 bytes and exclude lazy chunks only from initial payload", async () => {
  const app = catalogue.find(({ slug }) => slug === "islands");
  if (!app) throw new Error("Islands example is missing");
  const assets = await bundle(app, true);
  const size = await measure(assets);
  const lazy = assets.filter(({ initial }) => !initial);
  expect(lazy).toHaveLength(1);
  expect(lazy[0].path).toMatch(/\.js$/u);
  expect(size.assets - size.initial).toBe(lazy[0].blob.size);
  expect(size.js).toBe(
    assets.filter(({ path }) => path.endsWith(".js")).reduce((sum, { blob }) => sum + blob.size, 0),
  );
  expect(size.initialBrotli).toBeGreaterThan(0);
  const unicode = await measure([{ path: "index.html", blob: new Blob(["é"]), initial: true }]);
  expect(unicode.initial).toBe(2);
});
