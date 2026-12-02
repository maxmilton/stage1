// Firefox and WebKit (Playwright) for the browser engines (engines.ts): where each runs, how it
// starts, and the pages a bundle runs in.
// - Target: the revision and browserVersion the client's playwright-core pins (browsers.json; the
//   reported version is only a cross-check: older WebKit builds report the same 27.2).
// - Selection (`choosePath`): Playwright's host build at that revision when it starts and reports
//   that version; else a local Playwright image whose version label is the client's (config.ts
//   IMAGE_FLAVOR first), run by its full Id and never pulled; else the engine is unsupported, with
//   both reasons. config.ts BROWSER_PATH (BENCH_BROWSER_PATH=host|container) forces one path.
// - Host: launchServer + connect, so the browser's pid is known; Firefox through a renamed symlink
//   (lock.ts `link`), which ananicy-cpp's "firefox" rule does not name.
// - Container (`podmanArgv`): the client's playwright-core mounted read-only into the image, and
//   pw-server.mjs started there through a renamed node (bench-pw: ananicy-cpp's node rule sets
//   SCHED_IDLE, which every browser process inherited). The host reads its first line, confirms the
//   browser is the image's build of the target revision, and connects. --cgroups=disabled keeps
//   conmon and every container process in the run's scope (memory cap, CPU accounting, idle rules);
//   --network=host lets the browser load the host's page server over loopback, a secure context.
//   The container stops when its stdin closes (`close`, or the run dying), and --rm removes it; a
//   run's start removes owner-labelled containers whose owner is gone (`sweepContainers`).
// - Pages: one Bun.serve per run on 127.0.0.1 (`pageServer`), each page served once with COOP and
//   COEP (cross-origin isolated: Firefox's timers unclamped by its prefs, WebKit's 20 µs).
//   Chromium's page.route breaks isolation in both: Firefox's navigation is interrupted, WebKit's
//   goto times out. Only the page head differs from Chromium's, never the bundle: the size slot
//   ("bun"), Firefox's gc() (TestUtils.gc() queues a collection, and a sync XHR to /gc runs the
//   event loop that does it before gc() returns; a call where majorGCCount did not rise counts as
//   missed) and heap (gcBytes + mallocBytes), and WebKit's none (no hook forces a collection from a
//   page).

// oxlint-disable node/no-sync -- one-off reads and podman calls at selection and run start

import { readFileSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { type Browser, firefox, type Page, webkit } from "@playwright/test";
import {
  BROWSER_PATH,
  BROWSER_START_S,
  BY_TREE,
  HOST_ENV,
  IMAGE_FLAVOR,
  PLAYWRIGHT_IMAGE,
  TOOL,
} from "../config.ts";
import type { TierProbeResult } from "../engines.ts";
import {
  bins,
  link,
  ownerAlive,
  ownerTag,
  pidWhere,
  resetEngineSched,
  type TaskSched,
  treeSched,
} from "../lock.ts";
import { SINK_JS, TIER_JS } from "./tier.ts";

export type BrowserName = "firefox" | "webkit";
const TYPES = { firefox, webkit } as const;
const START_MS = BROWSER_START_S * 1000;

/** `promise`'s value, or undefined after `ms`. */
export const within = async <T>(promise: Promise<T>, ms: number): Promise<T | undefined> => {
  const late = Promise.withResolvers<undefined>();
  const timer = setTimeout(late.resolve, ms);
  try {
    return await Promise.race([promise, late.promise]);
  } finally {
    clearTimeout(timer);
  }
};
const firstLines = (error: unknown): string => String(error).split("\n").slice(0, 4).join(" | ");

/** Closes a page, waiting at most 10 s (a hung browser never answers). */
export const closePage = async (page: Page): Promise<void> => {
  await within(
    page.close().catch(() => null),
    10_000,
  );
};

// ── target and selection ──

/** The client's playwright-core: @playwright/test → playwright → playwright-core, as resolved. */
export const clientCore = (): string => {
  let dir = TOOL;
  for (const name of ["@playwright/test", "playwright", "playwright-core"])
    dir = dirname(Bun.resolveSync(`${name}/package.json`, dir));
  return dir;
};

export interface Target {
  revision: string;
  browserVersion: string;
}

/** What a browsers.json pins for `name` (Linux's build: revisionOverrides are other platforms'). */
export const targetOf = (json: string, name: BrowserName | "chromium"): Target => {
  const { browsers } = JSON.parse(json) as {
    browsers: { name: string; revision: string; browserVersion?: string }[];
  };
  const entry = browsers.find((each) => each.name === name);
  if (entry?.browserVersion === undefined) throw new Error(`browsers.json pins no ${name}`);
  return { revision: entry.revision, browserVersion: entry.browserVersion };
};

export interface Image {
  id: string;
  tags: readonly string[];
  /** Its org.opencontainers.image.version label. */
  version: string | undefined;
}

export const VERSION_LABEL = "org.opencontainers.image.version";

/** The image to run: a `repo` tag whose image's version label is `client`, the `flavor` first. */
export const chooseImage = (
  images: readonly Image[],
  client: string,
  repo: string,
  flavor: string,
): { id: string; tag: string } | undefined => {
  const found = images
    .flatMap(({ id, tags, version }) =>
      version === client
        ? tags.filter((tag) => tag.startsWith(`${repo}:`)).map((tag) => ({ id, tag }))
        : [],
    )
    .toSorted((left, right) => left.tag.localeCompare(right.tag));
  return found.find(({ tag }) => tag.endsWith(`-${flavor}`)) ?? found[0];
};

/** One path's attempt: what it would run (host: the version it reported), or why not. */
export type Attempt = { exe: string; image?: string; version?: string } | { reason: string };

export interface Choice {
  path?: "host" | "container";
  /** host: the executable's real path; container: the image's full Id. */
  exe?: string;
  /** container: the image's tag. */
  image?: string;
  /** host: the version it reported. */
  version?: string;
  /** Why each path before the chosen one (or every path) was skipped. */
  skipped: string[];
}

const OVERRIDES = new Set(["auto", "host", "container"]);

/**
 * The path an engine runs on: the host build when `override` allows it and it starts reporting the
 * target version, then the image (`tryImage` runs only when the host is skipped), else none.
 */
export const choosePath = async (
  override: string,
  target: Target,
  tryHost: () => Promise<Attempt>,
  tryImage: () => Promise<Attempt>,
): Promise<Choice> => {
  if (!OVERRIDES.has(override))
    return { skipped: [`BENCH_BROWSER_PATH=${override}: auto, host or container`] };
  const skipped: string[] = [];
  if (override === "container") skipped.push("host: BENCH_BROWSER_PATH=container");
  else {
    const host = await tryHost();
    if ("reason" in host) skipped.push(`host: ${host.reason}`);
    else if (host.version === target.browserVersion) return { path: "host", ...host, skipped };
    else
      skipped.push(
        `host: version ${host.version}, the client's Playwright pins ${target.browserVersion}`,
      );
  }
  if (override === "host") return { skipped: [...skipped, "container: BENCH_BROWSER_PATH=host"] };
  const image = await tryImage();
  if ("reason" in image) return { skipped: [...skipped, `container: ${image.reason}`] };
  return { path: "container", ...image, skipped };
};

/**
 * Where an engine runs, and the client and target it was chosen for (engines.ts
 * EngineCheck.browser).
 */
export interface Selection extends Choice {
  revision: string;
  target: string;
  /** The client's Playwright version and its playwright-core directory (mounted in a container). */
  client: string;
  core: string;
}

/** launchServer options of an engine: Firefox's prefs, the start timeout. */
const serverOptions = (
  prefs: Readonly<Record<string, boolean | number | string>> | undefined,
): { timeout: number; firefoxUserPrefs?: Record<string, boolean | number | string> } => ({
  timeout: START_MS,
  ...(prefs !== undefined && { firefoxUserPrefs: { ...prefs } }),
});

export interface Launched {
  browser: Browser;
  /** How it started (EngineCheck.launch): the executable and options, or the podman argv. */
  launch: string;
  /** The engine's process roots: the browser (host), or its server inside the container. */
  roots: number[];
  container: boolean;
  /**
   * Settles when the browser is gone: its process exited (host: its launchServer closed; a
   * host browser's connection outlives its process, so isConnected() stays true) or the
   * connection dropped (container).
   */
  closed: Promise<true>;
  close: () => Promise<void>;
}

/** true once `promise` settles, either way. */
const settled = async (promise: Promise<unknown>): Promise<true> => {
  try {
    await promise;
  } catch {
    // settled all the same
  }
  return true;
};
/** Waits for `close` at most 10 s (a hung browser never answers); whether it settled. */
const closeWithin = async (close: Promise<unknown>): Promise<boolean> =>
  (await within(settled(close), 10_000)) ?? false;
/** Whether a browser's `closed` (Launched.closed) settles within `ms`. */
export const goneWithin = async (closed: Promise<true>, ms: number): Promise<boolean> =>
  (await within(closed, ms)) ?? false;

const prefsText = (prefs: Readonly<Record<string, unknown>> | undefined): string =>
  prefs === undefined
    ? ""
    : `; prefs ${Object.entries(prefs)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(" ")}`;

const launchHost = async (
  name: BrowserName,
  exe: string,
  prefs: Readonly<Record<string, boolean | number | string>> | undefined,
): Promise<Launched> => {
  const path = name === "firefox" ? link("firefox", exe) : exe;
  const type = TYPES[name];
  const server = await type.launchServer({
    env: HOST_ENV,
    executablePath: path,
    ...serverOptions(prefs),
  });
  let browser: Browser;
  try {
    browser = await type.connect(server.wsEndpoint(), { timeout: START_MS });
  } catch (error) {
    await server.close();
    throw error;
  }
  const { pid } = server.process();
  if (pid === undefined) {
    await server.close();
    throw new Error(`${name}: launchServer gave no browser pid`);
  }
  const gone = Promise.withResolvers<true>();
  server.on("close", () => {
    gone.resolve(true);
  });
  browser.on("disconnected", () => {
    gone.resolve(true);
  });
  return {
    browser,
    launch: `${path} (Playwright launchServer, the hosts' environment${prefsText(prefs)})`,
    roots: [pid],
    container: false,
    closed: gone.promise,
    close: async () => {
      await closeWithin(browser.close());
      if (!(await closeWithin(server.close()))) await server.kill();
    },
  };
};

/** Where pw-server.mjs and the client's playwright-core are mounted in the container. */
const SERVER_IN = "/stage1-bench/pw-server.mjs";
const CORE_IN = "/stage1-bench/playwright-core";
export const PW_SERVER = `${TOOL}/hosts/pw-server.mjs`;
/** The label every container a run starts carries: its owner, lock.ts ownerTag. */
export const OWNER_LABEL = "stage1-bench.owner";

export interface ContainerSpec {
  podman: string;
  owner: string;
  /** The client's playwright-core; the image's full Id (`exe`) and its tag. */
  selection: { core: string; exe: string; image?: string };
  /** pw-server.mjs's: the browser, its launchServer options JSON, the launch's token. */
  serverArgs: readonly string[];
}

/**
 * The podman command of a container engine: the image by its full Id (a tag can move between the
 * selection and the run). Not --memory or --cpus: they conflict with --cgroups=disabled, and the
 * run's scope limits the container already.
 */
export const podmanArgv = ({ podman, owner, selection, serverArgs }: ContainerSpec): string[] => [
  podman,
  // The hosts' environment has no session bus: podman would warn 8 times, then use cgroupfs
  "--cgroup-manager=cgroupfs",
  "run",
  "--rm",
  "-i",
  "--init",
  "--pull=never",
  "--cgroups=disabled",
  "--network=host",
  // podman's default /dev/shm is 64 MB; a browser's shared memory outgrowing it fails pages
  "--shm-size=1g",
  "--label",
  `${OWNER_LABEL}=${owner}`,
  "-v",
  `${selection.core}:${CORE_IN}:ro`,
  "-v",
  `${PW_SERVER}:${SERVER_IN}:ro`,
  selection.exe,
  "sh",
  "-c",
  `ln -s "$(command -v node)" /tmp/bench-pw && exec /tmp/bench-pw ${SERVER_IN} ${CORE_IN} "$@"`,
  "sh",
  ...serverArgs,
];

/** The hosts' environment less PATH and HOME, which the image sets for itself. */
const CONTAINER_ENV = Object.fromEntries(
  Object.entries(HOST_ENV).filter(([key]) => key !== "PATH" && key !== "HOME"),
);

/** The first line of `stream`. */
const firstLine = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("\n")) {
    // oxlint-disable-next-line no-await-in-loop -- a stream reads chunk by chunk
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  return text.split("\n")[0];
};

