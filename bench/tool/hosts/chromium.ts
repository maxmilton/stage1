// Chromium (Playwright) for the page engines (engines.ts): launch with the engine's switches, the page
// a bundle runs in (`open`: COOP/COEP, 5 µs timers), and the effective V8 flags of every renderer.
// `--js-flags=--print-flag-values` makes each V8-initialising renderer print its flag values once
// at startup to the browser's stdout; Playwright's `launch` hides that stream, so this uses
// launchServer + connect and reads the server process's stdout.

// oxlint-disable node/no-process-env -- CHROMIUM=<exe> overrides Playwright's build
// oxlint-disable node/no-sync -- one-off reads when an engine is checked

import { readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import { HOST_ENV } from "../config.ts";
import { clientCore, targetOf } from "./browsers.ts";

/**
 * The flag lines the checks read (engines.ts wantedFlags): every renderer prints one of each;
 * `--print-flag-values` counts the dumps.
 */
export const TIER_LINE =
  /^--(?:no-)?(?:turbolev|turbofan|maglev|sparkplug|concurrent-recompilation|expose-gc|print-flag-values)$|^--max-valid-polymorphic-map-count=\d+$|^--max-opt=\d+$/u;

/** Counts of TIER_LINE lines in a flag dump text. */
export const tierLines = (text: string): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const line of text.split("\n"))
    if (TIER_LINE.test(line)) counts[line] = (counts[line] ?? 0) + 1;
  return counts;
};

export interface Chrome {
  browser: Browser;
  /** The switches the browser was launched with (beyond Playwright's own). */
  args: string[];
  fieldTrials: boolean;
  /** Each tier line seen on stdout and how often (one per renderer that initialised V8). */
  flagCounts: () => Record<string, number>;
  /** Everything the browser printed to stdout and stderr so far, when launched with `keep`. */
  stdout: () => string;
  stderr: () => string;
  /** The browser process's pid (lock.ts schedOf attributes its tree to the engine). */
  pid: number | undefined;
  /** Settles when the browser process exits (its connection outlives it) or disconnects. */
  closed: Promise<true>;
  close: () => Promise<void>;
}

export interface ChromeLaunch {
  /** Keep the field-trial testing config (drop Playwright's --disable-field-trial-config). */
  fieldTrials: boolean;
  /** V8 flags after --expose-gc (the engine's tier, explicit). */
  jsFlags: readonly string[];
  /**
   * V8 flags after --print-flag-values: the unknown-flag probe, last so that a V8 that stops
   * parsing at an unknown flag would still apply every other one (Chrome 158's parses on).
   */
  last?: readonly string[];
  keep?: boolean;
}

/** How many of the browser's stderr lines a failed launch's text keeps (`launchText`). */
export const STDERR_LINES = 10;

/** A crash dump's lines in a browser's stderr: stack frames, register rows, its end marker. */
const DUMP =
  /^\s*(?:#\d+ 0x[0-9a-f]+\b|(?:[a-z0-9]{2,3}: [0-9a-f]{16}\s*)+$|\[end of stack trace\])/u;

/**
 * An error's first line, and, when it carries Playwright's browser log (a launch that failed: the
 * browser exited or closed its pipe; the log's last 150 lines, stdout's included), the browser's
 * stderr lines in it without a crash dump's (the cause, such as a FATAL line, comes before the
 * dump), at most STDERR_LINES: the first ones and the last 3; then its exit and the launch argv,
 * on one line (" | ").
 */
export const launchText = (error: unknown): string => {
  const [first = "", ...rest] = String(error).split("\n");
  const pick = (pattern: RegExp): string[] =>
    rest.flatMap((line) => pattern.exec(line)?.groups?.["text"] ?? []);
  const stderr = pick(/^\[pid=\d+\]\[err\] (?<text>.*)$/u);
  const exit = pick(/^\[pid=\d+\] <(?<text>process did exit: .*)>$/u);
  const argv = pick(/^<launching> (?<text>.*)$/u);
  if (stderr.length + exit.length + argv.length === 0) return first;
  const told = stderr.filter((line) => !DUMP.test(line));
  const kept =
    told.length > STDERR_LINES
      ? [...told.slice(0, STDERR_LINES - 3), "…", ...told.slice(-3)]
      : told;
  const dump = stderr.length - told.length;
  return [
    first,
    `stderr (${Math.min(told.length, STDERR_LINES)} of ${stderr.length} lines in Playwright's log${dump > 0 ? `, ${dump} of a crash dump left out` : ""}): ${kept.join(" | ") || "-"}`,
    ...exit,
    ...argv.map((text) => `argv: ${text}`),
  ].join(" | ");
};

/** The Chromium executable the page engines launch (CHROMIUM=<exe> or Playwright's build). */
export const chromiumPath = (): string => {
  const chosen = process.env["CHROMIUM"];
  return chosen !== undefined && chosen !== "" ? chosen : chromium.executablePath();
};

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * Chrome's headless shell (Chrome for Testing's `chrome-headless-shell`, Playwright's
 * chromium-headless-shell), by its real path's file name: its `--version` prints the full build's
 * line, so the version gate marks it by name (checks.ts `identity`).
 */
