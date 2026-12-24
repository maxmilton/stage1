// The cloud kit's shell functions (cloud/lib.sh) that run.sh and facts.sh rely on: the fallback
// engine set run.sh reads from the tool's own refusal, the engines without the chrome engines, a
// command line as text, the CPU model, the tarball's secret filter, node's bin/node from npm
// (against a local registry), Chrome for Testing's zip (a local server), the newest local Chrome,
// a launch of Chrome and run.sh's pick of the headless shell where it aborts (fake executables),
// and facts.sh's write probe; and run.sh's options, through its --dry-run.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { GROUPS } from "../suites/store/groups.ts";
import type { RunRecord } from "./record.ts";
import { refusalText, shortStopText } from "./run.ts";

const LIB = `${import.meta.dir}/../cloud/lib.sh`;
const RUN = `${import.meta.dir}/../cloud/run.sh`;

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
    // An information engine: the judged pair is then a smaller set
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

/** `bash`, without blocking the event loop (the local registry answers from this process). */
const bashAsync = async (script: string, args: readonly string[]): Promise<string> => {
  const child = Bun.spawn(["bash", "-c", `. "$0"; ${script}`, LIB, ...args], {
    env: { PATH: Bun.env["PATH"] ?? "/usr/bin:/bin" },
    stdout: "pipe",
  });
  const out = await new Response(child.stdout).text();
  await child.exited;
  return out;
};

describe("npm_node", () => {
  const NODE = "#!/bin/sh\necho v26.13.1\n";
  const sha256 = createHash("sha256").update(NODE).digest("hex");
  let dir = "";
  let tgz = new Uint8Array();
  let server: ReturnType<typeof Bun.serve> | undefined;
  let registry = "";
  /** What the registry's metadata names: the tarball's path and integrity (`install` sets them). */
  let tarball = "";
  let integrity = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
    mkdirSync(`${dir}/src/package/bin`, { recursive: true });
    writeFileSync(`${dir}/src/package/bin/node`, NODE);
    Bun.spawnSync(["tar", "-czf", `${dir}/node.tgz`, "-C", `${dir}/src`, "package"]);
    tgz = readFileSync(`${dir}/node.tgz`);
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/node-linux-x64/26.13.1")
          return Response.json({
            dist: { tarball: new URL(tarball, request.url).href, integrity },
          });
        return pathname === "/node.tgz" ? new Response(tgz) : new Response("", { status: 404 });
      },
    });
    registry = server.url.origin;
  });
  afterAll(async () => {
    await server?.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  /** npm_node against the local registry into a fresh dir: its stdout, and bin/node if any. */
  const install = async (
    want: string,
    {
      version = "26.13.1",
      path = "/node.tgz",
      served = `sha512-${createHash("sha512").update(tgz).digest("base64")}`,
    } = {},
  ): Promise<{ out: string; node?: string; executable?: boolean }> => {
    tarball = path;
    integrity = served;
    const dest = mkdtempSync(`${dir}/rt-`);
    const out = await bashAsync('npm_node "$@"', [registry, version, "x64", want, dest]);
    const file = `${dest}/bin/node`;
    return {
      out,
      ...(existsSync(file) && {
        node: readFileSync(file, "utf8"),
        executable: Bun.spawnSync(["test", "-x", file]).exitCode === 0,
      }),
    };
  };

  // The fixture's bin/node is packed without the executable bits
  test("installs bin/node, executable, when the registry's integrity and the pinned sha256 match", async () => {
    expect.assertions(1);
    expect(await install(sha256)).toEqual({ out: "", node: NODE, executable: true });
  });
  test("refuses a tarball whose sha512 differs from the registry's integrity", async () => {
    expect.assertions(1);
    expect(
      await install(sha256, {
        served: `sha512-${createHash("sha512").update("other").digest("base64")}`,
      }),
    ).toEqual({
      out: "node-linux-x64@26.13.1: integrity mismatch\n",
    });
  });
  test("refuses a bin/node whose sha256 differs from the pin", async () => {
    expect.assertions(1);
    const other = createHash("sha256").update("other").digest("hex");
    expect(await install(other)).toEqual({
      out: `node-linux-x64@26.13.1: bin/node sha256 ${sha256}, pinned ${other}\n`,
    });
  });
  // curl 8's message for an HTTP error status (-f)
  test("says why the registry had no metadata", async () => {
    expect.assertions(1);
    expect(await install(sha256, { version: "26.13.0" })).toEqual({
      out: `node-linux-x64@26.13.0: no metadata from ${registry}: curl: (22) The requested URL returned error: 404\n`,
    });
  });
  test("says why the tarball's download failed", async () => {
    expect.assertions(1);
    expect(await install(sha256, { path: "/gone.tgz" })).toEqual({
      out: `node-linux-x64@26.13.1: download failed: ${registry}/gone.tgz: curl: (22) The requested URL returned error: 404\n`,
    });
  });
  test("refuses without a pinned sha256", async () => {
    expect.assertions(1);
    expect(await install("")).toEqual({
      out: "no pinned sha256 of bin/node for v26.13.1 linux-x64 (cloud/lib.sh node_sha256)\n",
    });
  });
});

describe("node_sha256", () => {
  test("pins bin/node's sha256 for the repo's node pin", () => {
    expect.assertions(1);
    const pin = readFileSync(`${import.meta.dir}/../../.github/.node-version`, "utf8").trim();
    expect(bash('node_sha256 "$1" x64', [`v${pin}`], {})).toMatch(/^[0-9a-f]{64}\n$/u);
  });
});

