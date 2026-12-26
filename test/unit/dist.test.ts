import { describe, expect, test } from "bun:test";
import pkg from "../../package.json" with { type: "json" };

// Run `bun run build` before tests that read dist/.
describe("dist files", () => {
  // TODO: Remove the MIME type checks? Bun infers them from the file extension, not the data.
  // Unknown types (e.g. symlinks, which Bun.file() doesn't follow) report application/octet-stream.

  const distFiles: [filename: string, type: string, minBytes?: number, maxBytes?: number][] = [
    ["legacy/reconcile/keyed.d.ts", "text/javascript;charset=utf-8"],
    ["legacy/reconcile/keyed.d.ts.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/keyed.js", "text/javascript;charset=utf-8", 2000, 3500],
    ["legacy/reconcile/keyed.js.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/non-keyed.d.ts", "text/javascript;charset=utf-8"],
    ["legacy/reconcile/non-keyed.d.ts.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/non-keyed.js", "text/javascript;charset=utf-8", 2000, 3500],
    ["legacy/reconcile/non-keyed.js.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/reuse-nodes.d.ts", "text/javascript;charset=utf-8"],
    ["legacy/reconcile/reuse-nodes.d.ts.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/reuse-nodes.js", "text/javascript;charset=utf-8", 500, 1000],
    ["legacy/reconcile/reuse-nodes.js.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/reuse-lite.d.ts", "text/javascript;charset=utf-8"],
    ["legacy/reconcile/reuse-lite.d.ts.map", "application/json;charset=utf-8"],
    ["legacy/reconcile/reuse-lite.js", "text/javascript;charset=utf-8", 250, 400],
    ["legacy/reconcile/reuse-lite.js.map", "application/json;charset=utf-8"],
    ["legacy/index.d.ts", "text/javascript;charset=utf-8"],
    ["legacy/index.d.ts.map", "application/json;charset=utf-8"],
    ["legacy/index.js", "text/javascript;charset=utf-8", 1000, 1500],
    ["legacy/index.js.map", "application/json;charset=utf-8"],
    ["index.d.ts", "text/javascript;charset=utf-8"],
    ["index.d.ts.map", "application/json;charset=utf-8"],
    ["lease.d.ts", "text/javascript;charset=utf-8"],
    ["lease.d.ts.map", "application/json;charset=utf-8"],
    ["lite.d.ts", "text/javascript;charset=utf-8"],
    ["lite.d.ts.map", "application/json;charset=utf-8"],
    ["macro.d.ts", "text/javascript;charset=utf-8"],
    ["macro.d.ts.map", "application/json;charset=utf-8"],
    // Looser ceiling: macro.js runs in Bun at build time and never ships to a browser.
    ["macro.js", "text/javascript;charset=utf-8", 1000, 12_000],
    ["macro.js.map", "application/json;charset=utf-8"],
    ["reconcile.d.ts", "text/javascript;charset=utf-8"],
    ["reconcile.d.ts.map", "application/json;charset=utf-8"],
    ["refs.d.ts", "text/javascript;charset=utf-8"],
    ["refs.d.ts.map", "application/json;charset=utf-8"],
    ["semilite.d.ts", "text/javascript;charset=utf-8"],
    ["semilite.d.ts.map", "application/json;charset=utf-8"],
    ["standalone.d.ts", "text/javascript;charset=utf-8"],
    ["standalone.d.ts.map", "application/json;charset=utf-8"],
    ["standalone.js", "text/javascript;charset=utf-8", 1000, 1500],
    ["standalone.js.map", "application/json;charset=utf-8"],
    ["standalone.mjs", "text/javascript;charset=utf-8", 1000, 1500],
    ["standalone.mjs.map", "application/json;charset=utf-8"],
    ["transaction.d.ts", "text/javascript;charset=utf-8"],
    ["transaction.d.ts.map", "application/json;charset=utf-8"],
    ["types.d.ts", "text/javascript;charset=utf-8"],
    ["types.d.ts.map", "application/json;charset=utf-8"],
    ["ultralite.d.ts", "text/javascript;charset=utf-8"],
    ["ultralite.d.ts.map", "application/json;charset=utf-8"],
    ["utils.d.ts", "text/javascript;charset=utf-8"],
    ["utils.d.ts.map", "application/json;charset=utf-8"],
  ];

  describe.each(distFiles)("%s", (filename, type, minBytes, maxBytes) => {
    const file = Bun.file(`dist/${filename}`);

    test("exists with content", async () => {
      expect.assertions(2);
      await expect(file.exists()).resolves.toBeTrue();
      expect(file.size).toBeGreaterThan(0);
    });

    test("has the expected MIME type", () => {
      expect.assertions(1);
      expect(file.type).toBe(type);
    });

    if (typeof minBytes === "number" && typeof maxBytes === "number") {
      test("is within expected file size limits", () => {
        expect.assertions(2);
        expect(file.size).toBeGreaterThan(minBytes);
        expect(file.size).toBeLessThan(maxBytes);
      });
    }
  });

  test("contains no extra files", () => {
    expect.assertions(1);
    const expectedFiles = new Set(distFiles.map(([filename]) => filename));
    const actualFiles = new Set(new Bun.Glob("**").scanSync({ cwd: "dist", dot: true }));
    expect(actualFiles.difference(expectedFiles)).toBeEmpty();
  });
});

