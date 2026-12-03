// A Chromium launch that fails (hosts/chromium.ts): the problem text keeps the browser's stderr,
// exit and argv from Playwright's error, and a CHROMIUM override that is not Playwright's build gets
// a note; Chrome's headless shell gets its own version and note. The launch runs a fake browser (a
// shell script): no browser starts. Run under the lock: bun test counts as benchmark-like load.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

// oxlint-disable node/no-process-env -- CHROMIUM=<exe> is how a launch takes the fake browser

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { verify } from "./checks.ts";
import { buildLine } from "./compare.ts";
import type { EngineCheck } from "./engines.ts";
import { clientCore } from "./hosts/browsers.ts";
import {
  chromiumNotes,
  isShell,
  launchChrome,
  launchText,
  overrideNotes,
} from "./hosts/chromium.ts";

// Characterization: Playwright 1.65's launch error carries the browser log (argv, stderr, exit)
describe("launchText", () => {
  let dir = "";
  let fake = "";
  let text = "";
  beforeAll(async () => {
    dir = mkdtempSync(`${tmpdir()}/chromium-test-`);
    fake = `${dir}/chrome`;
    writeFileSync(fake, '#!/bin/sh\nfor i in $(seq 1 12); do echo "line $i" >&2; done\nexit 3\n');
    chmodSync(fake, 0o755);
    const saved = process.env["CHROMIUM"];
    process.env["CHROMIUM"] = fake;
    // launchChrome reads CHROMIUM before its first await
    const launched = launchChrome({ fieldTrials: false, jsFlags: ["--no-turbolev"] });
    if (saved === undefined) delete process.env["CHROMIUM"];
    else process.env["CHROMIUM"] = saved;
    text = await launched.then(() => "launched").catch((error: unknown) => launchText(error));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("keeps the browser's first stderr lines and its last 3", () => {
    expect.assertions(1);
    expect(text).toContain(
      "stderr (10 of 12 lines in Playwright's log): line 1 | line 2 | line 3 | line 4 | line 5 | line 6 | line 7 | … | line 10 | line 11 | line 12",
    );
  });
  test("keeps a crash's cause and leaves its dump out", () => {
    expect.assertions(1);
    const log = [
      "browserType.launch: Target page, context or browser has been closed",
      "[pid=7][err] [7:7:1128/074744:FATAL:base/files/file_util.cc:42] Check failed: x",
      "[pid=7][err] #0 0x56296c3d181b (/chrome+0x61aa81a)",
      "[pid=7][err] #1 0x7fbb28745ca8 (/usr/lib/x86_64-linux-gnu/libc.so.6+0x29ca7)",
      "[pid=7][err]   r8: 000022fc0009876d  r9: 0000000000000001 r10: 000022fc0009876d r11: 0000000000000246",
      "[pid=7][err] [end of stack trace]",
      "[pid=7] <process did exit: exitCode=null, signal=SIGABRT>",
    ].join("\n");
    expect(launchText(new Error(log))).toBe(
      "Error: browserType.launch: Target page, context or browser has been closed | stderr (1 of 5 lines in Playwright's log, 4 of a crash dump left out): [7:7:1128/074744:FATAL:base/files/file_util.cc:42] Check failed: x | process did exit: exitCode=null, signal=SIGABRT",
    );
  });
  test("keeps the browser's exit", () => {
    expect.assertions(1);
    expect(text).toContain("| process did exit: exitCode=3, signal=null");
  });
  test("keeps the launch argv with the engine's switches", () => {
    expect.assertions(2);
    expect(text).toContain(`| argv: ${fake} `);
    expect(text).toContain("--js-flags=--expose-gc,--no-turbolev,--print-flag-values");
  });
  test("is the first line of an error without a browser log", () => {
    expect.assertions(1);
    expect(launchText(new Error("first\nsecond"))).toBe("Error: first");
  });
});

describe("overrideNotes", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/chromium-test-`);
    writeFileSync(`${dir}/chrome`, "");
    symlinkSync(`${dir}/chrome`, `${dir}/link`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("notes another build than Playwright's", () => {
    expect.assertions(1);
    expect(overrideNotes("/usr/bin/google-chrome", `${dir}/chrome`, "159.0.8154.6")).toEqual([
      "CHROMIUM=/usr/bin/google-chrome: not Playwright's pinned build (Chromium 159.0.8154.6): compare only with records of this build",
    ]);
  });
  test("notes nothing for a path to Playwright's own build", () => {
    expect.assertions(1);
    expect(overrideNotes(`${dir}/link`, `${dir}/chrome`, "159.0.8154.6")).toEqual([]);
  });
  test("notes nothing without CHROMIUM", () => {
    expect.assertions(1);
    expect(overrideNotes(undefined, `${dir}/chrome`, "159.0.8154.6")).toEqual([]);
  });
  test("says what Chrome's headless shell is", () => {
    expect.assertions(1);
    expect(overrideNotes(`${dir}/chrome-headless-shell`, `${dir}/chrome`, "159.0.8154.6")).toEqual([
      `CHROMIUM=${dir}/chrome-headless-shell: not Playwright's pinned build (Chromium 159.0.8154.6): Chrome's headless shell (no field-trial testing config, one renderer per page): compare only with records of this build`,
    ]);
  });
});

describe("isShell", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/chromium-test-`);
    writeFileSync(`${dir}/chrome-headless-shell`, "");
    symlinkSync(`${dir}/chrome-headless-shell`, `${dir}/link`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("knows the headless shell behind a link by its real path", () => {
    expect.assertions(1);
    expect(isShell(`${dir}/link`)).toBe(true);
  });
  test("is false for full Chrome", () => {
    expect.assertions(1);
    expect(isShell(`${dir}/chrome`)).toBe(false);
  });
});

/** `body` with CHROMIUM set to `value` (unset when undefined), restored after. */
const withChromium = async <T>(
  value: string | undefined,
  body: () => Promise<T> | T,
): Promise<T> => {
  const saved = process.env["CHROMIUM"];
  if (value === undefined) delete process.env["CHROMIUM"];
  else process.env["CHROMIUM"] = value;
  try {
    return await body();
  } finally {
    if (saved === undefined) delete process.env["CHROMIUM"];
    else process.env["CHROMIUM"] = saved;
  }
};

describe("chromiumNotes", () => {
  let dir = "";
  let fake = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/chromium-test-`);
    fake = `${dir}/chrome`;
    // answers --version (the gate's identity), and fails every launch: no cache file is written
    writeFileSync(
      fake,
      '#!/bin/sh\n[ "$1" = --version ] && { echo "Chromium 153.0.8010.12"; exit 0; }\nexit 3\n',
    );
    chmodSync(fake, 0o755);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test.serial("put the note with browsers.json's Chromium on a chrome engine's check", async () => {
    expect.assertions(1);
    const { browsers } = JSON.parse(readFileSync(`${clientCore()}/browsers.json`, "utf8")) as {
      browsers: { name: string; browserVersion?: string }[];
    };
    const pin = browsers.find(({ name }) => name === "chromium")?.browserVersion;
    const check = await withChromium(fake, () => verify("chrome", { recheck: true }));
    expect(check.notes).toContain(
      `CHROMIUM=${fake}: not Playwright's pinned build (Chromium ${pin}): compare only with records of this build`,
    );
  });
  test.serial("are none without CHROMIUM", async () => {
    expect.assertions(1);
    expect(await withChromium(undefined, chromiumNotes)).toEqual([]);
  });
});

