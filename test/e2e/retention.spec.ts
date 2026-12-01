// What task, abortable, and reloadable keep in memory, in V8, in a production build: engines differ
// in what a closure keeps (V8's closures of one call share one context, so one that names a
// variable keeps it for all of them; an aborted signal's default reason keeps its stack's
// functions), so the unit tests' collections (JavaScriptCore) do not show it. Each case makes 100
// of a thing, with loads that something else holds (as a network does), and counts those reachable
// after a collection. Bounds, not 0: a frame can keep one.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

const GUARD = "guard: task, ended, hangs: the task";
const root = path.resolve(import.meta.dirname, "../..");

/** An app whose `cases` each make one thing, and return the object that should be let go. */
const APP = `
import { abortable, dispose, effect, get, IDLE, reloadable, scope, set, signal, task, within } from "${root}/src/index.ts";
const held = [];
const hang = () => { const p = new Promise(() => {}); held.push(p); return p; };
const honour = (signal) => new Promise((ok, err) => { held.push(signal); signal.addEventListener("abort", () => err(signal.reason)); });
const noop = () => {};
const use = (o) => { held.length < 0 && console.log(o); };
const own = (fn) => { const s = scope(fn); return () => dispose(s); };
const app = scope(noop);
const cases = {
  "abortable, ended, hangs: its handler's captures": () => { const o = {}; own(() => { abortable(hang, () => use(o), noop); })(); return o; },
  "abortable, ended, hangs: its load's captures": () => { const o = {}; own(() => { abortable(() => { use(o); return hang(); }, noop, noop); })(); return o; },
  "abortable, ended, honours, its signal held: its handler's captures": () => { const o = {}; own(() => { abortable(honour, () => use(o), noop); })(); return o; },
  "abortable, ended, honours, its signal held: its load's captures": () => { const o = {}; own(() => { abortable((s) => { use(o); return honour(s); }, noop, noop); })(); return o; },
  "abortable in a task, ended, hangs: its load's captures": () => { const o = {}; own(() => { task(() => abortable(() => { use(o); return hang(); })); })(); return o; },
  "abortable in a task, ended, hangs: the task": () => { let t; own(() => { t = task(() => abortable(hang)); })(); return t; },
  "abortable in a task, ended, hangs: a reader's captures": () => { const o = {}; own(() => { const t = task(() => abortable(hang)); effect(() => { get(t); use(o); }); })(); return o; },
  "abortable, landed, its owner lives on: what it loaded": () => { const o = {}; within(app, () => { abortable(() => Promise.resolve(o), noop, noop); }); return o; },
  "task, ended while idle: the task": () => { let t; own(() => { t = task(() => IDLE); })(); return t; },
  "task, ended while it waits on a promise of its run's: the task": () => { let t; own(() => { t = task(() => new Promise(() => {})); })(); return t; },
  "reloadable, its reload held, its reader ended: the reader's captures": () => { const o = {}; const f = reloadable(noop); held.push(f.reload); own(() => { effect(() => { f(); use(o); }); })(); return o; },
  // Guards the rest: a collection that keeps what is held. Documented: a promise that something
  // holds keeps the task that waits on it
  "guard: task, ended, hangs: the task": () => { let t; own(() => { t = task(hang); })(); return t; },
};
globalThis.names = Object.keys(cases);
globalThis.make = (name) => { const make = cases[name]; globalThis.refs = []; for (let i = 0; i < 100; i++) globalThis.refs.push(new WeakRef(make())); };
globalThis.alive = () => globalThis.refs.filter((ref) => ref.deref() !== undefined).length;
`;

const build = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "retention-"));
  try {
    writeFileSync(path.join(dir, "app.js"), APP);
    return execFileSync(
      "bun",
      ["build", path.join(dir, "app.js"), "--production", "--target=browser", "--format=iife"],
      // An inherited NODE_ENV (other than "production") beats --production and keeps the dev
      // checks.
      // oxlint-disable-next-line node/no-process-env
      { encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
};

test.describe("what is kept in V8", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "the collection is asked for through CDP",
  );

  test("nothing that a load, its handlers, or its readers captured, once it has ended", async ({
    page,
  }) => {
    await page.addScriptTag({ content: build() });
    const cdp = await page.context().newCDPSession(page);
    const kept: Record<string, number> = {};
    for (const name of await page.evaluate<string[]>("names")) {
      /* oxlint-disable no-await-in-loop -- one case at a time */
      await page.evaluate(`make(${JSON.stringify(name)})`);
      // A WeakRef keeps its object until the job that made it ends; an evaluation is a job
      await cdp.send("HeapProfiler.collectGarbage");
      await cdp.send("HeapProfiler.collectGarbage");
      kept[name] = await page.evaluate<number>("alive()");
      /* oxlint-enable no-await-in-loop */
    }
    const { [GUARD]: guarded, ...rest } = kept;
    expect(guarded).toBe(100);
    expect(Object.entries(rest).filter(([, n]) => n > 5)).toEqual([]);
  });
});
