import { rolldown } from "rolldown";

console.time("prebuild");
await Bun.$`rm -rf dist`;
console.timeEnd("prebuild");

console.time("build:1");

// Use rolldown to generate compact ES2015 IIFE code
const bundle = await rolldown({
  input: "src/standalone/index.ts",
  platform: "browser",
  transform: {
    target: "es2015",
    define: {
      "Node.ELEMENT_NODE": "1",
      "NodeFilter.SHOW_ELEMENT": "1",
      "NodeFilter.SHOW_COMMENT": "128",
    },
  },
});
await bundle.write({
  file: "dist/standalone.js",
  format: "iife",
  name: "stage1",
  sourcemap: true,
  minify: { compress: { target: "es2015" } },
  generatedCode: { symbols: false },
  strict: false,
  intro: '"use strict";',
});
await bundle.close();

console.timeEnd("build:1");
console.time("build:2");

await Bun.build({
  entrypoints: ["src/standalone/index.ts"],
  outdir: "dist",
  naming: "[dir]/standalone.mjs",
  target: "browser",
  allowUnresolved: [],
  env: "disable",
  define: {
    "Node.ELEMENT_NODE": "1",
    "NodeFilter.SHOW_ELEMENT": "1",
    "NodeFilter.SHOW_COMMENT": "128",
    "process.env.NODE_ENV": '"production"',
  },
  minify: true,
  sourcemap: "linked",
});

await Bun.build({
  entrypoints: ["src/legacy/index.ts"],
  outdir: "dist/legacy",
  target: "browser",
  allowUnresolved: [],
  env: "disable",
  minify: true,
  sourcemap: "linked",
});

await Bun.build({
  entrypoints: ["src/macro.ts"],
  outdir: "dist",
  target: "bun",
  allowUnresolved: [],
  env: "disable",
  minify: true,
  sourcemap: "linked",
});

await Bun.build({
  entrypoints: [
    "src/legacy/reconcile/keyed.ts",
    "src/legacy/reconcile/non-keyed.ts",
    "src/legacy/reconcile/reuse-nodes.ts",
    "src/legacy/reconcile/reuse-lite.ts",
  ],
  outdir: "dist/legacy/reconcile",
  target: "browser",
  allowUnresolved: [],
  env: "disable",
  minify: true,
  sourcemap: "linked",
});

console.timeEnd("build:2");
console.time("dts");

// Mirror src/ so entry points and stage1/src/*.ts share each module's private symbols.
await Bun.$`bun -b tsc -p tsconfig.dts.json`;

// Reading a member of a declared `const enum` is an error under isolatedModules and
// verbatimModuleSyntax (TS2748). The source keeps it const (Bun inlines the members and emits the
// object only where code uses it), so the declarations name it a plain enum.
for (const path of new Bun.Glob("dist/**/*.d.ts").scanSync()) {
  const text = await Bun.file(path).text();
  // Keep the declaration map columns intact.
  if (text.includes("declare const enum")) {
    await Bun.write(path, text.replaceAll("declare const enum", "declare       enum"));
  }
}

console.timeEnd("dts");