export const isShell = (exe: string): boolean => basename(real(exe)) === "chrome-headless-shell";

/**
 * A chrome engine's notes when CHROMIUM=<exe> (`chosen`) is another build than Playwright's own
 * (`own`, by real path; `pinned`: its version): the version gate and `compare` key on the version
 * alone, so the records compare only with records of this build. The headless shell's says how it
 * differs (bench/METHODOLOGY.md "Chrome's headless shell").
 */
export const overrideNotes = (chosen: string | undefined, own: string, pinned: string): string[] =>
  chosen === undefined || chosen === "" || real(chosen) === real(own)
    ? []
    : [
        `CHROMIUM=${chosen}: not Playwright's pinned build (Chromium ${pinned})${isShell(chosen) ? ": Chrome's headless shell (no field-trial testing config, one renderer per page)" : ""}: compare only with records of this build`,
      ];

/** `overrideNotes` for this process's CHROMIUM and the client's Playwright. */
export const chromiumNotes = (): string[] => {
  const pins = readFileSync(`${clientCore()}/browsers.json`, "utf8");
  return overrideNotes(
    process.env["CHROMIUM"],
    chromium.executablePath(),
    targetOf(pins, "chromium").browserVersion,
  );
};

export const launchChrome = async ({
  fieldTrials,
  jsFlags,
  last = [],
  keep = false,
}: ChromeLaunch): Promise<Chrome> => {
  const chosen = process.env["CHROMIUM"];
  const args = [
    `--js-flags=${["--expose-gc", ...jsFlags, "--print-flag-values", ...last].join(",")}`,
    "--enable-precise-memory-info",
  ];
  const server = await chromium.launchServer({
    channel: "chromium",
    // The hosts' fixed environment. Its DBUS_SESSION_BUS_ADDRESS=disabled: keeps the browser
    // process in the run's cgroup: it otherwise moves itself into its own systemd scope over the
    // session bus (app-org.chromium.Chromium-<pid>.scope), where its CPU would count as others' load
    // and the run's memory cap, CPUWeight and AllowedCPUs miss it
    env: HOST_ENV,
    ...(chosen !== undefined && chosen !== "" && { executablePath: chosen }),
    ...(fieldTrials && { ignoreDefaultArgs: ["--disable-field-trial-config"] }),
    args,
  });
  const counts: Record<string, number> = {};
  let kept = "";
  let keptErr = "";
  let partial = "";
  server.process().stdout?.on("data", (chunk: Buffer) => {
    const text = partial + chunk.toString();
    if (keep) kept += chunk.toString();
    const complete = text.split("\n");
    partial = complete.pop() ?? "";
    for (const line of complete) if (TIER_LINE.test(line)) counts[line] = (counts[line] ?? 0) + 1;
  });
  if (keep) {
    server.process().stderr?.on("data", (chunk: Buffer) => {
      keptErr += chunk.toString();
    });
  }
  const browser = await chromium.connect(server.wsEndpoint());
  const gone = Promise.withResolvers<true>();
  server.on("close", () => {
    gone.resolve(true);
  });
  browser.on("disconnected", () => {
    gone.resolve(true);
  });
  return {
    browser,
    args: [...(fieldTrials ? ["(field trials on)"] : []), ...args],
    fieldTrials,
    flagCounts: () => ({ ...counts }),
    stdout: () => kept,
    stderr: () => keptErr,
    pid: server.process().pid,
    closed: gone.promise,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
};

/** The page's URL and its HTML up to the bundle, which starts on line 1 (diag maps positions). */
export const PAGE_URL = "http://localhost:9/";
const HOST =
  'globalThis.benchEngine="chromium";globalThis.benchHeap=()=>performance.memory.usedJSHeapSize;globalThis.benchReport=(rows,error)=>{globalThis.benchError=error;globalThis.benchResult=rows}';
export const PAGE_HEAD = `<!doctype html><html><head></head><body><script>${HOST}</script><script type="module">`;

/**
 * A cross-origin isolated page (5 µs timers) whose module script calls `benchReport` when done;
 * `before` runs on the new page before it loads (diag: start a CPU profile).
 */
export const open = async (
  browser: Browser,
  js: string,
  before?: (page: Page) => Promise<void>,
): Promise<Page> => {
  const page = await browser.newPage();
  const html = `${PAGE_HEAD}${js}</script></body></html>`;
  await before?.(page);
  await page.route(PAGE_URL, (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
      body: html,
    }),
  );
  // Only the commit: the bench runs in the page's module script, and run.ts times it out
  await page.goto(PAGE_URL, { waitUntil: "commit" });
  return page;
};

/** Evaluates `script` (statements ending in an expression) in a fresh page; returns its value. */
export const evaluateIn = async <T>(browser: Browser, script: string): Promise<T> => {
  const page = await browser.newPage();
  try {
    return (await page.evaluate(script)) as T;
  } finally {
    await page.close();
  }
};