describe("newest_chrome", () => {
  let dir = "";
  /** A fake Chrome at <dir>/<name> whose --version prints `version` (exit 1 when undefined). */
  const fake = (name: string, version?: string): string => {
    const path = `${dir}/${name}`;
    writeFileSync(
      path,
      version === undefined
        ? "#!/bin/sh\nexit 1\n"
        : `#!/bin/sh\necho "Google Chrome for Testing ${version} "\n`,
    );
    chmodSync(path, 0o755);
    return path;
  };
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("picks the newest version, by version order", () => {
    expect.assertions(1);
    const args = [fake("a", "99.0.4844.51"), fake("b", "159.0.8154.6"), fake("c", "153.0.8010.12")];
    expect(bash('newest_chrome "$@"', args, {})).toBe(`159.0.8154.6 ${dir}/b\n`);
  });
  test("keeps the first of equal versions", () => {
    expect.assertions(1);
    const args = [fake("d", "153.0.8010.12"), fake("e", "153.0.8010.12")];
    expect(bash('newest_chrome "$@"', args, {})).toBe(`153.0.8010.12 ${dir}/d\n`);
  });
  test("skips an empty, missing or failing candidate", () => {
    expect.assertions(1);
    const args = ["", `${dir}/missing`, fake("f"), fake("g", "153.0.8010.12")];
    expect(bash('newest_chrome "$@"', args, {})).toBe(`153.0.8010.12 ${dir}/g\n`);
  });
  test("prints nothing when no candidate answers", () => {
    expect.assertions(1);
    expect(bash('newest_chrome "$@"', [fake("h"), `${dir}/missing`], {})).toBe("");
  });
});

describe("cft_zip", () => {
  const EXE = "chrome-headless-shell-linux64/chrome-headless-shell";
  let dir = "";
  let server: ReturnType<typeof Bun.serve> | undefined;
  let origin = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
    mkdirSync(`${dir}/src/${EXE.split("/")[0]}`, { recursive: true });
    writeFileSync(`${dir}/src/${EXE}`, "#!/bin/sh\n");
    chmodSync(`${dir}/src/${EXE}`, 0o755);
    writeFileSync(`${dir}/src/other`, "");
    Bun.spawnSync(["zip", "-qr", `${dir}/shell.zip`, EXE.split("/")[0]], { cwd: `${dir}/src` });
    Bun.spawnSync(["zip", "-q", `${dir}/other.zip`, "other"], { cwd: `${dir}/src` });
    const zips = new Map([
      ["/shell.zip", readFileSync(`${dir}/shell.zip`)],
      ["/other.zip", readFileSync(`${dir}/other.zip`)],
    ]);
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: ({ url }) => {
        const zip = zips.get(new URL(url).pathname);
        return zip === undefined ? new Response("", { status: 404 }) : new Response(zip);
      },
    });
    ({ origin } = server.url);
  });
  afterAll(async () => {
    await server?.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  /** cft_zip of `zip` into a fresh browsers directory, `before` run on its target first. */
  const install = async (
    zip: string,
    before?: (target: string) => void,
  ): Promise<{ out: string; root: string; target: string }> => {
    const root = mkdtempSync(`${dir}/pw-`);
    const target = `${root}/chromium_headless_shell-1255`;
    before?.(target);
    const out = await bashAsync('cft_zip "$@"; echo "exit $?"', [
      `${origin}/${zip}`,
      target,
      EXE,
      `${dir}/lock`,
    ]);
    return { out, root, target };
  };

  test("unpacks the zip where Playwright looks, executable", async () => {
    expect.assertions(1);
    const { target } = await install("shell.zip");
    expect(Bun.spawnSync(["test", "-x", `${target}/${EXE}`]).exitCode).toBe(0);
  });
  test("marks the directory complete as Playwright does", async () => {
    expect.assertions(1);
    const { target } = await install("shell.zip");
    expect(existsSync(`${target}/INSTALLATION_COMPLETE`)).toBe(true);
  });
  test("replaces an incomplete directory", async () => {
    expect.assertions(1);
    const { target } = await install("shell.zip", (path) => {
      mkdirSync(path);
      writeFileSync(`${path}/partial`, "");
    });
    expect(existsSync(`${target}/partial`)).toBe(false);
  });
  test("refuses a complete directory without the executable", async () => {
    expect.assertions(1);
    const { out, target } = await install("shell.zip", (path) => {
      mkdirSync(path);
      writeFileSync(`${path}/INSTALLATION_COMPLETE`, "");
    });
    expect(out).toBe(`${target} is complete but has no ${EXE}\nexit 1\n`);
  });
  // curl 8's message for an HTTP error status (-f)
  test("says why the download failed", async () => {
    expect.assertions(1);
    const { out } = await install("gone.zip");
    expect(out).toBe(
      `${origin}/gone.zip: curl: (22) The requested URL returned error: 404\nexit 1\n`,
    );
  });
  test("refuses a zip without the executable", async () => {
    expect.assertions(1);
    const { out } = await install("other.zip");
    expect(out).toBe(`${origin}/other.zip: no ${EXE} unpacked\nexit 1\n`);
  });
  test("leaves only the browser's directory in the browsers directory", async () => {
    expect.assertions(1);
    const { root } = await install("shell.zip");
    expect(readdirSync(root)).toEqual(["chromium_headless_shell-1255"]);
  });
  test("leaves nothing in the browsers directory after a failure", async () => {
    expect.assertions(1);
    const { root } = await install("other.zip");
    expect(readdirSync(root)).toEqual([]);
  });
});

