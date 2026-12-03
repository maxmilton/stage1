// The scheduled suite's size entries (tool/size.ts runs Bun → terser and → swc → brotli 11): what
// an app ships for N bindings, each a signal shown in a node and written by the node's click
// handler, in the variant's form. Entries:
//   app1, app8   N bindings in the variant's main form: effects on stage1 (effect, scheduledEffect
//                on requestAnimationFrame, or the composition), subscriptions on lite
//   sub1, sub8   N bindings as subscriptions (`sub()`, `scheduledSub()` on requestAnimationFrame, or the composition)
// The compositions are the adapters' (variants/composed.ts, lite-composed.ts), written once per app.

// Bindings are numbered `i`, as the entries name their signals (s0, s1, …)
// oxlint-disable id-length

import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";
import { variantMeta } from "./variants.ts";

const quote = JSON.stringify;
const FULL = quote(`${TREE}/src/signal.ts`);
const LITE = quote(`${TREE}/src/lite/signal.ts`);
const RAF = "requestAnimationFrame";

const LATER_SUB = (call: string): string =>
  [
    "const subLater = (source, fn, schedule) => {",
    "  let pending = false, latest;",
    `  const commit = () => { pending = false; ${call}; };`,
    "  const handle = sub(source, (value) => {",
    "    latest = value;",
    "    if (!pending) { pending = true; schedule(commit); }",
    "  });",
    "  return handle;",
    "};",
  ].join("\n");

interface Form {
  /** The import line and any helpers the app writes once. */
  head: string;
  /** Binding `i` (signal `s<i>`, node `nodes[i]`) in the main form. */
  app: (i: number) => string;
  /** Binding `i` as a subscription. */
  sub: (i: number) => string;
  info: string;
}

const text = (i: number): string => `nodes[${i}].textContent = get(s${i});`;
const subText = (i: number): string => `(value) => { nodes[${i}].textContent = value; }`;

const FORMS: Record<string, Form> = {
  effect: {
    head: `import { effect, get, set, signal, sub } from ${FULL};`,
    app: (i) => `effect(() => { ${text(i)} });`,
    sub: (i) => `sub(s${i}, ${subText(i)});`,
    info: "effect(), sub()",
  },
  scheduled: {
    head: `import { get, scheduledEffect, scheduledSub, set, signal } from ${FULL};`,
    app: (i) => `scheduledEffect(() => { ${text(i)} }, ${RAF});`,
    sub: (i) => `scheduledSub(s${i}, ${subText(i)}, ${RAF});`,
    info: `scheduledEffect(fn, ${RAF}), scheduledSub(s, fn, ${RAF})`,
  },
  composed: {
    head: [
      `import { effect, get, set, signal, sub, within } from ${FULL};`,
      "const later = (dependencies, fn, schedule) => {",
      "  let pending = false;",
      "  const commit = () => { pending = false; within(handle, fn); };",
      "  const handle = effect(() => {",
      "    for (const dependency of dependencies) get(dependency);",
      "    if (!pending) { pending = true; schedule(commit); }",
      "  });",
      "  return handle;",
      "};",
      LATER_SUB("within(handle, () => fn(latest))"),
    ].join("\n"),
    app: (i) => `later([s${i}], () => { ${text(i)} }, ${RAF});`,
    sub: (i) => `subLater(s${i}, ${subText(i)}, ${RAF});`,
    info: "the adapter's compositions (effect + within, sub + within), written once",
  },
  "lite-sub": {
    head: `import { get, set, signal, sub } from ${LITE};`,
    app: (i) => `sub(s${i}, ${subText(i)});`,
    sub: (i) => `sub(s${i}, ${subText(i)});`,
    info: "lite sub() (app = sub)",
  },
  "lite-scheduled": {
    head: `import { get, scheduledSub, set, signal } from ${LITE};`,
    app: (i) => `scheduledSub(s${i}, ${subText(i)}, ${RAF});`,
    sub: (i) => `scheduledSub(s${i}, ${subText(i)}, ${RAF});`,
    info: `lite scheduledSub(s, fn, ${RAF}) (app = sub)`,
  },
  "lite-composed": {
    head: [`import { get, set, signal, sub } from ${LITE};`, LATER_SUB("fn(latest)")].join("\n"),
    app: (i) => `subLater(s${i}, ${subText(i)}, ${RAF});`,
    sub: (i) => `subLater(s${i}, ${subText(i)}, ${RAF});`,
    info: "the adapter's composition (sub + a pending flag), written once (app = sub)",
  },
};

/** The app with `count` bindings, each in `bind`'s form. */
const view = (head: string, count: number, bind: (i: number) => string): string =>
  [
    head,
    "export const view = (nodes) => {",
    ...Array.from({ length: count }, (_, i) => [
      `  const s${i} = signal(0);`,
      `  ${bind(i)}`,
      `  nodes[${i}].onclick = () => { set(s${i}, get(s${i}) + 1); };`,
    ]).flat(),
    "};",
  ].join("\n");

export const sizeEntries = async (variant: string): Promise<SizeSet> => {
  await variantMeta(variant);
  const form = FORMS[variant] as Form | undefined;
  if (form === undefined) throw new Error(`No size form for variant ${variant} (size.ts FORMS)`);
  return {
    files: {},
    entries: {
      app1: view(form.head, 1, form.app),
      app8: view(form.head, 8, form.app),
      sub1: view(form.head, 1, form.sub),
      sub8: view(form.head, 8, form.sub),
    },
    info: form.info,
  };
};