let launches = 0;

const launchContainer = async (
  name: BrowserName,
  selection: Selection,
  prefs: Readonly<Record<string, boolean | number | string>> | undefined,
): Promise<Launched> => {
  const { podman } = bins();
  const { exe } = selection;
  if (podman === undefined) throw new Error("podman not on PATH");
  if (exe === undefined) throw new Error(`${name}: no image selected`);
  const owner = ownerTag();
  launches++;
  const token = `${owner}/${launches}`;
  const options = { ...serverOptions(prefs), env: CONTAINER_ENV };
  const argv = podmanArgv({
    podman,
    owner,
    selection: { ...selection, exe },
    serverArgs: [name, JSON.stringify(options), token],
  });
  const child = Bun.spawn(argv, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: HOST_ENV });
  let stderr = "";
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) stderr = (stderr + decoder.decode(chunk)).slice(-4000);
  })();
  const stop = async (): Promise<void> => {
    await child.stdin.end();
    if ((await within(child.exited, 10_000)) === undefined) child.kill("SIGKILL");
  };
  const fail = async (text: string): Promise<never> => {
    await stop();
    const tail = stderr.trim().split("\n").slice(-3).join(" | ");
    throw new Error(`${text}${tail === "" ? "" : ` (podman: ${tail})`}`);
  };
  const line = await within(firstLine(child.stdout), START_MS);
  if (line === undefined || line === "") return fail(`no server line within ${BROWSER_START_S} s`);
  let reply: { ws?: string; exe?: string; error?: string };
  try {
    reply = JSON.parse(line) as typeof reply;
  } catch {
    return fail(`unreadable server line: ${line.slice(0, 200)}`);
  }
  if (reply.error !== undefined) return fail(reply.error);
  const home = `/ms-playwright/${name}-${selection.revision}/`;
  if (reply.ws === undefined || !(reply.exe?.startsWith(home) ?? false))
    return fail(`the image runs ${reply.exe}, not a build under ${home}`);
  let browser: Browser;
  try {
    browser = await TYPES[name].connect(reply.ws, { timeout: START_MS });
  } catch (error) {
    return fail(firstLines(error));
  }
  const root = pidWhere(
    (command) => command.startsWith(`/tmp/bench-pw ${SERVER_IN} `) && command.endsWith(` ${token}`),
  );
  // Without it no thread of the engine is read: its scheduling checks would pass on nothing
  if (root === undefined) {
    await closeWithin(browser.close());
    return fail(`no process runs /tmp/bench-pw ${SERVER_IN} … ${token}`);
  }
  const gone = Promise.withResolvers<true>();
  browser.on("disconnected", () => {
    gone.resolve(true);
  });
  void (async () => {
    await child.exited;
    gone.resolve(true);
  })();
  return {
    browser,
    launch: argv.join(" "),
    roots: [root],
    container: true,
    closed: gone.promise,
    close: async () => {
      await closeWithin(browser.close());
      await stop();
    },
  };
};