/** Fake browsers' scripts, as Chrome for Testing 159 behaves (2026-11-28). */
const BROWSER = {
  /** A headless launch that dumps about:blank's DOM; its --version line. */
  launches:
    '#!/bin/sh\n[ "$1" = --version ] && { echo "Google Chrome for Testing 159.0.8154.6 "; exit 0; }\necho "<html><head></head><body></body></html>"\n',
  // A Codex task's stderr; exit 134: the status bash shows for its SIGABRT, without a core dump
  singleton: [
    "#!/bin/sh",
    "echo '[273:273:1128/081913.500104:FATAL:chrome/browser/process_singleton_posix.cc:297] Check failed: . socket() failed: Operation not permitted (1)' >&2",
    "echo '[1128/081913.500434:ERROR:third_party/crashpad/crashpad/util/linux/scoped_ptrace_attach.cc:27] ptrace: Operation not permitted (1)' >&2",
    "echo 'Received signal 6' >&2",
    "exit 134",
    "",
  ].join("\n"),
  other: '#!/bin/sh\necho "first" >&2\necho "last" >&2\nexit 3\n',
  fatal: [
    "#!/bin/sh",
    "echo '[9:9:1128/081913.500104:FATAL:content/browser/gpu/gpu_process_host.cc:1001] GPU process died' >&2",
    "exit 134",
    "",
  ].join("\n"),
  silent: "#!/bin/sh\nexit 0\n",
} as const;
const SINGLETON =
  "[273:273:1128/081913.500104:FATAL:chrome/browser/process_singleton_posix.cc:297] Check failed: . socket() failed: Operation not permitted (1)";

describe("launch_check", () => {
  let dir = "";
  /** launch_check of a fake browser running `script` in a directory of its own: stdout and exit. */
  const check = (script: string): { out: string; own: string } => {
    const own = mkdtempSync(`${dir}/run-`);
    writeFileSync(`${own}/chrome`, script);
    chmodSync(`${own}/chrome`, 0o755);
    const out = bash(
      'launch_check "$@"; echo "exit $?"',
      [`${own}/chrome`, own, `${own}/lock`],
      {},
    );
    return { out, own };
  };
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("says nothing about a launch that dumps the DOM", () => {
    expect.assertions(1);
    expect(check(BROWSER.launches).out).toBe("exit 0\n");
  });
  test("names the FATAL line of a launch that aborts", () => {
    expect.assertions(1);
    expect(check(BROWSER.singleton).out).toBe(`exit 134: ${SINGLETON}\nexit 1\n`);
  });
  test("names the last stderr line of a launch that fails without a FATAL line", () => {
    expect.assertions(1);
    expect(check(BROWSER.other).out).toBe("exit 3: last\nexit 1\n");
  });
  test("fails a launch that exits 0 without a DOM", () => {
    expect.assertions(1);
    expect(check(BROWSER.silent).out).toBe("exit 0: no stderr\nexit 1\n");
  });
  test("leaves no profile behind", () => {
    expect.assertions(1);
    const { own } = check(BROWSER.launches);
    expect(readdirSync(own).toSorted()).toEqual(["chrome", "lock"]);
  });
  test("leaves no profile behind a launch that aborts", () => {
    expect.assertions(1);
    const { own } = check(BROWSER.singleton);
    expect(readdirSync(own).toSorted()).toEqual(["chrome", "lock"]);
  });
});

describe("chrome_pick", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  /**
   * chrome_pick of a fake full Chrome running `full`, with an installer that puts a fake shell
   * running `shell` in place (or fails, when undefined): its stdout (its directory as <run>) and
   * exit code, and whether the shell is in place after.
   */
  const pick = (full: string, shell?: string): { out: string; installed: boolean } => {
    const own = mkdtempSync(`${dir}/run-`);
    writeFileSync(`${own}/chrome`, full);
    chmodSync(`${own}/chrome`, 0o755);
    if (shell !== undefined) {
      writeFileSync(`${own}/shell.src`, shell);
      chmodSync(`${own}/shell.src`, 0o755);
    }
    const out = bash(
      'put() { cp "$1" "$2"; }; chrome_pick "$2" "$3" "$4" "$5" put "$1" "$3"; echo "exit $?"',
      [`${own}/shell.src`, `${own}/chrome`, `${own}/chrome-headless-shell`, own, `${own}/lock`],
      {},
    );
    return {
      out: out.replaceAll(own, "<run>"),
      installed: existsSync(`${own}/chrome-headless-shell`),
    };
  };

  test("keeps a Chrome that launches", () => {
    expect.assertions(1);
    expect(pick(BROWSER.launches, BROWSER.launches).out).toBe(
      "Chromium launches: <run>/chrome\nexit 1\n",
    );
  });
  test("installs no headless shell for a Chrome that launches", () => {
    expect.assertions(1);
    expect(pick(BROWSER.launches, BROWSER.launches).installed).toBe(false);
  });
  test("picks the headless shell where full Chrome aborts in its ProcessSingleton", () => {
    expect.assertions(1);
    expect(pick(BROWSER.singleton, BROWSER.launches).out).toBe(
      [
        `full Chrome aborts at launch in its ProcessSingleton: <run>/chrome: exit 134: ${SINGLETON}`,
        "Chrome's headless shell launches: <run>/chrome-headless-shell (Google Chrome for Testing 159.0.8154.6)",
        "exit 0",
        "",
      ].join("\n"),
    );
  });
  test("keeps a Chrome that fails for another reason", () => {
    expect.assertions(1);
    expect(pick(BROWSER.other, BROWSER.launches).out).toBe(
      "Chromium fails a headless launch (the smoke run shows the tool's): <run>/chrome: exit 3: last\nexit 1\n",
    );
  });
  test("keeps a Chrome that aborts with another FATAL line", () => {
    expect.assertions(1);
    expect(pick(BROWSER.fatal, BROWSER.launches)).toEqual({
      out: "Chromium fails a headless launch (the smoke run shows the tool's): <run>/chrome: exit 134: [9:9:1128/081913.500104:FATAL:content/browser/gpu/gpu_process_host.cc:1001] GPU process died\nexit 1\n",
      installed: false,
    });
  });
  test("installs no headless shell for a Chrome that fails for another reason", () => {
    expect.assertions(1);
    expect(pick(BROWSER.other, BROWSER.launches).installed).toBe(false);
  });
  test("keeps full Chrome when the headless shell cannot be installed", () => {
    expect.assertions(1);
    expect(pick(BROWSER.singleton).out.split("\n").slice(-3)).toEqual([
      "Chrome's headless shell: not installed",
      "exit 1",
      "",
    ]);
  });
  test("keeps full Chrome when the headless shell fails a launch too", () => {
    expect.assertions(1);
    expect(pick(BROWSER.singleton, BROWSER.other).out.split("\n").slice(-3)).toEqual([
      "Chrome's headless shell fails a launch too: <run>/chrome-headless-shell: exit 3: last",
      "exit 1",
      "",
    ]);
  });
});

