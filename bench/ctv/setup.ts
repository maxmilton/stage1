// Explicit provisioning, never called from timing. Partial downloads can resume.
// oxlint-disable no-console, node/no-top-level-await, no-await-in-loop -- sequential CLI downloads
import { mkdir, rename } from "node:fs/promises";
import {
  archivePath,
  archiveUrl,
  CACHE,
  type Snapshot,
  SNAPSHOTS,
  verifyArchive,
} from "./config.ts";

await mkdir(CACHE, { recursive: true });
for (const engine of ["69", "94"] as const satisfies readonly Snapshot[]) {
  const file = archivePath(engine);
  const expected = SNAPSHOTS[engine].sha256;
  if (!(await Bun.file(file).exists())) {
    const partial = `${file}.part`;
    const child = Bun.spawn(
      [
        "curl",
        "--fail",
        "--location",
        "--retry",
        "3",
        "--max-time",
        "900",
        "--continue-at",
        "-",
        "--output",
        partial,
        archiveUrl(engine),
      ],
      { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
    );
    if ((await child.exited) !== 0) throw new Error(`Download failed: ${archiveUrl(engine)}`);
    await verifyArchive(partial, expected);
    await rename(partial, file);
  }
  await verifyArchive(file, expected);
  console.log(`Verified ${file}`);
}
