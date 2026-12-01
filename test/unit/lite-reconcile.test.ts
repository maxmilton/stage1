// oxlint-disable node/no-process-env

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { list as liteList } from "../../src/lite/index.ts";
import { list, set, signal, sub } from "../../src/ultralite/index.ts";

const DEV = process.env.NODE_ENV !== "production";
/** This run's mode, as an app's build would define it. */
const NODE_ENV = process.env.NODE_ENV ?? "development";

/** Bundles `exports` of `entry`, unminified, as an app's build would in `nodeEnv`. */
const bundle = async (entry: string, exports: string, nodeEnv: string): Promise<string> => {
  const dir = await mkdtemp(`${tmpdir()}/lite-test-`);
  try {
    await Bun.write(
      `${dir}/entry.ts`,
      `export ${exports} from "${import.meta.dir}/../../${entry}";`,
    );
    const out = await Bun.build({
      entrypoints: [`${dir}/entry.ts`],
      target: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    });
    return await out.outputs[0].text();
  } finally {
    await rm(dir, { recursive: true });
  }
};

interface Item {
  readonly id: string;
}

/** A row showing its item's id. */
const span = (item: Item): HTMLSpanElement => {
  const node = document.createElement("span");
  node.textContent = item.id;
  return node;
};

describe.each([
  ["stage1/lite", "src/lite/index.ts"],
  ["stage1/ultralite", "src/ultralite/index.ts"],
])("bundle of %s", (_tier, entry) => {
  test("bundles no graph or owner code into a jfb-shaped app", async () => {
    expect.assertions(1);
    // Unminified, so calls to the full tier's functions would show (a call, not a name: paths in
    // the bundle's comments may contain them)
    const code = await bundle(entry, "{ signal, set, sub, dispose, list }", NODE_ENV);
    expect(/\b(?:effect|scope|refresh|recompute|track|kill|climb)\(/u.exec(code)).toBeNull();
  });
});

describe("list on stage1/ultralite", () => {
  // The nested reconcile would duplicate rows
  test.if(DEV)("dev: a create that writes the items throws, naming stage1/ultralite", () => {
    expect.assertions(1);
    const items = signal<readonly Item[]>([]);
    let wrote = false;
    sub(
      items,
      list(document.createElement("div"), "id", (item: Item) => {
        if (!wrote) {
          wrote = true;
          set(items, [{ id: "z" }]);
        }
        return span(item);
      }),
    );
    let error: (Error & { cause?: Error }) | undefined;
    try {
      set(items, [{ id: "a" }, { id: "b" }]);
    } catch (error_) {
      error = error_ as Error & { cause?: Error };
    }
    expect(error?.cause?.message ?? error?.message).toBe(
      "stage1: a list's rows were called again during their reconcile: a write to its items from a list callback was delivered at once (stage1/ultralite, or rows called outside every callback and batch)",
    );
  });
});

describe.each([
  ["lite", liteList],
  ["ultralite", list],
] as const)("%s keyed rows", (_, makeList) => {
  test("a moved row keeps its key-capturing handler", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    let clicked = "";
    const render = makeList(parent, "id", (item: Item) => {
      const row = span(item);
      row.onclick = () => {
        clicked = item.id;
      };
      return row;
    });
    render([{ id: "a" }, { id: "b" }]);
    const original = parent.lastChild;
    render([{ id: "b" }, { id: "a" }]);
    (parent.firstChild as HTMLElement).click();
    expect(parent.firstChild).toBe(original);
    expect(clicked).toBe("b");
  });

  test("filtering leaves surviving rows in place", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    const render = makeList(parent, "id", span);
    const items = ["a", "b", "c", "d"].map((id) => ({ id }));
    render(items);
    const observer = new MutationObserver(() => {});
    observer.observe(parent, { childList: true });
    render([items[1], items[3]]);
    expect(observer.takeRecords().some((record) => record.addedNodes.length > 0)).toBeFalse();
    observer.disconnect();
  });

  test("a removed key gets a fresh row when it returns after a mixed edit", () => {
    expect.assertions(5);
    const parent = document.createElement("div");
    const dropped: string[] = [];
    const updated: string[] = [];
    const render = makeList(
      parent,
      "id",
      span,
      (row, item) => {
        updated.push(item.id);
        row.textContent = item.id.toUpperCase();
      },
      (row) => {
        if (row.parentNode === parent) dropped.push(row.textContent);
      },
    );
    const a = { id: "a" };
    const b = { id: "b" };
    render([a, b, { id: "c" }]);
    const old = parent.lastChild;
    const retained = parent.firstChild;
    render([b, { id: "d" }, { id: "a" }]);
    expect(parent.textContent).toBe("bdA");
    expect(parent.lastChild).toBe(retained);
    expect(updated).toEqual(["a"]);
    expect(dropped).toEqual(["c"]);
    render([{ id: "c" }]);
    expect(parent.firstChild).not.toBe(old);
  });

  test("drop sees the removed row attached", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    const render = makeList(parent, "id", span, undefined, (row) => {
      expect(row.parentNode).toBe(parent);
    });
    render([{ id: "a" }, { id: "b" }]);
    render([{ id: "b" }]);
  });
});