describe("writable", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/cloud-test-`);
    mkdirSync(`${dir}/ro`, { mode: 0o500 });
  });
  afterAll(() => {
    chmodSync(`${dir}/ro`, 0o700);
    rmSync(dir, { recursive: true, force: true });
  });

  test("answers yes for a missing path under a directory that takes a file", () => {
    expect.assertions(1);
    expect(bash('writable "$1"', [`${dir}/missing/.config`], {})).toBe("yes");
  });
  test("leaves no probe file", () => {
    expect.assertions(1);
    bash('writable "$1"', [dir], {});
    expect(readdirSync(dir)).toEqual(["ro"]);
  });
  // As root any directory takes a file: these tests run as a user
  test("answers no for a directory that takes no file", () => {
    expect.assertions(1);
    expect(bash('writable "$1"', [`${dir}/ro/.config`], {})).toBe("no");
  });
});

describe("no_chrome", () => {
  test("leaves the chrome engines out", () => {
    expect.assertions(1);
    expect(bash('no_chrome "$1"', ["bun,chrome,node,chrome-maglev,chrome-turbolev"], {})).toBe(
      "bun,node\n",
    );
  });
  test("gives bun and node when none is left", () => {
    expect.assertions(1);
    expect(bash('no_chrome "$1"', ["chrome,chrome-maglev"], {})).toBe("bun,node\n");
  });
  test("keeps an engine whose name only starts like one", () => {
    expect.assertions(1);
    expect(bash('no_chrome "$1"', ["chromeless,chrome"], {})).toBe("chromeless\n");
  });
});

describe("words", () => {
  test("quotes a word bash would read otherwise, so it reads back as the same words", () => {
    expect.assertions(1);
    const words = ["bun", "--cases=^(?!mem)", "it's two", "--engines=bun,node"];
    expect(bash(String.raw`eval "set -- $(words "$@")"; printf "%s\n" "$@"`, words, {})).toBe(
      `${words.join("\n")}\n`,
    );
  });
  test("leaves plain words bare", () => {
    expect.assertions(1);
    expect(bash('words "$@"', ["bun", "--rounds=999", "'x'"], {})).toBe(
      String.raw`bun --rounds=999 ''\''x'\'''`,
    );
  });
});

describe("cpu_model", () => {
  test("names the first model name of /proc/cpuinfo", () => {
    expect.assertions(1);
    const first = /^model name\s*: (?<model>.*)$/mu.exec(readFileSync("/proc/cpuinfo", "utf8"));
    expect(bash("cpu_model", [], {})).toBe(first?.groups?.["model"] ?? "?");
  });
});

/** run.sh --dry-run with `args`: its exit code, stdout and stderr's first line. */
const dryRun = (...args: string[]): { code: number | null; out: string; error: string } => {
  const done = Bun.spawnSync(["bash", RUN, "--dry-run", ...args], {
    env: { PATH: Bun.env["PATH"] ?? "/usr/bin:/bin", HOME: tmpdir() },
  });
  return {
    code: done.exitCode,
    out: done.stdout.toString(),
    error: done.stderr.toString().split("\n", 1)[0],
  };
};
/**
 * The words of the dry run's command line that `marker` (e.g. "--mode=confirm") is in, read by
 * bash.
 */
const command = (out: string, marker: string): string[] => {
  const line = out.split("\n").find((each) => each.includes(marker)) ?? "";
  const text = line.slice(line.indexOf("bun "));
  return bash(String.raw`eval "set -- $1"; printf "%s\n" "$@"`, [text.split(";")[0]], {})
    .split("\n")
    .slice(0, -1);
};
/** A command line's value of option `name` (--name=value). */
const valueOf = (words: string[], name: string): string | undefined =>
  words.find((word) => word.startsWith(`--${name}=`))?.slice(name.length + 3);
/** Option `name`'s value on the dry run's command line that `marker` is in. */
const optionIn = (out: string, marker: string, name: string): string | undefined =>
  valueOf(command(out, marker), name);
