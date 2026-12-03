// Tested Chromium snapshots, separate from the current Playwright browser.
import { INFRA } from "../tool/config.ts";

export const CACHE = `${INFRA}/.browsers/ctv`;
export const SNAPSHOTS = {
  "69": {
    revision: "571375",
    version: "69.0.3477.0",
    sha256: "eef8dba910493732a2a739bf5a2e57ba9133a27f68cd7968a5f83e2a51a8121d",
  },
  "94": {
    revision: "907409",
    version: "94.0.4595.0",
    sha256: "dd5d5b9c28092b100c6363f6170b5e32c18ad9e608789cb82dfcea60dd55e457",
  },
} as const;

export type Snapshot = keyof typeof SNAPSHOTS;
export type Engine = Snapshot | "chrome";
export const ENGINES: readonly Engine[] = ["69", "94", "chrome"];

export const archiveName = (engine: Snapshot): string =>
  `chromium-${engine}-rev${SNAPSHOTS[engine].revision}-linux-x64.zip`;

export const archiveUrl = (engine: Snapshot): string =>
  `https://storage.googleapis.com/chromium-browser-snapshots/Linux_x64/${SNAPSHOTS[engine].revision}/chrome-linux.zip`;

export const archivePath = (engine: Snapshot): string => `${CACHE}/${archiveName(engine)}`;

/** Check the whole archive before using it, not its presence, length or the ZIP CRC. */
export const verifyArchive = async (path: string, expected: string): Promise<void> => {
  const hash = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error(`SHA-256 mismatch: ${path}`);
};

export interface Options {
  mode: "smoke" | "confirm";
  engines: Engine[];
}

export const parseOptions = (args: readonly string[]): Options => {
  if (args[0] !== "collect") throw new Error("CTV runner supports the collect suite");
  let mode: Options["mode"] | undefined;
  let engines: Engine[] | undefined;
  for (const option of args.slice(1)) {
    if (option === "--mode=smoke" || option === "--mode=confirm") {
      if (mode) throw new Error("Duplicate --mode");
      mode = option === "--mode=smoke" ? "smoke" : "confirm";
    } else if (option.startsWith("--engines=")) {
      if (engines) throw new Error("Duplicate --engines");
      const selected = option.replace(/^--engines=/u, "").split(",");
      if (selected.some((name) => !(ENGINES as readonly string[]).includes(name)))
        throw new Error("Choose engines from 69,94,chrome");
      if (new Set(selected).size !== selected.length) throw new Error("Duplicate engine");
      engines = selected as Engine[];
    } else throw new Error(`Unknown option: ${option}`);
  }
  if (!mode) throw new Error("Specify --mode=smoke or --mode=confirm");
  return { mode, engines: engines ?? [...ENGINES] };
};