/** The engine's browser on its selected path; a container's start resets its tasks' scheduling. */
export const launchBrowserEngine = async (
  name: BrowserName,
  selection: Selection,
  prefs: Readonly<Record<string, boolean | number | string>> | undefined,
): Promise<Launched> => {
  if (selection.path === "host" && selection.exe !== undefined)
    return launchHost(name, selection.exe, prefs);
  if (selection.path !== "container") throw new Error(`${name}: no path selected`);
  const launched = await launchContainer(name, selection, prefs);
  resetEngineSched(launched.roots);
  return launched;
};

const tryHost = async (
  name: BrowserName,
  target: Target,
  prefs: Readonly<Record<string, boolean | number | string>> | undefined,
): Promise<Attempt> => {
  const exe = TYPES[name].executablePath();
  if (!exe.includes(`/${name}-${target.revision}/`))
    return { reason: `Playwright's ${name} is ${exe}, not revision ${target.revision}` };
  let real: string;
  try {
    real = realpathSync(exe);
  } catch {
    return { reason: `${exe} not installed (bun x playwright install ${name})` };
  }
  try {
    const launched = await launchHost(name, real, prefs);
    const version = launched.browser.version();
    await launched.close();
    return { exe: real, version };
  } catch (error) {
    return { reason: firstLines(error) };
  }
};