/** The validation's timed runs as listed: [run, engines, cases, name] in their order. */
const arms = (out: string): (string | undefined)[][] =>
  out
    .split("\n")
    .filter((line) => / {4}[ab][12]?, the (?:control|profile): .* --mode=confirm /u.test(line))
    .map((line) => {
      const words = command(line, "--mode=confirm");
      return [
        line.trim().split(",", 1)[0],
        valueOf(words, "engines"),
        valueOf(words, "cases"),
        valueOf(words, "name"),
      ];
    });

describe("run.sh --dry-run", () => {
  // Regression: a variable that only a later step sets stopped the listing (set -u)
  test("lists every step and exits 0", () => {
    expect.assertions(2);
    const { code, out } = dryRun();
    expect(code).toBe(0);
    expect(out).toContain("\n11. pack bench/records/");
  });
  test("runs the four engines without mem by default: smoke, plan and the timed run", () => {
    expect.assertions(1);
    const { out } = dryRun();
    expect(
      ["--mode=smoke", " plan store", "--mode=confirm"].map((marker) => {
        const words = command(out, marker);
        return [valueOf(words, "engines"), valueOf(words, "cases")];
      }),
    ).toEqual(Array.from({ length: 3 }, () => ["bun,node,chrome,chrome-maglev", "^(?!mem)"]));
  });
  // As the tool reads --cases (run.ts `selection`): every case but the mem group's
  test("leaves out the mem group's cases and no other by default", () => {
    expect.assertions(1);
    const { out } = dryRun();
    const cases = new RegExp(optionIn(out, "--mode=confirm", "cases") ?? "", "u");
    const all: string[] = Object.values(GROUPS).flatMap(({ cases: names }) => names);
    expect(all.filter((caseName) => !cases.test(caseName))).toEqual([...GROUPS.mem.cases]);
  });
  test("lets the budget, not --rounds, stop the timed run", () => {
    expect.assertions(1);
    const { out } = dryRun();
    expect(optionIn(out, "--mode=confirm", "rounds")).toBe("999");
  });
  test("passes --engines and --cases to the engine checks, smoke, plan and timed run", () => {
    expect.assertions(2);
    const { out } = dryRun("--engines=chrome,chrome-maglev", "--cases=^read");
    expect(command(out, "bench/tool/bench.ts engines ").slice(3)).toEqual([
      "chrome",
      "chrome-maglev",
    ]);
    expect(
      ["--mode=smoke", " plan store", "--mode=confirm"].map((marker) => {
        const words = command(out, marker);
        return [valueOf(words, "engines"), valueOf(words, "cases")];
      }),
    ).toEqual(Array.from({ length: 3 }, () => ["chrome,chrome-maglev", "^read"]));
  });
  test("refuses engines that are no comma-separated names, and an empty regex", () => {
    expect.assertions(2);
    expect(dryRun("--engines=bun node").code).toBe(2);
    expect(dryRun("--cases=").code).toBe(2);
  });
});

/** The suite and columns of the dry run's command line that `marker` is in, from its verb on. */
const suiteOf = (out: string, marker: string): string[] => {
  const words = command(out, marker);
  return words.slice(
    2,
    words.findIndex((word) => word.startsWith("--")),
  );
};

describe("run.sh --dry-run --suite", () => {
  test("runs store's signals and klass by default in the smoke run, plan, and timed run", () => {
    expect.assertions(1);
    const { out } = dryRun();
    expect(
      ["--mode=smoke", "bench.ts plan ", "--mode=confirm"].map((marker) => suiteOf(out, marker)),
    ).toEqual([
      ["run", "store", "signals", "klass"],
      ["plan", "store", "signals", "klass"],
      ["run", "store", "signals", "klass"],
    ]);
  });
  test("runs selftest's base, up2, up5, up10, and down5 with --suite=selftest", () => {
    expect.assertions(1);
    const { out } = dryRun("--suite=selftest");
    const columns = ["base", "up2", "up5", "up10", "down5"];
    expect(
      ["--mode=smoke", "bench.ts plan ", "--mode=confirm"].map((marker) => suiteOf(out, marker)),
    ).toEqual([
      ["run", "selftest", ...columns],
      ["plan", "selftest", ...columns],
      ["run", "selftest", ...columns],
    ]);
  });
  test("lists the suite's records among what it packs", () => {
    expect.assertions(1);
    expect(dryRun("--suite=selftest", "--name=v").out).toContain(
      "selftest/v{,-smoke,-smoke2,-fallback}.*",
    );
  });
  test("lists the suite's abba records among what it packs", () => {
    expect.assertions(1);
    expect(dryRun("--suite=selftest", "--validate=abba", "--name=v").out).toContain(
      "selftest/v-{a1,b1,b2,a2,smoke,smoke2}.*",
    );
  });
  test("refuses another suite", () => {
    expect.assertions(1);
    const { code, error } = dryRun("--suite=ref");
    expect([code, error]).toEqual([2, "run.sh: --suite: store or selftest"]);
  });
});

