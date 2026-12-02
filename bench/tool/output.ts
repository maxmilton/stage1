// oxlint-disable node/no-sync -- output names are allocated once under the lock
import { lstatSync } from "node:fs";
import { join } from "node:path";

/** Called under the shared lock, before the command creates any of its files. */
export const outputName = (
  dir: string,
  preferred: string,
  explicit: boolean,
  suffixes: readonly string[],
  rawDir?: string,
): string => {
  if (!preferred || preferred === "." || preferred === ".." || preferred.includes("/"))
    throw new Error(`Invalid record name: ${preferred}`);
  for (let index = 1; ; index++) {
    const name = index === 1 ? preferred : `${preferred}-${index}`;
    if (
      !suffixes.some(
        (suffix) => lstatSync(join(dir, name + suffix), { throwIfNoEntry: false }) !== undefined,
      )
      && !(
        rawDir && lstatSync(join(rawDir, `${name}.raw`), { throwIfNoEntry: false }) !== undefined
      )
    )
      return name;
    if (explicit) throw new Error(`Recording ${preferred} already exists; choose another --name`);
  }
};
