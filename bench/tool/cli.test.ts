import { expect, test } from "bun:test";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const bench = (...args: string[]) =>
  Bun.spawnSync([process.execPath, `${import.meta.dir}/bench.ts`, ...args]);

test("plan rejects a bare --cases before selecting the entire suite", () => {
  expect.assertions(2);
  const result = bench("plan", "store", "--cases", "--from=/dev/null");
  expect(result.exitCode).toBe(2);
  expect(result.stderr.toString().trim()).toBe("plan: use --cases=<regex>");
});

test.each([[], ["--help"]])("shows the overview for %j", (...args: string[]) => {
  expect.assertions(2);
  const result = bench(...args);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain("bun run bench <command>");
});

test("run help includes an example without requiring a suite", () => {
  expect.assertions(2);
  const result = bench("run", "--help");
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain("Example: bun run bench run");
});

test.each([
  { args: ["plan", "store", "--cases="], error: "plan: use --cases=<regex>" },
  { args: ["run", "store", "--keep=true"], error: "run: use --keep" },
  {
    args: ["plan", "store", "--case=a", "--cases=b"],
    error: "plan: choose --case=<name> or --cases=<regex>",
  },
])("rejects malformed arguments %j", ({ args, error }) => {
  expect.assertions(2);
  const result = bench(...args);
  expect(result.exitCode).toBe(2);
  expect(result.stderr.toString().trim()).toBe(error);
});

test("list exposes store in the text and JSON inventories", () => {
  expect.assertions(2);
  expect(bench("list").stdout.toString().split("\n")).toContain("store");
  expect(JSON.parse(bench("list", "--json").stdout.toString())).toContain("store");
});

test("suite details include the effective engine defaults and ordered cases", () => {
  expect.assertions(2);
  const details = bench("list", "reconcile", "--json");
  expect(
    (JSON.parse(details.stdout.toString()) as { defaults: { engines: string[] } }).defaults.engines,
  ).toEqual(["chrome", "chrome-maglev"]);
  expect(bench("list", "store").stdout.toString()).toContain(
    "read: read4 read4_one read16 read_poly read4_after",
  );
});

test("an external suite's exact case treats regex punctuation literally", () => {
  expect.assertions(2);
  using dir = mkdtempDisposableSync(`${tmpdir()}/bench-cli-`);
  const file = `${dir.path}/suite.ts`;
  writeFileSync(
    file,
    `export const suite = { name: "external", load: () => ({na:new Set()}), root: import.meta.dir, defaults: { columns: ["a"] }, variants: () => ["a"], groups: { io: ["get.a", "getXa", "get.after"] } };`,
  );
  expect(
    (JSON.parse(bench("list", file, "--json").stdout.toString()) as { groups: { io: string[] } })
      .groups.io,
  ).toEqual(["get.a", "getXa", "get.after"]);
  expect(bench("plan", file, "--case=get.a", "--from=/dev/null").stdout.toString()).toMatch(
    /^io: get\.a$/mu,
  );
});

const planFixture = (dir: string, ...args: string[]) => {
  const record = `${dir}/record.json`;
  writeFileSync(
    record,
    JSON.stringify({
      date: "2026-01-01",
      rounds: 1,
      smoke: false,
      cases: "^read4$",
      columns: ["signals"],
      root: dir,
      wall: { bun: { signals: { read: 100 } }, firefox: { signals: { read: 100 } } },
      results: {},
    }),
  );
  return (
    bench(
      "plan",
      "store",
      `before=signals@${dir}`,
      `after=signals@${dir}/new tree`,
      "--case=read4",
      ...(args.some((arg) => arg.startsWith("--engines=")) ? [] : ["--engines=bun"]),
      "--from=/dev/null",
      `--from=${record}`,
      ...args,
    )
      .stdout.toString()
      .trimEnd()
      .split("\n")
      .at(-1) ?? ""
  );
};

test.each([[], ["before~custom"], ["--no-aa"]])(
  "confirmation preserves shell arguments and twin selection %j",
  (...twin: string[]) => {
    expect.assertions(2);
    using dir = mkdtempDisposableSync(`${tmpdir()}/bench's roots-`);
    const command = planFixture(dir.path, ...twin, "--target=geo:10%", "--budget=1m");
    // Capture the shell's argv without starting a measurement.
    const result = Bun.spawnSync(["sh", "-c", `bun() { printf '%s\\n' "$@"; }; ${command}`]);
    expect(result.exitCode).toBe(0);
    const args = result.stdout.toString().trimEnd().split("\n");
    expect(args.slice(args.indexOf("store"))).toEqual([
      "store",
      `before=signals@${dir.path}`,
      `after=signals@${dir.path}/new tree`,
      ...twin.filter((arg) => !arg.startsWith("--")),
      "--case=read4",
      ...twin.filter((arg) => arg.startsWith("--")),
      "--engines=bun",
      "--mode=confirm",
      "--target=geo:10%",
      "--rounds=6",
      "--budget=1m",
    ]);
  },
);

test.each([
  ["--engines=chrome", "missing timings"],
  ["--engines=firefox", "missing A/A noise"],
  ["--target=geo:1%", "unreachable"],
  ["--budget=1s", "budget fits"],
  ["--budget=21m", "20-minute limit"],
])("withholds a confirmation for %s", (arg, reason) => {
  expect.assertions(1);
  using dir = mkdtempDisposableSync(`${tmpdir()}/bench-cli-`);
  expect(planFixture(dir.path, arg)).toContain(reason);
});

test("report accepts --cases as a flag", () => {
  expect.assertions(1);
  expect(bench("report", "--cases").stderr.toString().trim()).toBe("report: which record?");
});

test("diag accepts an exact diagnostic case alongside a workload filter", () => {
  expect.assertions(1);
  expect(
    bench("diag", "store", "klass", "--case=read4", "--cases=^read").stderr.toString().trim(),
  ).toBe("diag: --engine=<engine>");
});

test("heap-only selections cannot confirm a timing target", () => {
  expect.assertions(1);
  expect(
    bench("plan", "store", "signals", "klass", "--case=mem4", "--from=/dev/null").stdout.toString(),
  ).toContain("no comparable timing case");
});