describe("a chrome engine's check on Chrome's headless shell", () => {
  let dir = "";
  let shell = "";
  let pin = "";
  let checks: { shell: EngineCheck; full: EngineCheck } | undefined;
  const playwright = (
    JSON.parse(
      readFileSync(Bun.resolveSync("@playwright/test/package.json", import.meta.dir), "utf8"),
    ) as { version: string }
  ).version;
  beforeAll(async () => {
    dir = mkdtempSync(`${tmpdir()}/chromium-test-`);
    mkdirSync(`${dir}/full`);
    shell = `${dir}/chrome-headless-shell`;
    // Chrome for Testing's two builds print the same --version line (159.0.8154.6, 2026-11-28);
    // every launch fails: no cache file is written
    const fake =
      '#!/bin/sh\n[ "$1" = --version ] && { echo "Google Chrome for Testing 159.0.8154.6 "; exit 0; }\nexit 3\n';
    for (const path of [shell, `${dir}/full/chrome`]) {
      writeFileSync(path, fake);
      chmodSync(path, 0o755);
    }
    const { browsers } = JSON.parse(readFileSync(`${clientCore()}/browsers.json`, "utf8")) as {
      browsers: { name: string; browserVersion?: string }[];
    };
    pin = browsers.find(({ name }) => name === "chromium")?.browserVersion ?? "";
    checks = {
      shell: await withChromium(shell, () => verify("chrome", { recheck: true })),
      full: await withChromium(`${dir}/full/chrome`, () => verify("chrome", { recheck: true })),
    };
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("marks the version as the headless shell's", () => {
    expect.assertions(1);
    expect(checks?.shell.version).toBe(
      `Google Chrome for Testing 159.0.8154.6 headless shell (Playwright ${playwright})`,
    );
  });
  test("makes compare flag a build change against full Chrome of the same version", () => {
    expect.assertions(1);
    expect(buildLine(checks?.shell, checks?.full)).toEqual([
      `build changed: Google Chrome for Testing 159.0.8154.6 headless shell (Playwright ${playwright}) (new) vs Google Chrome for Testing 159.0.8154.6 (Playwright ${playwright}) (old)`,
    ]);
  });
  test("notes what the headless shell is", () => {
    expect.assertions(1);
    expect(checks?.shell.notes).toContain(
      `CHROMIUM=${shell}: not Playwright's pinned build (Chromium ${pin}): Chrome's headless shell (no field-trial testing config, one renderer per page): compare only with records of this build`,
    );
  });
});