/** podman's listing and removal calls, at most 10 s each (one can wait on another podman's lock). */
const podmanSync = (argv: string[]): { stdout: string; error?: string } => {
  const out = Bun.spawnSync(argv, { env: HOST_ENV, stderr: "pipe", timeout: 10_000 });
  if (out.exitCode === 0) return { stdout: out.stdout.toString() };
  const said = out.stderr.toString().trim().split("\n").at(-1) ?? "";
  return {
    stdout: "",
    error: `podman ${argv[2]}: ${(out.exitedDueToTimeout ?? false) ? "timed out (10 s)" : said || `exit ${out.exitCode}`}`,
  };
};

const tryImage = (client: string): Attempt => {
  // conmon, rootless podman's processes and the container's own were never checked in the tree
  if (BY_TREE) return { reason: "BENCH_ACCOUNTING=tree runs no container arm" };
  const { podman } = bins();
  if (podman === undefined) return { reason: "podman not on PATH" };
  const listed = podmanSync([podman, "--cgroup-manager=cgroupfs", "images", "--format", "json"]);
  if (listed.error !== undefined) return { reason: listed.error };
  const images = (
    JSON.parse(listed.stdout) as {
      Id: string;
      Names?: string[] | null;
      Labels?: Record<string, string> | null;
    }[]
  ).map(({ Id, Names, Labels }): Image => ({
    id: Id,
    tags: Names ?? [],
    version: Labels?.[VERSION_LABEL],
  }));
  const chosen = chooseImage(images, client, PLAYWRIGHT_IMAGE, IMAGE_FLAVOR);
  return chosen === undefined
    ? {
        reason: `no local ${PLAYWRIGHT_IMAGE} image labelled version ${client} (podman pull ${PLAYWRIGHT_IMAGE}:v${client}-${IMAGE_FLAVOR})`,
      }
    : { exe: chosen.id, image: chosen.tag };
};

