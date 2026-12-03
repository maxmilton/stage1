import { describe, expect, test } from "bun:test";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { containerArgv } from "./browser.ts";
import { parseOptions, verifyArchive } from "./config.ts";
import { gateProblem, identityProblem, timingRows } from "./page.ts";

describe("CTV options", () => {
  test("defaults to both historical builds and the current control", () => {
    expect.assertions(1);
    expect(parseOptions(["collect", "--mode=confirm"])).toEqual({
      mode: "confirm",
      engines: ["69", "94", "chrome"],
    });
  });
  test("accepts a selected engine", () => {
    expect.assertions(1);
    expect(parseOptions(["collect", "--mode=smoke", "--engines=69"]).engines).toEqual(["69"]);
  });
  test.each(
    [
      ["click", "--mode=smoke"],
      ["collect", "--mode=smoke", "--engines=69,69"],
      ["collect", "--mode=smoke", "--engines=85"],
      ["collect", "--mode=smoke", "--engines="],
      ["collect", "--mode=smoke", "--engines=69=94"],
      ["collect", "--mode=smoke", "--mode=confirm"],
      ["collect", "--mode=smoke", "--mode"],
    ].map((args) => ({ args })),
  )("rejects invalid selection %j", ({ args }) => {
    expect.assertions(1);
    expect(() => parseOptions(args)).toThrow();
  });
});

describe("archive integrity", () => {
  const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  test("accepts the pinned byte content", async () => {
    expect.assertions(1);
    using dir = mkdtempDisposableSync(`${tmpdir()}/ctv-test-`);
    const file = `${dir.path}/archive`;
    await Bun.write(file, "abc");
    expect(await verifyArchive(file, abc).then(() => "verified")).toBe("verified");
  });
  test("rejects changed byte content of the same length", async () => {
    expect.assertions(1);
    using dir = mkdtempDisposableSync(`${tmpdir()}/ctv-test-`);
    const file = `${dir.path}/archive`;
    await Bun.write(file, "abd");
    try {
      await verifyArchive(file, abc);
    } catch (error) {
      expect(String(error)).toContain("SHA-256 mismatch");
    }
  });
});

describe("browser gates", () => {
  test("accepts the historical engine's observed optimized status", () => {
    expect.assertions(1);
    expect(
      gateProblem(69, { optimized: 49, quantumUs: 100, sink: 332_032, isolated: "undefined" }),
    ).toBeUndefined();
  });
  test("rejects an unoptimized historical engine", () => {
    expect.assertions(1);
    expect(
      gateProblem(94, { optimized: 1, quantumUs: 5, sink: 332_032, isolated: "true" }),
    ).toContain("optimizing compiler");
  });
  test("rejects modern Maglev instead of TurboFan", () => {
    expect.assertions(1);
    expect(
      gateProblem(159, {
        optimized: 25,
        turbo: false,
        quantumUs: 5,
        sink: 332_032,
        isolated: "true",
      }),
    ).toContain("optimizing compiler");
  });
  test("requires a positive measured clock step", () => {
    expect.assertions(1);
    expect(gateProblem(94, { optimized: 49, quantumUs: 0, sink: 332_032, isolated: "true" })).toBe(
      "Invalid timer quantum",
    );
  });
  test("requires modern page isolation", () => {
    expect.assertions(1);
    expect(
      gateProblem(159, { turbo: true, quantumUs: 5, sink: 332_032, isolated: "false" }),
    ).toContain("not cross-origin isolated");
  });
  test("rejects an old snapshot at another patch version", () => {
    expect.assertions(1);
    expect(
      identityProblem("Chromium 69.0.3478.0", "69.0.3477.0", {
        ua: "HeadlessChrome/69.0.3478.0",
        gc: "function",
      }),
    ).toContain("Expected 69.0.3477.0");
  });
  test("accepts a modern reduced user agent only with an exact executable version", () => {
    expect.assertions(1);
    expect(
      identityProblem("Google Chrome for Testing 159.0.8154.6", "159.0.8154.6", {
        ua: "HeadlessChrome/159.0.0.0",
        gc: "function",
      }),
    ).toBeUndefined();
  });
  test("rejects missing GC", () => {
    expect.assertions(1);
    expect(
      identityProblem("Chromium 69.0.3477.0", "69.0.3477.0", {
        ua: "HeadlessChrome/69.0.3477.0",
        gc: "undefined",
      }),
    ).toBe("No exposed GC");
  });
});

describe("timing rows", () => {
  test("accepts all full-size samples", () => {
    expect.assertions(1);
    const rows: [string, number, number[]][] = [["reset_16", 2048, [1, 2, 1, 2, 1, 2, 1]]];
    expect(timingRows(rows, ["reset_16"], { reset_16: 2048 })).toEqual(rows);
  });
  test("rejects a rounded-zero timing", () => {
    expect.assertions(1);
    expect(() =>
      timingRows([["reset_16", 2048, [1, 0, 1, 2, 1, 2, 1]]], ["reset_16"], { reset_16: 2048 }),
    ).toThrow("invalid operation count or samples");
  });
  test("rejects shortened samples", () => {
    expect.assertions(1);
    expect(() =>
      timingRows([["reset_16", 2048, [1, 2]]], ["reset_16"], { reset_16: 2048 }),
    ).toThrow("Expected seven samples");
  });
  test("rejects different operation count", () => {
    expect.assertions(1);
    expect(() =>
      timingRows([["reset_16", 1, [1, 2, 1, 2, 1, 2, 1]]], ["reset_16"], { reset_16: 2048 }),
    ).toThrow("expected 2048");
  });
});

test("CTV containers have no network and only read-only inputs", () => {
  expect.assertions(2);
  const argv = containerArgv({
    podman: "podman",
    image: "image-id",
    owner: "123:456",
    browser: { name: "chrome-69", directory: "/snapshots/69", version: "69.0.3477.0", major: 69 },
    artifacts: "/study-artifacts",
    bun: "/runtime/bun",
    gate: false,
  });
  expect(
    [
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--pull=never",
    ].filter((flag) => !argv.includes(flag)),
  ).toEqual([]);
  expect(argv.flatMap((arg, index) => (arg === "-v" ? [argv[index + 1]] : []))).toEqual([
    "/snapshots/69:/browser:ro",
    "/study-artifacts:/study:ro",
    "/runtime/bun:/bench-bun:ro",
  ]);
});