describe("run.sh --dry-run --validate", () => {
  test("runs the control, then the profile, as <name>-a and <name>-b", () => {
    expect.assertions(1);
    expect(arms(dryRun("--validate", "--name=v").out)).toEqual([
      ["a", "bun,node,chrome,chrome-maglev", ".", "v-a"],
      ["b", "chrome,chrome-maglev", "^(?!mem)", "v-b"],
    ]);
  });
  test("runs the control, the profile twice, then the control with abba, as <name>-a1 to -a2", () => {
    expect.assertions(1);
    const control = ["bun,node,chrome,chrome-maglev", "."];
    const profile = ["chrome,chrome-maglev", "^(?!mem)"];
    expect(arms(dryRun("--validate=abba", "--name=v").out)).toEqual([
      ["a1", ...control, "v-a1"],
      ["b1", ...profile, "v-b1"],
      ["b2", ...profile, "v-b2"],
      ["a2", ...control, "v-a2"],
    ]);
  });
  test("runs the profile first with ba", () => {
    expect.assertions(1);
    expect(arms(dryRun("--validate=ba", "--name=v").out).map(([run]) => run)).toEqual(["b", "a"]);
  });
  test("gives each timed run the whole budget", () => {
    expect.assertions(1);
    const { out } = dryRun("--validate", "--minutes=4");
    expect(
      out
        .split("\n")
        .filter((line) => line.includes("--mode=confirm"))
        .map((line) => optionIn(line, "--mode=confirm", "budget")),
    ).toEqual(["4m", "4m"]);
  });
  test("smoke-runs and plans the control's engines and cases, and plans the profile", () => {
    expect.assertions(2);
    const { out } = dryRun("--validate");
    const smoke = command(out, "--mode=smoke");
    expect([valueOf(smoke, "engines"), valueOf(smoke, "cases")]).toEqual([
      "bun,node,chrome,chrome-maglev",
      ".",
    ]);
    expect(
      out
        .split("\n")
        .filter((line) => line.includes(" plan store "))
        .map((line) => optionIn(line, " plan store ", "engines")),
    ).toEqual(["bun,node,chrome,chrome-maglev", "chrome,chrome-maglev"]);
  });
  test("lists both records among what it packs", () => {
    expect.assertions(1);
    expect(dryRun("--validate", "--name=v").out).toContain("store/v-{a,b,smoke,smoke2}.*");
  });
  test("lists abba's four records among what it packs", () => {
    expect.assertions(1);
    expect(dryRun("--validate=abba", "--name=v").out).toContain(
      "store/v-{a1,b1,b2,a2,smoke,smoke2}.*",
    );
  });
  // A renamed option or value would leave a session's prompt with a usage error
  test("takes the session prompts' run.sh options", () => {
    expect.assertions(1);
    const options = ["prompt.txt", "prompt-validate.txt"].map((file) => {
      const prompt = readFileSync(`${import.meta.dir}/../cloud/${file}`, "utf8");
      return /`bash bench\/cloud\/run\.sh (?<args>[^`]*)`/u.exec(prompt)?.groups?.["args"] ?? "";
    });
    expect(options.map((args) => dryRun(...args.replaceAll("NAME", "n").split(" ")).code)).toEqual([
      0, 0,
    ]);
  });
  test("refuses another order, and --engines or --cases beside it", () => {
    expect.assertions(1);
    expect(
      [["--validate=abc"], ["--validate", "--engines=bun"], ["--validate", "--cases=."]].map(
        (args) => dryRun(...args).error,
      ),
    ).toEqual([
      "run.sh: --validate: ab, ba, or abba, the order of the control (a) and the profile (b)",
      "run.sh: --validate sets each timed run's engines and cases: not with --engines or --cases",
      "run.sh: --validate sets each timed run's engines and cases: not with --engines or --cases",
    ]);
  });
});

/** A file's text; "" where there is none. */
const textOf = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

/** What run.sh did in a checkout with the tool faked (`fakeRun`). */
interface Faked {
  code: number | null;
  /** stderr's first line. */
  error: string;
  /** The tool's command lines, each from its command on (bench/tool/bench.ts left out). */
  calls: string[][];
  log: string;
  /** The tarball's file names. */
  packed: string[];
  /** curl's command lines (every download). */
  curls: string;
}

// The runtimes and the tool, faked: `bun` answers run.sh's version, install and Playwright-pin
// calls (any other -e runs the real bun), and as bench/tool/bench.ts logs its words, writes the
// record a `run` names under its suite's directory and exits 1 where they match FAKE_FAIL,
// printing FAKE_OUT
const FAKES = {
  bun: [
    "#!/usr/bin/env bash",
    "case $1 in",
    "  --version) echo 1.0.0; exit 0 ;;",
    "  --revision) echo 1.0.0-fake; exit 0 ;;",
    "  install) exit 0 ;;",
    '  -e) [[ $2 == *browsers.json* ]] && { echo "1000 140.0.0.0 /nonexistent"; exit 0; }; exec "$REAL_BUN" "$@" ;;',
    "esac",
    "shift",
    String.raw`(IFS=$'\x1f'; printf '%s\n' "$*") >>"$FAKE_CALLS"`,
    'for a; do [[ $a == --name=* ]] && name=$(sed s/^--name=// <<<"$a"); done',
    'if [ "$1" = run ]; then mkdir -p "bench/records/$2" && : >"bench/records/$2/$name.json" && : >"bench/records/$2/$name.txt"; fi',
    'if [ -n "$FAKE_FAIL" ] && [[ "$*" =~ $FAKE_FAIL ]]; then [ -z "$FAKE_OUT" ] || cat "$FAKE_OUT"; exit 1; fi',
    "",
  ].join("\n"),
  node: "#!/usr/bin/env bash\necho v20.0.0\n",
  "systemd-run": "#!/usr/bin/env bash\n",
  curl: '#!/usr/bin/env bash\necho "$*" >>"$FAKE_CURLS"; exit 7\n',
};

/**
 * run.sh with `args` in a checkout of its own (bench/cloud the kit's files) whose runtimes and tool
 * are faked (`FAKES`), under `env` and after `before` (given the checkout).
 */
const fakeRun = (
  args: string[],
  env: Record<string, string> = {},
  before?: (root: string) => void,
): Faked => {
  const root = mkdtempSync(`${tmpdir()}/cloud-run-`);
  try {
    for (const dir of ["bin", "home", ".github", "bench/cloud", "bench/tool"])
      mkdirSync(`${root}/${dir}`, { recursive: true });
    for (const [name, script] of Object.entries(FAKES)) {
      writeFileSync(`${root}/bin/${name}`, script);
      chmodSync(`${root}/bin/${name}`, 0o755);
    }
    writeFileSync(`${root}/.bun-version`, "1.0.0\n");
    writeFileSync(`${root}/.github/.node-version`, "20.0.0\n");
    writeFileSync(`${root}/bench/tool/bench.ts`, "");
    for (const file of ["run.sh", "lib.sh"])
      symlinkSync(`${import.meta.dir}/../cloud/${file}`, `${root}/bench/cloud/${file}`);
    before?.(root);
    const done = Bun.spawnSync(["bash", `${root}/bench/cloud/run.sh`, ...args], {
      cwd: root,
      env: {
        PATH: `${root}/bin:/usr/bin:/bin`,
        HOME: `${root}/home`,
        PLAYWRIGHT_BROWSERS_PATH: `${root}/browsers`,
        REAL_BUN: process.execPath,
        FAKE_CALLS: `${root}/calls.txt`,
        FAKE_CURLS: `${root}/curls.txt`,
        ...env,
      },
    });
    const name = valueOf(args, "name") ?? "";
    const tgz = `${root}/bench/records/${name}.tgz`;
    return {
      code: done.exitCode,
      error: done.stderr.toString().split("\n", 1)[0],
      calls: textOf(`${root}/calls.txt`)
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => line.split("\u001F")),
      log: textOf(`${root}/bench/records/${name}/runner.log`),
      packed: existsSync(tgz)
        ? Bun.spawnSync(["tar", "-tzf", tgz])
            .stdout.toString()
            .split("\n")
            .filter((line) => line !== "")
        : [],
      curls: textOf(`${root}/curls.txt`),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};
/** The timed runs among the tool's command lines: [name, engines, cases, budget] in their order. */
const timedRuns = (calls: string[][]): (string | undefined)[][] =>
  calls
    .filter((words) => words.includes("--mode=confirm"))
    .map((words) => ["name", "engines", "cases", "budget"].map((name) => valueOf(words, name)));
/** A Chrome that run.sh never launches (CHROMIUM set: no download, no launch check). */
const OWN = { CHROMIUM: "/nonexistent/chrome" };

describe("run.sh --validate, the tool faked", () => {
  test("runs the profile, then the control with ba, each on the whole budget", () => {
    expect.assertions(1);
    expect(timedRuns(fakeRun(["--validate=ba", "--name=v", "--minutes=4"], OWN).calls)).toEqual([
      ["v-b", "chrome,chrome-maglev", "^(?!mem)", "4m"],
      ["v-a", "bun,node,chrome,chrome-maglev", ".", "4m"],
    ]);
  });
  test("plans the control's engines and cases, then the profile's", () => {
    expect.assertions(1);
    const { calls } = fakeRun(["--validate", "--name=v"], OWN);
    expect(
      calls
        .filter(([verb]) => verb === "plan")
        .map((words) => [valueOf(words, "engines"), valueOf(words, "cases")]),
    ).toEqual([
      ["bun,node,chrome,chrome-maglev", "."],
      ["chrome,chrome-maglev", "^(?!mem)"],
    ]);
  });
  test("exits 0 when both timed runs finish", () => {
    expect.assertions(1);
    expect(fakeRun(["--validate", "--name=v"], OWN).code).toBe(0);
  });
  test("exits 1 when either timed run fails", () => {
    expect.assertions(1);
    expect(fakeRun(["--validate", "--name=v"], { ...OWN, FAKE_FAIL: "--name=v-a( |$)" }).code).toBe(
      1,
    );
  });
  test("packs both records", () => {
    expect.assertions(1);
    expect(
      fakeRun(["--validate", "--name=v"], OWN)
        .packed.filter((file) => /^store\/v-[ab]\./u.test(file))
        .toSorted(),
    ).toEqual(["store/v-a.json", "store/v-a.txt", "store/v-b.json", "store/v-b.txt"]);
  });
  test("leaves the chrome engines out of the profile too when the smoke run fails with them", () => {
    expect.assertions(1);
    const { calls } = fakeRun(["--validate", "--name=v"], {
      ...OWN,
      FAKE_FAIL: "--mode=smoke .*chrome",
    });
    expect(timedRuns(calls).map(([, engines]) => engines)).toEqual(["bun,node", "bun,node"]);
  });
  test("runs abba's four timed runs in order, each on the whole budget", () => {
    expect.assertions(1);
    const control = ["bun,node,chrome,chrome-maglev", ".", "4m"];
    const profile = ["chrome,chrome-maglev", "^(?!mem)", "4m"];
    expect(timedRuns(fakeRun(["--validate=abba", "--name=v", "--minutes=4"], OWN).calls)).toEqual([
      ["v-a1", ...control],
      ["v-b1", ...profile],
      ["v-b2", ...profile],
      ["v-a2", ...control],
    ]);
  });
  test("packs abba's four records", () => {
    expect.assertions(1);
    expect(
      fakeRun(["--validate=abba", "--name=v"], OWN)
        .packed.filter((file) => /^store\/v-[ab]\d\./u.test(file))
        .toSorted(),
    ).toEqual(
      ["a1", "a2", "b1", "b2"].flatMap((run) => [`store/v-${run}.json`, `store/v-${run}.txt`]),
    );
  });
  test("refuses a name whose profile record exists", () => {
    expect.assertions(1);
    const { code } = fakeRun(["--validate", "--name=v", "--dry-run"], {}, (root) => {
      mkdirSync(`${root}/bench/records/store`, { recursive: true });
      writeFileSync(`${root}/bench/records/store/v-b.json`, "{}");
    });
    expect(code).toBe(2);
  });
  test("refuses a name whose last abba record exists", () => {
    expect.assertions(1);
    const { code, error } = fakeRun(["--validate=abba", "--name=v", "--dry-run"], {}, (root) => {
      mkdirSync(`${root}/bench/records/store`, { recursive: true });
      writeFileSync(`${root}/bench/records/store/v-a2.json`, "{}");
    });
    expect([code, error]).toEqual([
      2,
      "run.sh: bench/records/v or its records exist: another --name",
    ]);
  });
});

describe("run.sh --suite, the tool faked", () => {
  test("packs the suite's records from its own directory", () => {
    expect.assertions(1);
    expect(
      fakeRun(["--name=n", "--suite=selftest", "--engines=bun,node"])
        .packed.filter((file) => file.startsWith("selftest/"))
        .toSorted(),
    ).toEqual([
      "selftest/n-smoke.json",
      "selftest/n-smoke.txt",
      "selftest/n.json",
      "selftest/n.txt",
    ]);
  });
  test("names the suite's record in its done line", () => {
    expect.assertions(1);
    expect(fakeRun(["--name=n", "--suite=selftest", "--engines=bun,node"]).log).toContain(
      " done: engines bun,node, record bench/records/selftest/n.txt\n",
    );
  });
  test.each([
    ["ab", ["a", "b"]],
    ["abba", ["a1", "a2", "b1", "b2"]],
  ])("packs --validate=%s's records from the suite's directory", (order, runs) => {
    expect.assertions(1);
    expect(
      fakeRun([`--validate=${order}`, "--name=v", "--suite=selftest"], OWN)
        .packed.filter((file) => /^selftest\/v-[ab]\d?\./u.test(file))
        .toSorted(),
    ).toEqual(runs.flatMap((run) => [`selftest/v-${run}.json`, `selftest/v-${run}.txt`]));
  });
  test("names the suite's records in the validation's done line", () => {
    expect.assertions(1);
    const { log } = fakeRun(["--validate=abba", "--name=v", "--suite=selftest"], OWN);
    const done = log.split("\n").find((line) => line.includes(" done: order abba")) ?? "";
    const records = [...done.matchAll(/record (?<file>\S+\.txt)/gu)].map(
      ({ groups }) => groups?.["file"],
    );
    expect(records).toEqual(
      ["a1", "b1", "b2", "a2"].map((run) => `bench/records/selftest/v-${run}.txt`),
    );
  });
  test("refuses a name whose record exists in the suite's directory", () => {
    expect.assertions(1);
    const { code, error } = fakeRun(["--name=n", "--suite=selftest", "--dry-run"], {}, (root) => {
      mkdirSync(`${root}/bench/records/selftest`, { recursive: true });
      writeFileSync(`${root}/bench/records/selftest/n.json`, "{}");
    });
    expect([code, error]).toEqual([
      2,
      "run.sh: bench/records/n or its records exist: another --name",
    ]);
  });
});

describe("run.sh, the tool faked", () => {
  test("fetches no Chromium without a chrome engine", () => {
    expect.assertions(2);
    const { code, curls } = fakeRun(["--name=n", "--engines=bun,node"]);
    expect(code).toBe(0);
    expect(curls).toBe("");
  });
  test("runs a refused timed run's fallback on the same cases", () => {
    expect.assertions(1);
    const dir = mkdtempSync(`${tmpdir()}/cloud-refusal-`);
    try {
      writeFileSync(`${dir}/refusal.txt`, refusal());
      const { calls } = fakeRun(["--name=n"], {
        ...OWN,
        FAKE_FAIL: "--mode=confirm .*--budget=20m",
        FAKE_OUT: `${dir}/refusal.txt`,
      });
      expect(timedRuns(calls)[1]?.slice(0, 3)).toEqual(["n-fallback", "bun,node", "^(?!mem)"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("logs each step's command line so that bash reads it back as the same words", () => {
    expect.assertions(1);
    const { calls, log } = fakeRun(["--name=n"], OWN);
    const line = log.split("\n").find((each) => each.includes(" confirm: bun ")) ?? "";
    const logged = line.slice(line.indexOf("bun "));
    // bun and bench/tool/bench.ts first: the fake logs the words after them
    const read = bash(String.raw`eval "set -- $1"; printf "%s\n" "$@"`, [logged], {}).split("\n");
    const confirm = calls.find((words) => words.includes("--mode=confirm"));
    expect<string[] | undefined>(read.slice(2, -1)).toEqual(confirm);
  });
  test("refuses a --cases regex the tool cannot compile", () => {
    expect.assertions(1);
    expect(fakeRun(["--name=n", "--cases=("], OWN).code).toBe(2);
  });
});