/** An engine's path, chosen now (the host attempt launches the browser once: about 0.4 s). */
export const selectPath = async (
  name: BrowserName,
  prefs: Readonly<Record<string, boolean | number | string>> | undefined,
): Promise<Selection> => {
  const core = clientCore();
  const client = (JSON.parse(readFileSync(`${core}/package.json`, "utf8")) as { version: string })
    .version;
  const target = targetOf(readFileSync(`${core}/browsers.json`, "utf8"), name);
  const choice = await choosePath(
    BROWSER_PATH,
    target,
    () => tryHost(name, target, prefs),
    // oxlint-disable-next-line typescript/require-await -- choosePath takes either path async
    async () => tryImage(client),
  );
  return {
    ...choice,
    revision: target.revision,
    target: target.browserVersion,
    client,
    core,
  };
};

/** The host build's own id: Firefox's application.ini BuildID, WebKit's builder date. */
const buildOf = (name: BrowserName, exe: string): string => {
  const [file, pattern] =
    name === "firefox"
      ? [`${dirname(exe)}/application.ini`, /^BuildID=(?<id>\S+)/mu]
      : [`${dirname(exe)}/minibrowser-wpe/README.txt`, /Builder date: (?<id>\S+)/u];
  try {
    return pattern.exec(readFileSync(file, "utf8"))?.groups?.["id"] ?? "?";
  } catch {
    return "?";
  }
};

/** The version gate's identity of a selection: the full version and the executable (or image). */
export const identityOf = (
  name: BrowserName,
  { path, exe = "", image, version, revision, target, client }: Selection,
): { version: string; exe: string } => {
  if (path === "host")
    return {
      version: `${version} (rev ${revision}, host build ${buildOf(name, exe)}) (Playwright ${client})`,
      exe,
    };
  if (path === "container")
    return {
      version: `${target} (rev ${revision}, image ${image}@${exe.replace(/^sha256:/u, "").slice(0, 12)}) (Playwright ${client})`,
      exe: `${image}@${exe}`,
    };
  return { version: `${target} (rev ${revision}, no usable build) (Playwright ${client})`, exe };
};

// ── containers left behind ──

/**
 * `podman ps`'s format for the sweep: "<id> <owner>" lines. `.Label`, not `index .Labels`: podman
 * 6.2.1's template fails on that ("cannot index slice/array with type string", exit 125).
 */
export const PS_FORMAT = `{{.ID}} {{.Label "${OWNER_LABEL}"}}`;

/** The ids among `listed` (PS_FORMAT lines) whose owner is gone. */
export const staleContainers = (listed: string, alive: (owner: string) => boolean): string[] =>
  listed
    .split("\n")
    .map((line): (string | undefined)[] => line.trim().split(/\s+/u))
    .filter(([id = "", owner]) => id !== "" && owner !== undefined && !alive(owner))
    .map(([id = ""]) => id);

/**
 * Removes owner-labelled containers whose owner process is gone (a run killed before its containers
 * stopped: their browsers would read as another run's and keep every run "not idle"): their ids,
 * or why podman could not list or remove them. None in tree accounting, which runs no container:
 * a rootless podman started there would leave its pause process carrying the lock's marker, for
 * the next command to kill as a leftover (lock.ts `leftoversIn`).
 */
export const sweepContainers = (): { removed: string[]; error?: string } => {
  if (BY_TREE) return { removed: [] };
  const { podman } = bins();
  if (podman === undefined) return { removed: [] };
  const podmanArgs = [podman, "--cgroup-manager=cgroupfs"];
  const listed = podmanSync([
    ...podmanArgs,
    "ps",
    "-a",
    "--filter",
    `label=${OWNER_LABEL}`,
    "--format",
    PS_FORMAT,
  ]);
  if (listed.error !== undefined) return { removed: [], error: listed.error };
  const stale = staleContainers(listed.stdout, ownerAlive);
  if (stale.length === 0) return { removed: [] };
  // --time=0: its owner is gone, and a server that ignores SIGTERM held rm past its 10 s
  const { error } = podmanSync([...podmanArgs, "rm", "-f", "--time=0", ...stale]);
  return error === undefined ? { removed: stale } : { removed: [], error };
};