// stage1, stage1/semilite, stage1/lite and stage1/ultralite ship as source; the app's Bun build
// decides whether the dev checks stay. Note: this is with all exports, but real apps would likely
// only use a subset.
describe.each([
  ["src/index.ts", 7500, 10_000],
  ["src/semilite/index.ts", 4500, 5600],
  ["src/lite/index.ts", 2500, 3500],
  ["src/ultralite/index.ts", 1600, 1900],
])("%s", (entry, minBytes, maxBytes) => {
  // Explicit define: it picks the mode; without one, Bun.build is always a production build.
  const bundle = async (nodeEnv: string) => {
    const result = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    });
    return result.outputs[0].text();
  };

  // Dev checks throw "stage1: …" errors or log to the console; a production build drops them all.
  test("a production build has no dev checks", async () => {
    expect.assertions(1);
    expect(await bundle("production")).not.toMatch(/console\.|stage1: /u);
  });

  // Guards the test above: the pattern finds the dev checks when they are there.
  test("a development build has the dev checks", async () => {
    expect.assertions(1);
    expect(await bundle("development")).toMatch(/console\.|stage1: /u);
  });

  test("a production build is within expected size limits", async () => {
    expect.assertions(2);
    const code = await bundle("production");
    expect(code.length).toBeGreaterThan(minBytes);
    expect(code.length).toBeLessThan(maxBytes);
  });
});

// Symbol descriptions are for debugging only; production code has no use for their bytes.
describe("symbols", () => {
  /** Distinct symbol-creating calls in built code, arguments included. */
  const symbolCalls = (code: string) =>
    new Set(Array.from(code.matchAll(/\bSymbol(?:\.for)?\([^)]*\)/gu), ([call]) => call));

  test.each(["standalone.js", "standalone.mjs", "legacy/index.js"])(
    "dist/%s has only unnamed symbols",
    async (filename) => {
      expect.assertions(1);
      const code = await Bun.file(`dist/${filename}`).text();
      expect(symbolCalls(code)).toEqual(new Set(["Symbol()"]));
    },
  );

  // stage1/standalone also ships as source, under the "bun" condition.
  describe.each([
    "src/index.ts",
    "src/semilite/index.ts",
    "src/lite/index.ts",
    "src/ultralite/index.ts",
    "src/standalone/index.ts",
  ])("%s", (entry) => {
    const bundle = async (nodeEnv: string) => {
      const result = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        minify: true,
        define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
      });
      return result.outputs[0].text();
    };

    test("a production build has only unnamed symbols", async () => {
      expect.assertions(1);
      expect(symbolCalls(await bundle("production"))).toEqual(new Set(["Symbol()"]));
    });

    test("a development build has only named symbols", async () => {
      expect.assertions(2);
      const calls = [...symbolCalls(await bundle("development"))];
      expect(calls).not.toBeEmpty();
      expect(calls).not.toContain("Symbol()");
    });
  });
});

// An app's bundle holds only what it imports: the same bytes through an entry as from the module
// that defines the imports. Fails if package.json's "sideEffects": false goes (other modules' top-level
// code then rides along).
describe.each([
  ["src/index.ts", "src/signal.ts", "computed, effect, get, set, signal"],
  ["src/index.ts", "src/composables/lease.ts", "lease"],
  ["src/index.ts", "src/composables/transaction.ts", "transaction"],
  ["src/index.ts", "src/composables/transact.ts", "transact"],
  ["src/semilite/index.ts", "src/semilite/signal.ts", "computed, effect, get, set, signal"],
  ["src/semilite/index.ts", "src/composables/lease.ts", "lease"],
  ["src/semilite/index.ts", "src/semilite/composables/transaction.ts", "transaction"],
  ["src/lite/index.ts", "src/composables/lease.ts", "lease"],
  ["src/lite/index.ts", "src/lite/composables/transaction.ts", "transaction"],
  ["src/ultralite/index.ts", "src/composables/lease.ts", "lease"],
])("%s, importing what %s defines", (entry, module, names) => {
  const bundle = async (from: string, nodeEnv: string) => {
    const file = JSON.stringify(Bun.resolveSync(`./${from}`, process.cwd()));
    const result = await Bun.build({
      entrypoints: ["/app.ts"],
      files: { "/app.ts": `import { ${names} } from ${file};\nglobalThis.app = { ${names} };` },
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    });
    return result.outputs[0].text();
  };

  test.each(["production", "development"])("bundles the same bytes in %s", async (nodeEnv) => {
    expect.assertions(1);
    expect(await bundle(entry, nodeEnv)).toBe(await bundle(module, nodeEnv));
  });
});

