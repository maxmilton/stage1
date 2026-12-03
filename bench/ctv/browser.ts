// The host prepares verified snapshots; only the container executes old browser binaries.
// oxlint-disable node/no-sync -- one-off provisioning and container commands

import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "@playwright/test";
import { playwrightVersion } from "../tool/checks.ts";
import { HOST_ENV, IMAGE_FLAVOR, PLAYWRIGHT_IMAGE } from "../tool/config.ts";
import { clientCore, OWNER_LABEL, targetOf } from "../tool/hosts/browsers.ts";
import { archivePath, type Engine, SNAPSHOTS, verifyArchive } from "./config.ts";

export interface Browser {
  name: string;
  directory: string;
  version: string;
  major: number;
}

export const prepare = async (engine: Engine, extraction: string): Promise<Browser> => {
  if (engine === "chrome") {
    const browserPins = await Bun.file(`${clientCore()}/browsers.json`).text();
    const version = targetOf(browserPins, "chromium").browserVersion;
    const major = Number(version.split(".")[0]);
    return {
      name: `chrome-${major}`,
      directory: dirname(realpathSync(chromium.executablePath())),
      version,
      major,
    };
  }
  const file = archivePath(engine);
  if (!(await Bun.file(file).exists()))
    throw new Error(`Missing ${file}; run bun bench/ctv/setup.ts`);
  const pin = SNAPSHOTS[engine];
  await verifyArchive(file, pin.sha256);
  const dir = join(extraction, engine);
  const unpack = Bun.spawnSync(["unzip", "-q", file, "-d", dir], { stderr: "inherit" });
  if (unpack.exitCode !== 0) throw new Error(`Cannot unpack ${file}`);
  return {
    name: `chrome-${engine}`,
    directory: join(dir, "chrome-linux"),
    version: pin.version,
    major: Number(engine),
  };
};

export const localImage = (podman: string): string => {
  const run = (args: string[]) => {
    const child = Bun.spawnSync([podman, ...args], { env: HOST_ENV, stderr: "pipe" });
    if (child.exitCode !== 0) throw new Error(child.stderr.toString().trim());
    return child.stdout.toString().trim();
  };
  if (run(["info", "--format", "{{.Host.Security.Rootless}}"]) !== "true")
    throw new Error("CTV requires rootless Podman");
  const tag = `${PLAYWRIGHT_IMAGE}:v${playwrightVersion()}-${IMAGE_FLAVOR}`;
  let image: string;
  try {
    image = run(["image", "inspect", "--format", "{{.Id}}", tag]);
  } catch (error) {
    throw new Error(`Missing local image ${tag}; pull it explicitly before running`, {
      cause: error,
    });
  }
  if (!/^(?:sha256:)?[a-f0-9]{64}$/u.test(image)) throw new Error(`Unexpected image ID: ${image}`);
  return image;
};

interface Container {
  podman: string;
  image: string;
  owner: string;
  browser: Browser;
  artifacts: string;
  bun: string;
  gate: boolean;
}

/** The browser's own sandbox is disabled only inside this isolated rootless container. */
export const containerArgv = ({
  podman,
  image,
  owner,
  browser,
  artifacts,
  bun,
  gate,
}: Container): string[] => [
  podman,
  "--cgroup-manager=cgroupfs",
  "run",
  "--rm",
  "--pull=never",
  "--cgroups=disabled",
  "--network=none",
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--tmpfs",
  "/tmp:rw,exec,size=4g",
  "--shm-size=256m",
  "--label",
  `${OWNER_LABEL}=${owner}`,
  "-e",
  "HOME=/tmp",
  "-e",
  "LANG=C.UTF-8",
  "-e",
  "TZ=UTC",
  "-e",
  "DBUS_SESSION_BUS_ADDRESS=disabled:",
  "-v",
  `${browser.directory}:/browser:ro`,
  "-v",
  `${artifacts}:/study:ro`,
  "-v",
  `${bun}:/bench-bun:ro`,
  image,
  "/bench-bun",
  "/study/container.ts",
  String(browser.major),
  gate ? "gate" : "bench",
];
