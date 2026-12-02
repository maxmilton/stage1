import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { size } from "./size.ts";
import { loadSuite, parseColumns } from "./suite.ts";

test("size builds the same external suite entry against each labeled tree", async () => {
  expect.assertions(1);
  const dir = mkdtempSync(join(tmpdir(), "stage1-bench-size-"));
  try {
    for (const [root, text] of [
      ["before", "x"],
      ["after", "x".repeat(101)],
    ]) {
      mkdirSync(join(dir, root, "src"), { recursive: true });
      writeFileSync(join(dir, root, "src/value.ts"), `export const value = '${text}';`);
    }
    writeFileSync(
      join(dir, "suite.ts"),
      `
      export const suite = {
        name:"external", variants:()=>["value"],
        size:{entries:async()=>({files:{},entries:{lib:'export {value} from "stage1/src/value.ts";'},info:"export"})}
      };`,
    );
    const suite = await loadSuite(join(dir, "suite.ts"));
    const { columns, sources } = parseColumns(
      suite,
      [`before=value@${dir}/before`, `after=value@${dir}/after`],
      dir,
    );
    const file = join(dir, "sizes.json");
    await size(suite, columns, sources, file);
    const { sizes } = (await Bun.file(file).json()) as {
      sizes: Record<string, { lib: { terser: [number, number] } }>;
    };
    expect(sizes["after"].lib.terser[0] - sizes["before"].lib.terser[0]).toBe(100);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
