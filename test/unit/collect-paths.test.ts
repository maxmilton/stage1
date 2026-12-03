// Differential test: collect() path ops must find the same nodes as the
// legacy pre-order distance walk, over generated templates.

import { describe, expect, test } from "bun:test";
import { collect as collectLegacy } from "../../src/legacy/runtime.ts";
import { compile } from "../../src/macro.ts";
import { COST_NEW, COST_SEEN, COST_STEP, COST_UP, STEPS } from "../../src/macro/paths.ts";
import { collect, h } from "../../src/runtime.ts";
import { generateTemplate } from "../fixtures/generate-template.ts";

// Templates the parser would restructure fail to compile; nothing to compare.
// Tests name each by its seed, which rebuilds it: generateTemplate(seed, chaos).
const compileQuietly = (seeds: number, chaos?: number) => {
  const { error } = console;
  // oxlint-disable-next-line no-console
  console.error = () => {};
  try {
    return Array.from({ length: seeds }, (_, index) => {
      const seed = index + 1;
      const template = generateTemplate(seed, chaos);
      return Object.assign(compile(template), {
        seed,
        full: compile(template, { keepEndTags: true }).html,
      });
    }).filter((meta) => meta.success);
  } finally {
    // oxlint-disable-next-line no-console
    console.error = error;
  }
};
const cases = compileQuietly(500);

describe("collect path ops", () => {
  test("compiles enough generated templates to be meaningful", () => {
    expect.assertions(1);
    expect(cases.length).toBeGreaterThan(250);
  });

  test.each(cases.map((meta) => [meta.seed, meta] as const))(
    "matches the distance walk for generated template %i",
    (_seed, meta) => {
      expect.assertions(1 + meta.k.length);
      // The full html, so a wrongly left out end tag fails only the end tag tests
      const view = h(meta.full);
      const want = collectLegacy(view, meta.k, meta.d);
      const got = collect(view, meta.p);
      expect(got).toHaveLength(meta.k.length);
      for (const [refIndex, refKey] of meta.k.entries()) {
        expect(got[refIndex]).toBe(want[refKey as keyof typeof want]);
      }
    },
  );
});

// Component tests run in happy-dom, whose parser infers fewer end tags than a browser's
describe("end tags left out", () => {
  const parse = (html: string) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.innerHTML;
  };

  test.each(compileQuietly(1500, 0.3).map((meta) => [meta.seed, meta] as const))(
    "parse to the same tree in happy-dom for generated template %i, chaos 0.3",
    (_seed, meta) => {
      expect.assertions(1);
      expect(parse(meta.html)).toBe(parse(meta.full));
    },
  );
});

// The planner's walk must cost no more than the cheapest walk to the same refs,
// found by trying every move from every reachable state
describe("cheapest walk", () => {
  const MOVES = {
    N: "nextSibling",
    F: "firstChild",
    L: "lastChild",
    P: "previousSibling",
  } as const;

  /** Nodes of the tree at `root`, in document order. */
  const nodesOf = (root: Node) => {
    const nodes: Node[] = [];
    const walk = (node: Node) => {
      nodes.push(node);
      for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
    };
    walk(root);
    return nodes;
  };

  /** Cost and number of moves in the encoded walk. */
  const score = (root: Node, p: string) => {
    const seen = new Set<Node>([root]);
    let node = root;
    let cost = 0;
    for (const char of p.slice(1)) {
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const step = STEPS[(char.codePointAt(0)! - 48) % 8];
      if (step === "R") {
        node = root;
        cost += COST_STEP;
      } else if (step === "U") {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        node = node.parentNode!;
        cost += COST_STEP + COST_UP;
      } else {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        node = node[MOVES[step as keyof typeof MOVES]]!;
        cost += COST_STEP + (seen.has(node) ? COST_SEEN : COST_NEW);
        seen.add(node);
      }
    }
    return { cost, length: p.length - 1 };
  };

  /** Dijkstra over (refs saved, node, visited nodes), with a queue per cost. */
  const cheapest = (root: Node, refs: readonly Node[]) => {
    const nodes = nodesOf(root);
    const at = (node: Node | null) => (node ? nodes.indexOf(node) : -1);
    const targets = refs.map((node) => at(node));
    type State = readonly [saved: number, index: number, visited: string, length: number];
    const queue: (State[] | undefined)[] = [[[0, 0, "1".padEnd(nodes.length, "0"), 0]]];
    const done = new Set<string>();

    /** Queues each move from a state reached for `cost`. */
    const expand = (cost: number, [saved, index, visited, length]: State) => {
      const node = nodes[index];
      const moves: [number, number][] = [[0, COST_STEP]];
      if (index) moves.push([at(node.parentNode), COST_STEP + COST_UP]);
      const near = [node.firstChild, node.lastChild];
      if (index) near.push(node.nextSibling, node.previousSibling);
      for (const next of near.map((other) => at(other))) {
        if (next >= 0)
          moves.push([next, COST_STEP + (visited[next] === "1" ? COST_SEEN : COST_NEW)]);
      }
      for (const [next, step] of moves) {
        const after = `${visited.slice(0, next)}1${visited.slice(next + 1)}`;
        const nextCost = cost + step;
        queue[nextCost] ??= [];
        const bucket = queue[nextCost];
        bucket.push([saved, next, after, length + 1]);
        if (targets[saved] === next) bucket.push([saved + 1, next, after, length + 1]);
      }
    };

    for (let cost = 0; cost < queue.length; cost++) {
      // All edge costs are positive, so this bucket is complete before it is visited.
      const bucket = queue[cost]?.toSorted((a, b) => a[3] - b[3]);
      for (const state of bucket ?? []) {
        const [saved, index, visited, length] = state;
        if (saved === targets.length) return { cost, length };
        const key = `${saved} ${index} ${visited}`;
        if (!done.has(key)) {
          done.add(key);
          expand(cost, state);
        }
      }
    }
    throw new Error("Could not reach refs");
  };

  // Regression: the last sibling repays the extra wrapper cost of entering from the tail.
  test("keeps the shorter route when a later ref makes the costs tie", () => {
    expect.assertions(1);
    const leaf = `${"<div>".repeat(12)}<b @a></b>${"</div>".repeat(12)}`;
    const siblings = `<i></i>${leaf}<b @b></b><b @c></b>`;
    const template = `${"<div>".repeat(7)}${siblings}${"</div>".repeat(7)}`;
    const meta = compile(template, { keepEndTags: true });
    const view = h(meta.html);
    expect(score(view, meta.p)).toEqual(cheapest(view, [...view.querySelectorAll("b")]));
  });

  // Small enough to search every walk
  const small = cases.filter((meta) => nodesOf(h(meta.full)).length <= 16);

  test("has enough small templates to be meaningful", () => {
    expect.assertions(1);
    expect(small.length).toBeGreaterThan(100);
  });

  test.each(small.map((meta) => [meta.seed, meta] as const))(
    "is the cheapest for small generated template %i",
    (_seed, meta) => {
      expect.assertions(1);
      const view = h(meta.full);
      const refsByKey = collectLegacy(view, meta.k, meta.d);
      const refs = meta.k.map((refKey) => refsByKey[refKey as keyof typeof refsByKey]);
      expect(score(view, meta.p)).toEqual(cheapest(view, refs));
    },
  );
});