describe("src/composables/lease.ts", () => {
  const bundle = async (nodeEnv: string) => {
    const result = await Bun.build({
      entrypoints: ["src/composables/lease.ts"],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    });
    return result.outputs[0].text();
  };

  test("a production build has no dev checks", async () => {
    expect.assertions(1);
    expect(await bundle("production")).not.toMatch(/stage1: /u);
  });

  test("a development build has the dev checks", async () => {
    expect.assertions(1);
    expect(await bundle("development")).toMatch(/stage1: /u);
  });

  // No signal core: a few dozen bytes past the counter itself
  test("a production build is within expected size limits", async () => {
    expect.assertions(2);
    const code = await bundle("production");
    expect(code.length).toBeGreaterThan(100);
    expect(code.length).toBeLessThan(200);
  });
});

// Characterization (Bun 1.5.0), behind the README's advice: a build is a production build unless
// development is asked for, whatever NODE_ENV says
// (https://bun.sh/blog/bun-v1.5#bun-build-defaults-to-production).
describe("bun build", () => {
  const build = (flags: readonly string[], nodeEnv?: string) => {
    // oxlint-disable-next-line node/no-process-env
    const { NODE_ENV: _inherited, ...env } = process.env;
    return Bun.spawnSync(
      [process.execPath, "build", "src/index.ts", "--target=browser", ...flags],
      { env: nodeEnv === undefined ? env : { ...env, NODE_ENV: nodeEnv } },
    );
  };

  test("--production drops the dev checks when NODE_ENV is unset", () => {
    expect.assertions(2);
    const result = build(["--production"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).not.toMatch(/console\.|stage1: /u);
  });

  test.each([{ flags: [] }, { flags: ["--production"] }])(
    "with flags $flags drops the dev checks despite an inherited NODE_ENV=development",
    ({ flags }) => {
      expect.assertions(2);
      const result = build(flags, "development");
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString()).not.toMatch(/console\.|stage1: /u);
    },
  );

  test("--development keeps the dev checks", () => {
    expect.assertions(2);
    const result = build(["--development"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toMatch(/console\.|stage1: /u);
  });
});

// Characterization (Bun 1.5.0), as for "bun build" above
describe("Bun.build without define", () => {
  const bundle = async (options: { development?: boolean }) => {
    const result = await Bun.build({
      entrypoints: ["src/index.ts"],
      target: "browser",
      ...options,
    });
    return result.outputs[0].text();
  };

  test("drops the dev checks by default", async () => {
    expect.assertions(1);
    expect(await bundle({})).not.toMatch(/console\.|stage1: /u);
  });

  test("keeps the dev checks with development: true", async () => {
    expect.assertions(1);
    expect(await bundle({ development: true })).toMatch(/console\.|stage1: /u);
  });
});

describe("package.json", () => {
  const file = Bun.file("package.json");

  test("exists with correct MIME type", async () => {
    expect.assertions(2);
    await expect(file.exists()).resolves.toBeTrue();
    expect(file.type).toBe("application/json;charset=utf-8");
  });

  test("contains valid JSON", async () => {
    expect.assertions(1);
    const text = await file.text();
    expect(JSON.parse(text)).toBePlainObject();
  });

  test('has "module" type', () => {
    expect.assertions(1);
    expect(pkg.type).toBe("module");
  });

  test("contains the expected exports keys", () => {
    expect.assertions(1);
    expect(pkg.exports).toContainAllKeys([
      ".",
      "./lite",
      "./semilite",
      "./ultralite",
      "./macro",
      "./standalone",
      "./legacy",
      "./legacy/reconcile/keyed",
      "./legacy/reconcile/non-keyed",
      "./legacy/reconcile/reuse-nodes",
      "./legacy/reconcile/reuse-lite",
      "./src/*",
      "./package.json",
    ]);
  });

  // Resolution takes the first matching condition, and "default" always matches
  const afterDefault = Object.entries(pkg.exports).flatMap(([path, target]) => {
    const keys = typeof target === "string" ? [] : Object.keys(target);
    const index = keys.indexOf("default");
    return index === -1 ? [] : keys.slice(index + 1).map((key) => `${path} ${key}`);
  });

  test('has no condition after "default"', () => {
    expect.assertions(1);
    expect(afterDefault).toBeEmpty();
  });

  const exportTargets = Object.values(pkg.exports).flatMap((target) =>
    typeof target === "string" ? [target] : Object.values(target),
  );

  // A subpath pattern target needs at least one match
  const targetExists = async (target: string) => {
    if (!target.includes("*")) return Bun.file(target).exists();
    const first = await new Bun.Glob(target).scan().next();
    return !first.done;
  };

  test("has a file at every export target", async () => {
    expect.assertions(1);
    const found = await Promise.all(exportTargets.map((target) => targetExists(target)));
    expect(exportTargets.filter((_target, index) => !found[index])).toBeEmpty();
  });

  test('has a file at "main", "browser" and "types"', async () => {
    expect.assertions(1);
    const targets = [pkg.main, pkg.browser, pkg.types];
    const found = await Promise.all(targets.map((target) => Bun.file(target).exists()));
    expect(targets.filter((_target, index) => !found[index])).toBeEmpty();
  });

  test('contains the expected "files"', () => {
    expect.assertions(1);
    expect(pkg.files).toEqual(["dist", "src"]);
  });
});
