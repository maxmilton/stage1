// Calibration routes and compiler-generated comparisons, prepared once on the host.
// The runtime import in cases.ts follows --root; every column runs the same encoded paths.
// oxlint-disable id-length -- short loop indices and encoded path names

import { Window } from "happy-dom";
import { compile } from "../../../src/macro.ts";
import { COST_NEW, COST_SEEN, COST_STEP, COST_UP } from "../../../src/macro/paths.ts";
import { TREE } from "../../tool/config.ts";
import type { Suite } from "../../tool/suite.ts";
import { calibration, previsited, saveLast, walk } from "./fixtures.ts";

const templates = [
  '<article><header><h2 @title id="title">Heading</h2><p>Summary</p></header><section><p>Body</p><button @action id="action">Go</button></section><footer><small @foot id="foot">End</small></footer></article>',
  `<div><ul>${Array.from({ length: 20 }, (_, i) =>
    i === 2 || i === 13 || i === 19 ? `<li @r${i} id="r${i}">Row</li>` : "<li>Row</li>",
  ).join("")}</ul><aside><b @end id="end">End</b></aside></div>`,
  '<div><section><div><div><span @deep id="deep">Deep</span></div></div></section><p>Skip</p><section><em>Before</em>text<strong @right id="right">Right</strong></section><div @tail id="tail">Tail</div></div>',
  `<div><div>${Array.from({ length: 16 }, (_, i) =>
    i === 1 || i === 11 || i === 15 ? `<b @r${i} id="r${i}">X</b>` : "text<i>X</i>",
  ).join("")}</div><div><span><b @last id="last">Last</b></span></div></div>`,
  '<main @root id="root"><div><span @a id="a">A</span><span @b id="b">B</span></div><div><b @c id="c">C</b><i @d id="d">D</i></div></main>',
  `<div><section>${"<i></i>".repeat(24)}<div><b @a id="a">A</b><b @b id="b">B</b></div></section><section><span @c id="c">C</span></section></div>`,
];

const cases = calibration();
const hostDocument = new Window().document;
for (let i = 0; i < templates.length; i++) {
  const c = compile(templates[i], { keepEndTags: true });
  if (!c.success) throw new Error(`compile ${i}`);
  const element = hostDocument.createElement("template");
  element.innerHTML = c.html;
  const root = element.content.firstChild as unknown as Node;
  const original = walk(root, c.p);
  // Deliberately simple competitor: reset to root and enter every sibling list from its head.
  const route = (node: Node): string => {
    if (node === root) return "";
    let index = 0;
    for (let previous = node.previousSibling; previous; previous = previous.previousSibling)
      index++;
    if (!node.parentNode) throw new Error("Ref outside root");
    return `${route(node.parentNode)}2${"1".repeat(index)}`;
  };
  const resetPath =
    String.fromCodePoint(48 + original.refs.length)
    + original.refs
      .map((node, j) => {
        const steps = (j === 0 ? "" : "0") + route(node) || "0";
        return saveLast(steps);
      })
      .join("");
  for (const [label, p] of [
    ["plan", c.p],
    ["head", resetPath],
  ] as const) {
    const check = walk(root, p);
    if (check.refs.some((node, j) => node !== original.refs[j]))
      throw new Error("alternate wrong refs");
    for (const warm of [false, true]) {
      const features = warm ? previsited(check.features) : check.features;
      cases.push({
        name: `mixed_${i}_${label}_${warm ? "seen" : "new"}`,
        html: c.html,
        p,
        warm,
        count: 4096,
        repeats: warm ? 4 : 1,
        expected: [...c.k],
        features,
      });
    }
  }
}
export const suite: Suite = {
  name: "collect",
  root: TREE,
  groups: { walk: cases.map((c) => c.name) },
  defaults: { columns: ["collect"], engines: ["chrome", "chrome-maglev", "firefox", "webkit"] },
  picks: [
    ["fresh", "next_new_40"],
    ["seen", "next_seen_40"],
    ["up", "climb_40"],
    ["reset", "reset_40"],
  ],
  variants: () => ["collect"],
  load: () =>
    Promise.resolve({
      meta: { cases, costs: [COST_STEP, COST_NEW, COST_SEEN, COST_UP] },
      na: new Set(),
    }),
  entry: (_variant, _loaded, _group, pattern, na) => `
    import { run } from ${JSON.stringify(`${import.meta.dir}/cases.ts`)};
    globalThis.benchLoaded = performance.now();
    try {
      if (typeof document === "undefined") throw new Error("no DOM: the collect suite runs on page engines only");
      globalThis.benchReport(run(${JSON.stringify(cases.filter((c) => new RegExp(pattern, "u").test(c.name) && !na.includes(c.name)))}))}
    catch(e){globalThis.benchReport([],String(e.stack||e))}
  `,
};
