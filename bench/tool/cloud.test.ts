// The cloud kit's shell functions (cloud/lib.sh) that run.sh relies on: the fallback engine set it
// reads from the tool's own refusal, and the tarball's secret filter.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { RunRecord } from "./record.ts";
import { refusalText, shortStopText } from "./run.ts";

const LIB = `${import.meta.dir}/../cloud/lib.sh`;

/** `script` after sourcing lib.sh, in bash with only PATH and `env` set: its stdout. */
const bash = (
  script: string,
  args: readonly string[],
  { stdin = "", env = {}, cwd }: { stdin?: string; env?: Record<string, string>; cwd?: string },
): string =>
  Bun.spawnSync(["bash", "-c", `. "$0"; ${script}`, LIB, ...args], {
    stdin: new TextEncoder().encode(stdin),
    env: { PATH: Bun.env["PATH"] ?? "/usr/bin:/bin", ...env },
    ...(cwd !== undefined && { cwd }),
  }).stdout.toString();

/** A timed run's budget error with the tool's advice: bun and node at 5 s per column each. */
const refusal = (): string => {
  const wall = { base: { read: 60_000 }, "base~aa": { read: 60_000 } };
  const run = {
    date: "2026-11-27T00:00:00.000Z",
    seconds: 1,
    smoke: false,
    rounds: 12,
    roundsPlanned: 12,
    cases: ".",
    minify: "terser",
    columns: ["base", "base~aa"],
    engines: ["bun", "node"],
    versions: {},
    gate: "",
    bundles: {},
    wall: { bun: wall, node: wall, "node-turbolev": wall },
    results: {},
    errors: [],
  } satisfies RunRecord;
  const input = {
    runs: [{ file: "store/aa.json", run }],
    columns: ["base", "base~aa"],
    // An information arm: the judged pair is then a smaller set
    engines: ["bun", "node", "node-turbolev"],
    cases: ".",
    groups: 1,
    pageEngines: 0,
  };
  return `${shortStopText("budget", 2, () => refusalText(input, 200))}\n`;
};

describe("fallback_set", () => {
  // About 10 s a round for one engine, 20 for both: 6 rounds and 30 s take about 90 and 150 s
  test("picks the first engine set whose 6 rounds and 30 s fit the time left", () => {
    expect.assertions(1);
    expect(bash('fallback_set "$1"', ["200"], { stdin: refusal() })).toBe("bun,node\n");
  });
  test("skips a set the time left cannot fit for a smaller one", () => {
    expect.assertions(1);
    expect(bash('fallback_set "$1"', ["130"], { stdin: refusal() })).toBe("bun\n");
  });
  test("picks none when no set fits the time left", () => {
    expect.assertions(1);
    expect(bash('fallback_set "$1"', ["80"], { stdin: refusal() })).toBe("");
  });
});

/** secret_files over files a (holding `text`) and b (holding nothing secret) under `env`. */
const named = (text: string, env: Record<string, string>): string => {
  const dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
  try {
    writeFileSync(`${dir}/a`, `logged: ${text}\n`);
    writeFileSync(`${dir}/b`, "logged: nothing\n");
    return bash('secret_files "$@"', ["a", "b"], { env, cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("secret_files", () => {
  test("names a file that holds a secret-like variable's value", () => {
    expect.assertions(1);
    expect(named("abcdefghij", { FAKE_TOKEN: "abcdefghij" })).toBe("a\n");
  });
  // Regression: a value's empty line became an empty pattern, which matched every file
  test("leaves a file that holds none of a value's lines", () => {
    expect.assertions(1);
    expect(named("abcdefghij", { FAKE_TOKEN: "abcdefghij\n" })).toBe("a\n");
  });
  // Regression: base64 values can start with "/", which was taken for a path and skipped
  test("names a file that holds a value starting with a slash that names no path", () => {
    expect.assertions(1);
    expect(named("/abcdefghij+k==", { FAKE_SECRET: "/abcdefghij+k==" })).toBe("a\n");
  });
  test("leaves a value that names an existing path", () => {
    expect.assertions(1);
    expect(named(import.meta.dir, { FAKE_AUTH_SOCK: import.meta.dir })).toBe("");
  });
  test("leaves a cloud session's placeholder token", () => {
    expect.assertions(1);
    expect(named("proxy-injected", { GH_TOKEN: "proxy-injected" })).toBe("");
  });
  test("names a file that holds a proxy URL's user info", () => {
    expect.assertions(1);
    expect(
      named("user:pa55word12", { https_proxy: "http://user:pa55word12@proxy.example:3128" }),
    ).toBe("a\n");
  });
});