/** sweepContainers, its outcome logged (a run's start and `engines`, before the idle check). */
export const sweep = (log: (text: string) => void): void => {
  const { removed, error } = sweepContainers();
  if (removed.length > 0) log(`removed containers of runs that are gone: ${removed.join(" ")}`);
  if (error !== undefined) log(`container sweep skipped: ${error}`);
};

// ── pages ──

const ISOLATED = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

/**
 * One Bun.serve on 127.0.0.1 for a run's Firefox and WebKit pages: each page once at /p/<n>,
 * cross-origin isolated; /gc answers Firefox's gc() XHR with 204.
 */
export class PageServer {
  private readonly pages = new Map<string, string>();
  private next = 0;
  private readonly server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => this.answer(request),
  });

  /** Serves `html` once; its URL. */
  public add(html: string): string {
    const path = `/p/${this.next}`;
    this.next++;
    this.pages.set(path, html);
    return `http://127.0.0.1:${this.server.port}${path}`;
  }

  public async stop(): Promise<void> {
    await this.server.stop(true);
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    await this.stop();
  }

  private answer(request: Request): Response {
    const { pathname } = new URL(request.url);
    if (pathname === "/gc") return new Response(null, { status: 204, headers: ISOLATED });
    const html = this.pages.get(pathname);
    if (html === undefined) return new Response(null, { status: 404 });
    this.pages.delete(pathname);
    return new Response(html, { headers: { "Content-Type": "text/html", ...ISOLATED } });
  }
}

let shared: PageServer | undefined;
/** The run's page server, started at its first use. */
export const pageServer = (): PageServer => (shared ??= new PageServer());
export const stopPageServer = async (): Promise<void> => {
  await shared?.stop();
  shared = undefined;
};

/** The page globals' gc and benchHeap per browser (hosts/globals.ts). */
const HEAD_GC: Readonly<Record<BrowserName, string>> = {
  firefox:
    'globalThis.gc=()=>{const m=performance.mozMemory?.gc,n=m?.majorGCCount;TestUtils.gc();const x=new XMLHttpRequest;x.open("GET","/gc",false);x.send();if(m===undefined||m.majorGCCount===n)globalThis.benchGcMissed=(globalThis.benchGcMissed|0)+1};globalThis.benchHeap=()=>{const m=performance.mozMemory.gc;return m.gcBytes+m.mallocBytes};',
  webkit: "globalThis.gc=()=>{};globalThis.benchHeap=()=>NaN;",
};

/**
 * A Firefox or WebKit page's HTML up to the bundle's module script: Chromium's globals with the
 * size slot `sizes`, and the browser's gc and heap; `before` goes between the two scripts.
 */
export const pageHead = (
  name: BrowserName,
  sizes: "bun" | "node" | "chromium",
  before = "",
): string =>
  `<!doctype html><html><head></head><body><script>globalThis.benchEngine=${JSON.stringify(sizes)};${HEAD_GC[name]}globalThis.benchReport=(rows,error)=>{globalThis.benchError=error;globalThis.benchResult=rows}</script>${before}<script type="module">`;

/** A fresh page of `browser` running `js` after `head`, served by the run's page server. */
export const openServed = async (browser: Browser, head: string, js: string): Promise<Page> => {
  const page = await browser.newPage();
  try {
    // Only the commit: the bench runs in the page's module script, and run.ts times it out
    await page.goto(pageServer().add(`${head}${js}</script></body></html>`), {
      waitUntil: "commit",
      timeout: START_MS,
    });
  } catch (error) {
    await closePage(page);
    throw error;
  }
  return page;
};

