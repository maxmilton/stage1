import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outputName } from "./output.ts";

test("default run names skip partial recordings at the same timestamp", () => {
  expect.assertions(1);
  const dir = mkdtempSync(join(tmpdir(), "bench-names-"));
  try {
    writeFileSync(join(dir, "smoke.log"), "partial");
    writeFileSync(join(dir, "smoke-2.json"), "old");
    expect(outputName(dir, "smoke", false, [".json", ".log"])).toBe("smoke-3");
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test("an explicit name cannot replace an existing diagnostic artifact", () => {
  expect.assertions(2);
  const dir = mkdtempSync(join(tmpdir(), "bench-diag-"));
  try {
    writeFileSync(join(dir, "probe.optcode.txt"), "assembly");
    expect(() => outputName(dir, "probe", true, [".optcode.txt"])).toThrow("already exists");
    expect(readFileSync(join(dir, "probe.optcode.txt"), "utf8")).toBe("assembly");
  } finally {
    rmSync(dir, { recursive: true });
  }
});
