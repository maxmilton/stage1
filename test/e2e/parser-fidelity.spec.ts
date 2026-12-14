// compile() models the tree the HTML parser builds from a template; a template
// it accepts must parse to exactly that tree, or refs land on the wrong nodes.

import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  compile as compileInProcess,
  type CompileOptions,
  type CompileResult,
} from "../../src/macro.ts";
import { generateTemplate } from "../fixtures/generate-template.ts";
import { ACCEPTED_TEMPLATES, END_TAG_CASES } from "../fixtures/parser-cases.ts";
import { REF_CASES } from "../fixtures/ref-cases.ts";

const root = path.resolve(import.meta.dirname, "../..");
const runtimeCode = execFileSync(
  "bun",
  ["build", "src/runtime.ts", "--production", "--target=browser", "--format=esm"],
  // oxlint-disable-next-line node/no-process-env
  { cwd: root, encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
);
const legacyCode = await readFile(path.join(root, "dist/legacy/index.js"), "utf8");

// VS Code's Playwright extension runs Node, which lacks Bun's HTMLRewriter, so compile in a Bun child there.
function compileAll(
  templates: readonly string[],
  options: CompileOptions = {},
): CompileResult<object>[] {
  if ("bun" in process.versions) {
    const { error } = console;
    // oxlint-disable-next-line no-console
    console.error = () => {};
    try {
      return templates.map((template) => compileInProcess(template, options));
    } finally {
      // oxlint-disable-next-line no-console
      console.error = error;
    }
  }
  const script =
    'import { compile } from "../../src/macro.ts"; console.error = () => {}; const { templates, options } = JSON.parse(await Bun.stdin.text()); console.write(JSON.stringify(templates.map((t) => compile(t, options))));';
  const json = execFileSync("bun", ["--eval", script], {
    cwd: import.meta.dirname,
    input: JSON.stringify({ templates, options }),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(json) as CompileResult<object>[];
}

/** Pairs each accepted template with its html keeping every end tag. */
function compileCases(templates: readonly string[]) {
  const full = compileAll(templates, { keepEndTags: true }).map((meta) => meta.html);
  return compileAll(templates)
    .map((meta, index) => Object.assign(meta, { template: templates[index], full: full[index] }))
    .filter((meta) => meta.success);
}

type Case = ReturnType<typeof compileCases>[number];

const SEEDS = 3000;
const generated = compileCases(
  // Every third with more unlikely children
  Array.from({ length: SEEDS }, (_, index) =>
    generateTemplate(index + 1, index % 3 === 0 ? 0.3 : undefined),
  ),
);
// Element refs get data-r, the marker generated templates use
const handPicked = compileCases(
  [...END_TAG_CASES.map(([template]) => template), ...ACCEPTED_TEMPLATES].map((template) =>
    template.replaceAll(/(?<tag><[a-z][^<>]*?\s)@/giu, "$<tag>data-r @"),
  ),
);

type Check = "spelling" | "tree" | "paths" | "distances";

/** Runs in the page: lists the cases failing one check, finding refs without trusting compile(). */
async function failing({
  cases,
  check,
  runtimeSrc,
  legacySrc,
}: {
  cases: readonly Case[];
  check: Check;
  runtimeSrc: string;
  legacySrc: string;
}): Promise<unknown[]> {
  const load = (src: string) =>
    import(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
  // oxlint-disable-next-line typescript/consistent-type-imports
  const runtime = (await load(runtimeSrc)) as typeof import("../../src/runtime.ts");
  // oxlint-disable-next-line typescript/consistent-type-imports
  const legacy = (await load(legacySrc)) as typeof import("../../src/legacy/index.ts");

  // Element refs carry data-r, text refs are the only " " text nodes and
  // comment refs the only comments
  const isRef = (node: Node) =>
    ("dataset" in node && (node as HTMLElement).dataset["r"] !== undefined)
    || (node.nodeType === Node.TEXT_NODE && node.nodeValue === " ")
    || node.nodeType === Node.COMMENT_NODE;
  const walk = (node: Node, found: Node[]): Node[] => {
    if (isRef(node)) found.push(node);
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child, found);
    return found;
  };

  return cases.filter(({ html, full, k, d, p }) => {
    if (check === "spelling") {
      const view = runtime.h(full);
      return view.outerHTML.toLowerCase() !== full.replaceAll("<!>", "<!---->").toLowerCase();
    }
    if (check === "tree") {
      // h() reuses one <template>, so parse the html second to keep it attached
      const fullView = runtime.h(full);
      const view = runtime.h(html);
      return view.parentNode?.childNodes.length !== 1 || view.outerHTML !== fullView.outerHTML;
    }
    const view = runtime.h(html);
    const expected = walk(view, []);
    if (check === "paths") {
      const refs = runtime.collect(view, p);
      return (
        refs.length !== expected.length || refs.some((ref, refIndex) => ref !== expected[refIndex])
      );
    }
    const refs = legacy.collect<Record<string, Node>>(view, k, d as readonly number[]);
    return (
      k.length !== expected.length
      || k.some((refKey, refIndex) => refs[refKey] !== expected[refIndex])
    );
  });
}

const failures = (page: Page, cases: readonly Case[], check: Check) =>
  page.evaluate(failing, { cases, check, runtimeSrc: runtimeCode, legacySrc: legacyCode });

test.describe("generated templates", () => {
  test("accepts enough to be meaningful", () => {
    expect(generated.length).toBeGreaterThan(SEEDS / 2);
  });

  test("parses each full html to the tree it spells out", async ({ page }) => {
    const failed = await failures(page, generated, "spelling");
    expect(failed).toEqual([]);
  });

  test("parses each html to the same tree as its full html", async ({ page }) => {
    const failed = await failures(page, generated, "tree");
    expect(failed).toEqual([]);
  });

  test("collects each ref with the encoded-walk runtime", async ({ page }) => {
    const failed = await failures(page, generated, "paths");
    expect(failed).toEqual([]);
  });

  test("collects each ref with the legacy distance runtime", async ({ page }) => {
    const failed = await failures(page, generated, "distances");
    expect(failed).toEqual([]);
  });
});

test.describe("hand-picked templates", () => {
  test("accepts every one", () => {
    expect(handPicked).toHaveLength(END_TAG_CASES.length + ACCEPTED_TEMPLATES.length);
  });

  test("parses each html to the same tree as its full html", async ({ page }) => {
    const failed = await failures(page, handPicked, "tree");
    expect(failed).toEqual([]);
  });

  test("collects each ref with the encoded-walk runtime", async ({ page }) => {
    const failed = await failures(page, handPicked, "paths");
    expect(failed).toEqual([]);
  });

  // Accepted tradeoff: legacy distances miss refs after a <select> with rich
  // content, which parsers build differently
  test("collects each ref with the legacy distance runtime in templates without rich select content", async ({
    page,
  }) => {
    const cases = handPicked.filter(
      ({ template }) =>
        !/<select\b(?:(?!<\/select>)[\s\S])*<(?![/!]|(?:option|optgroup|hr|script|style)\b)/iu.test(
          template,
        ),
    );
    expect(cases).toHaveLength(handPicked.length - 1);
    const failed = await failures(page, cases, "distances");
    expect(failed).toEqual([]);
  });
});

// The same table checks the types compile() infers, so they and the nodes cannot part
test("gives each root and ref the DOM interface its type names", async ({ page }) => {
  const found = await page.evaluate(
    async ({ cases, src }) => {
      const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
      // oxlint-disable-next-line typescript/consistent-type-imports
      const runtime = (await import(url)) as typeof import("../../src/runtime.ts");
      return cases.map(({ html, k, p }) => {
        const view = runtime.h(html);
        const refs = runtime.collect(view, p);
        return [
          view.constructor.name,
          Object.fromEntries(k.map((key, index) => [key, refs[index].constructor.name])),
        ];
      });
    },
    { cases: compileAll(REF_CASES.map(([template]) => template)), src: runtimeCode },
  );
  expect(found).toEqual(REF_CASES.map(([, rootName, refs]) => [rootName, refs]));
});