/** What a Firefox or WebKit engine's gate page and its browser showed (engines.ts pageProblems). */
export interface PageFacts {
  path: "host" | "container";
  /** browser.version() and the version the client's Playwright pins. */
  version: string;
  target: string;
  ua: string;
  isolated: boolean;
  /** The smallest performance.now() step over a 30-ms spin, µs. */
  quantumUs: number;
  tier: TierProbeResult;
  /** SINK_JS, ms (judged on WebKit: FTL's escape analysis tells it apart). */
  sinkMs: number;
  /** The page's gc(): "testutils+xhr" (Firefox) or "none" (WebKit). */
  gcHow: string;
  /** Firefox: majorGCCount's rise over two gc() calls, the WeakRef verdict, ms per call, misses. */
  gc?: { majors: number; cleared: boolean; ms: number; missed: number };
  /** Whether a MessageChannel message posted before gc() was delivered inside it. */
  messageInGc: boolean;
  /** benchHeap(): "gcBytes + mallocBytes" (Firefox) or "n/a"; whether it read a number. */
  heapHow: string;
  heap: boolean;
  /** The engine's threads while the page ran (lock.ts taskSched). */
  sched: TaskSched;
}

/** A WeakRef target made in a task before the gate's: one gc() must clear it. */
const WEAK = "<script>globalThis.benchWeak=new WeakRef({big:new Array(1e5).fill(1)})</script>";
const GATE_JS = String.raw`try {
  const out = {};
  out.isolated = crossOriginIsolated;
  out.ua = navigator.userAgent;
  let step = Infinity;
  for (let last = performance.now(), end = last + 30; last <= end; ) {
    const now = performance.now();
    if (now !== last) {
      step = Math.min(step, now - last);
      last = now;
    }
  }
  out.quantumUs = Math.round(step * 1e5) / 100;
  const memory = performance.mozMemory?.gc;
  let delivered = false;
  globalThis.benchChannel = new MessageChannel();
  globalThis.benchChannel.port1.onmessage = () => {
    delivered = true;
  };
  globalThis.benchChannel.port2.postMessage(0);
  const majors = memory?.majorGCCount;
  const t0 = performance.now();
  gc();
  gc();
  const gcMs = (performance.now() - t0) / 2;
  out.messageInGc = delivered;
  if (memory !== undefined)
    out.gc = {
      majors: memory.majorGCCount - majors,
      cleared: globalThis.benchWeak.deref() === undefined,
      ms: Math.round(gcMs * 100) / 100,
      missed: globalThis.benchGcMissed | 0,
    };
  out.heap = Number.isFinite(benchHeap());
  ${TIER_JS};
  out.tier = tier();
  ${SINK_JS};
  out.sinkMs = sink();
  globalThis.benchGate = out;
} catch (error) {
  globalThis.benchGate = { error: String(error) };
}`;

type GateResult = Omit<PageFacts, "path" | "version" | "target" | "gcHow" | "heapHow" | "sched">;

/** The gate page in the engine's browser: its facts, the engine's threads sampled while it runs. */
export const gatePage = async (
  launched: Launched,
  name: BrowserName,
  sizes: "bun" | "node" | "chromium",
  selection: Selection,
): Promise<PageFacts> => {
  const page = await openServed(launched.browser, pageHead(name, sizes, WEAK), GATE_JS);
  try {
    const sched = treeSched(launched.roots);
    await page.waitForFunction(() => (globalThis as { benchGate?: unknown }).benchGate, null, {
      timeout: 60_000,
      polling: 100,
    });
    const gate = await page.evaluate(
      () => (globalThis as unknown as { benchGate: GateResult | { error: string } }).benchGate,
    );
    if ("error" in gate) throw new Error(`gate page: ${gate.error}`);
    return {
      path: launched.container ? "container" : "host",
      version: launched.browser.version(),
      target: selection.target,
      gcHow: name === "firefox" ? "testutils+xhr" : "none",
      heapHow: name === "firefox" ? "gcBytes + mallocBytes" : "n/a",
      sched,
      ...gate,
    };
  } finally {
    await closePage(page);
  }
};
