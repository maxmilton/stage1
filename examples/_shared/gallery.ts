// The examples gallery: an index, and every example at <name>/, the app itself. `bun _shared/gallery.ts`
// writes static files to dist/; with --serve it serves them, building an example again each time
// its page is opened. README.md is the catalogue: its headings and items
// "- [Title](name/): lesson. Read [`file`](name/file) first." give the groups, names, titles,
// lessons, and order. A page's notes open with its lesson, in the README's words. Each built page
// gains the link to the file to read first, and the links to the others (`nav`): the example's own
// scripts are the bundler's output and know nothing of them. Every URL is relative: the gallery works
// under any path prefix.
// oxlint-disable no-console no-await-in-loop node/no-top-level-await node/no-sync -- a build script

import { brotliCompressSync } from "node:zlib";
import { chromium } from "@playwright/test";
import pkg from "../../package.json";

process.chdir(`${import.meta.dir}/../..`); // hashes and source maps hold paths relative to the cwd
const out = "examples/dist";
const lib = "dist/standalone.mjs";
if (!(await Bun.file(lib).exists()))
  throw new Error(`No ${lib}: run \`bun run build\` in the root`);

const git = async (args: string): Promise<string> => {
  const text = await Bun.$`git ${args.split(" ")}`.nothrow().quiet().text();
  return text.trim();
};
const stamp = `stage1 ${pkg.version} ${await git("describe --always --dirty=-dev --broken")}`;
const source = `https://github.com/maxmilton/stage1/tree/${(await git("rev-parse HEAD")) || "HEAD"}/examples`;

type Item = Record<"file" | "group" | "lesson" | "name" | "title", string>;
const items: Item[] = [];
let group = "";
const readme = await Bun.file("examples/README.md").text();
for (const line of readme.split("\n")) {
  group = /^## (?<name>.+)$/u.exec(line)?.groups!["name"] ?? group;
  const item =
    /^- \[(?<title>[^\]]+)\]\((?<name>[\w-]+)\/\): (?<lesson>.+)\. Read \[`(?<file>[\w.-]+)`\]\(\k<name>\/\k<file>\) first\.$/u.exec(
      line,
    )?.groups;
  if (item) items.push({ ...(item as Omit<Item, "group">), group });
}
const groups = Object.entries(Object.groupBy(items, (item) => item.group)) as [string, Item[]][];
const ls = (glob: string): string[] =>
  [...new Bun.Glob(`examples/${glob}`).scanSync()]
    .filter((path) => !/^examples\/(?:dist|node_modules)\//u.test(path))
    .toSorted();
const listed = items.map(({ name }) => `examples/${name}/index.html`).toSorted();
if (!Bun.deepEquals(listed, ls("*/index.html"))) {
  throw new Error("README.md must list every example, and each once");
}
const theme = Bun.file("examples/_shared/theme.css");
for (const { name, file, lesson } of items) {
  if (!(await Bun.file(`examples/${name}/${file}`).exists())) {
    throw new Error(`README.md names ${name}/${file}, which does not exist`);
  }
  const page = await Bun.file(`examples/${name}/index.html`).text();
  const says = page
    .replaceAll(/<\/?code>/gu, "`")
    .replaceAll(/\s+/gu, " ")
    .replaceAll("<p> ", "<p>");
  const opening = `${lesson[0].toUpperCase()}${lesson.slice(1)}.`;
  if (!says.includes(`<aside aria-label="Notes"> <p>${opening}`)) {
    throw new Error(`${name}/index.html must open its notes with its lesson in README.md`);
  }
}
// A page with an import map loads native modules: it is served and copied as it is
const isNative = async (name: string): Promise<boolean> => {
  const page = await Bun.file(`examples/${name}/index.html`).text();
  return page.includes('"importmap"');
};
const stripMaps = (code: string): string => code.replace(/\n\/\/# debugId=[^]*$/u, "");

/** Bytes: minified (or as served, for native modules), and brotli 11, each file on its own. */
type Size = [min: number, brotli: number];
type Sizes = Record<"initial" | "lazy", Size> & { stage1: number; native: boolean };

/** A link to an example from another's page. */
const link = ({ name, title }: Item, html: string, attributes = ""): string =>
  `<a href="../${name}/" title="${Bun.escapeHTML(title)}" ${attributes}>${html}</a>`;

// On a wide screen a column beside the app, else a bar under it whose button opens the list. In px,
// and em of them: an example may set its own root font size, which rem would follow. Its colours are
// the page's: the theme's custom properties reach into the shadow root
const PAGE_CSS = `<style>
@media (width >= 64rem) { html { padding-inline-start: 248px } }
@media (width < 64rem) { html { padding-block-end: 58px; scroll-padding-block-end: 58px } }
</style>`;
const NAV_CSS = `<style>
:host { all: initial; color-scheme: light dark; font: 14px/1.5 system-ui, sans-serif }
nav { position: fixed; z-index: 9; inset: auto 0 0; box-sizing: border-box; display: flex; flex-direction: column;
  color: var(--ink); background: var(--page); border: 0 solid var(--line); border-top-width: 1px }
a { display: block; color: inherit; text-decoration: none; padding: 3px 8px; border-radius: 4px }
svg { display: block; width: 16px; height: 16px; fill: none; stroke: currentcolor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round }
.step { padding: 6px }
span.step { opacity: .3 }
a:hover { background: color-mix(in srgb, var(--page), var(--ink) 8%) }
:focus-visible { outline: 2px solid var(--accent) }
#list [aria-current] { background: color-mix(in srgb, var(--page), var(--ink) 12%); font-weight: 600 }
.bar { display: flex; align-items: center; box-sizing: border-box; height: 57px; padding: 8px }
.home { margin-inline-end: auto; font-weight: 600 }
button { padding: 4px 12px; font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--edge); border-radius: 6px }
@media (pointer: coarse) { button { min-height: 40px } .step { padding: 12px } }
#list { box-sizing: border-box; overflow: auto; padding: 8px; border: 0; color: inherit; background: var(--page) }
#list:popover-open { position: fixed; inset: 0 0 58px; width: auto; height: auto; max-height: none; font-size: 16px }
#list:popover-open a { padding-block: 6px }
h2 { margin: 12px 8px 2px; font-size: 13px; font-weight: 400; color: var(--muted) }
ul { margin: 0; padding: 0; list-style: none }
@media (width >= 64rem) {
  nav { inset: 0 auto 0 0; width: 248px; border-width: 0 1px 0 0 }
  button { display: none }
  .bar { border-bottom: 1px solid var(--line) }
  #list { display: block; position: static; flex: 1; width: auto; margin: 0 }
}
</style>`;

/** A lesson as HTML: a sentence, with the README's `code` as code. */
const prose = (lesson: string): string =>
  Bun.escapeHTML(lesson[0].toUpperCase() + lesson.slice(1)).replace(
    /`(?<code>[^`]+)`/gu,
    "<code>$<code></code>",
  );

const ARROWS = { prev: "M13 8H3m4-4L3 8l4 4", next: "M3 8h10M9 4l4 4-4 4" };
/** An arrow to a neighbour of the example; dimmed, in the same place, where there is none. */
const step = (rel: "next" | "prev", item: Item | undefined): string => {
  const arrow = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${ARROWS[rel]}"/></svg>`;
  if (!item) return `<span class="step">${arrow}</span>`;
  const says = `${rel === "prev" ? "Previous" : "Next"}: ${Bun.escapeHTML(item.title)}`;
  return link(item, arrow, `class="step" rel="${rel}" aria-label="${says}"`);
};

// The list stays where it was scrolled to from one example to the next, unless the new one is out of
// view
const KEEP_SCROLL = `<script>{
const list = document.querySelector("gallery-nav").shadowRoot.querySelector("#list"), key = "gallery-nav";
list.scrollTop = sessionStorage.getItem(key);
const show = () => list.querySelector("[aria-current]").scrollIntoView({ block: "nearest" });
show();
list.ontoggle = show; // opened as a menu
addEventListener("pagehide", () => sessionStorage.setItem(key, list.scrollTop));
}</script>`;

/** Every example, a link each, with the one at `at` marked; its neighbours; and its source. */
const nav = (at: number): string => {
  const row = (item: Item): string =>
    `<li>${link(item, Bun.escapeHTML(item.title), item === items[at] ? 'aria-current="page"' : "")}</li>`;
  const list = groups.map(
    ([heading, examples]) =>
      `<h2>${heading}</h2><ul>${examples.map((item) => row(item)).join("")}</ul>`,
  );
  return `<gallery-nav><template shadowrootmode="open">${NAV_CSS}<nav aria-label="Examples"><div class="bar">
<a class="home" href="../">Examples</a>
<button type="button" popovertarget="list">Menu</button>
${step("prev", items[at - 1])}
${step("next", items[at + 1])}
<a href="${source}/${items[at].name}">Source</a></div>
<div id="list" popover>${list.join("")}</div></nav></template></gallery-nav>${KEEP_SCROLL}`;
};

/** Builds an example by itself, sharing no chunk with another, and measures the JS written. */
const build = async (at: number): Promise<Sizes> => {
  const { name, file: first } = items[at];
  const readFirst = ` <a href="${source}/${name}/${first}">Read&nbsp;${first}</a>`;
  // Last in the body: the app comes first in the tab order
  const page = new HTMLRewriter()
    .on("head", { element: (head) => void head.append(PAGE_CSS, { html: true }) })
    .on('aside[aria-label="Notes"] > p:first-child', {
      element: (lesson) => void lesson.append(readFirst, { html: true }),
    })
    .on("body", { element: (body) => void body.append(nav(at), { html: true }) });
  const sizes: Sizes = { initial: [0, 0], lazy: [0, 0], stage1: 0, native: await isNative(name) };
  const emit = async (path: string, file: Blob, initial = true): Promise<void> => {
    const isPage = path.endsWith(".html");
    await Bun.write(`${out}/${name}/${path}`, isPage ? page.transform(await file.text()) : file);
    if (!/\.m?js$/u.test(path)) return;
    const code = stripMaps(await file.text());
    const size = initial ? sizes.initial : sizes.lazy;
    size[0] += Buffer.byteLength(code);
    size[1] += brotliCompressSync(code).length;
  };
  if (sizes.native) {
    // The library as a CDN would serve it: the prebuilt file, without its source map comments
    const code = stripMaps(await Bun.file(lib).text());
    sizes.stage1 = Buffer.byteLength(code);
    await emit("stage1.mjs", new Blob([code]));
    for (const path of ls(`${name}/*.{html,css,js}`)) {
      await emit(path.split("/")[2], Bun.file(path));
    }
    return sizes;
  }
  const { outputs, metafile } = await Bun.build({
    entrypoints: ls(`${name}/*.html`).map((path) => `./${path}`),
    target: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    minify: true,
    splitting: true,
    modulePreload: false, // its runtime is 650 B
    sourcemap: "linked",
    metafile: true,
    naming: { chunk: "[name]-[hash].[ext]" },
  });
  const graph = metafile?.outputs ?? {};
  const entry = `examples/${name}/index.html`;
  const initial = new Set(Object.keys(graph).filter((path) => graph[path].entryPoint === entry));
  // The set grows as the loop goes, to all static imports
  for (const path of initial) {
    for (const { path: to, kind } of graph[path].imports) {
      if (kind !== "dynamic-import") initial.add(to);
    }
  }
  for (const file of outputs) await emit(file.path, file, initial.has(file.path));
  for (const { inputs } of Object.values(graph)) {
    for (const [path, { bytesInOutput }] of Object.entries(inputs)) {
      if (path.startsWith("src/")) sizes.stage1 += bytesInOutput;
    }
  }
  return sizes;
};

const label = ({ initial, lazy, stage1, native }: Sizes): string =>
  `JS ${initial[1]} B brotli${lazy[1] > 0 ? `, ${lazy[1]} B more on demand` : ""}; ${initial[0] + lazy[0]} B ${native ? "as served" : "minified"}, ${stage1} B of it stage1`;

/**
 * Pictures of every example, light and dark, for the index: false without Playwright's Chromium,
 * and the index shows none.
 */
const picture = async (): Promise<boolean> => {
  if (!(await Bun.file(chromium.executablePath()).exists())) return false;
  const server = Bun.serve({ hostname: "localhost", port: 0, routes: { "/*": { dir: out } } });
  const browser = await chromium.launch({ channel: "chromium" });
  const shoot = async ({ name }: Item, colorScheme: "dark" | "light"): Promise<void> => {
    const page = await browser.newPage({ colorScheme, viewport: { width: 640, height: 400 } });
    await page.goto(`${server.url.href}${name}/`);
    // The app alone
    await page.addStyleTag({
      content: "html { padding: 0 !important } gallery-nav { display: none }",
    });
    await page.waitForTimeout(1000); // the fakes answer
    await page.screenshot({ path: `${out}/${name}/${colorScheme}.png` });
    await page.close();
  };
  const jobs = items.flatMap((item) => [() => shoot(item, "light"), () => shoot(item, "dark")]);
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let job = jobs.pop(); job; job = jobs.pop()) await job();
    }),
  );
  await browser.close();
  await server.stop(true);
  return true;
};

/** The catalogue: each entry opens its example, shows it, and says what it does and sends. */
const index = async (all: readonly Sizes[], pictured: boolean): Promise<string> => {
  const image = ({ name }: Item): string =>
    pictured
      ? `<picture><source srcset="${name}/dark.png" media="(prefers-color-scheme: dark)"><img src="${name}/light.png" width="640" height="400" loading="lazy" alt=""></picture>`
      : "";
  const size = (item: Item): string => {
    const sizes = all[items.indexOf(item)];
    return `<small title="${label(sizes)}">${(sizes.initial[1] / 1000).toFixed(1)} kB of JavaScript</small>`;
  };
  // The notes say the rest of the lesson: what in stage1 does it
  const entry = (item: Item): string =>
    `<li>${image(item)}<h3><a href="${item.name}/">${Bun.escapeHTML(item.title)}</a></h3><p>${prose(item.lesson.split(": ")[0])}</p>${size(item)}</li>`;
  /** Twins, titled `Counter, lite` and so on, share a picture. */
  const twins = (name: string, tiers: readonly Item[]): string => {
    const rows = tiers.map(
      (item) =>
        `<p><a href="${item.name}/" aria-label="${item.title}">${item.title.split(", ")[1]}</a> ${size(item)}</p>`,
    );
    return `<li>${image(tiers[0])}<h3>${name}</h3><p>The same on each smaller tier</p>${rows.join("")}</li>`;
  };
  const entries = (examples: readonly Item[]): string => {
    const lines = Object.entries(Object.groupBy(examples, ({ title }) => title.split(", ")[0]));
    return lines
      .map(([name, same]) => (same!.length > 1 ? twins(name, same!) : entry(same![0])))
      .join("");
  };
  const [[first, start], ...rest] = groups;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>stage1 examples</title><style>${await theme.text()}
body { max-width: 1200px; margin: 0 auto; padding: 24px }
main { display: block; padding: 0; border: 0; background: none }
h1 { min-height: 0; margin: 0 0 4px; padding: 0; border: 0; font-size: 1.5rem }
section { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line) }
h2 { margin-bottom: 16px; font-size: 1.125rem }
ol, ul { display: grid; gap: 24px; margin: 0; padding: 0; list-style: none }
ol { grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); counter-reset: step }
ul { grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)) }
li { position: relative }
img { display: block; width: 100%; height: auto; margin-bottom: 8px; border: 1px solid var(--line); border-radius: var(--radius) }
li:hover img { border-color: var(--ink) }
h3 { margin: 0; font-size: 1rem }
h3 a { color: inherit; text-decoration: none; outline: none }
h3 a::after { content: ""; position: absolute; inset: 0; border-radius: var(--radius) }
h3 a:focus-visible::after { outline: 2px solid; outline-offset: 4px }
li:hover h3 a { text-decoration: underline }
ol li { counter-increment: step }
ol h3 a::before { content: counter(step) ". " }
li p { margin: 0 }
li p a { color: inherit }
small, footer { color: var(--muted); font-size: .8125rem }
footer { margin-top: 32px }
footer a { color: inherit }
</style></head><body><main><h1>stage1 examples</h1>
<p>Small applications, each with one lesson. If you are new to stage1, take the first three in order.</p>
<section><h2>${first}</h2><ol>${entries(start)}</ol></section>
${rest.map(([name, examples]) => `<section><h2>${name}</h2><ul>${entries(examples)}</ul></section>`).join("\n")}
</main><footer>${Bun.escapeHTML(stamp)}. Sizes are compressed with brotli. <a href="${source}">Source</a></footer></body></html>
`;
};

await Bun.$`rm -rf ${out}`;
// Pages are bundled with it, but for a page with no build
await Bun.write(`${out}/_shared/theme.css`, theme);
const all: Sizes[] = [];
for (const at of items.keys()) all.push(await build(at));
await Bun.write(`${out}/index.html`, await index(all, await picture()));

if (Bun.argv.includes("--serve")) {
  const routes: Bun.Serve.Routes<undefined, string> = { "/*": { dir: out } };
  for (const [at, { name }] of items.entries()) {
    for (const path of ls(`${name}/*.html`)) {
      const file = path.replace("examples/", "");
      routes[`/${file.replace("index.html", "")}`] = async () => {
        await build(at);
        return new Response(Bun.file(`${out}/${file}`));
      };
    }
  }
  const { url } = Bun.serve({ hostname: "localhost", development: true, routes });
  console.info(`Examples: ${url.href}`);
} else {
  console.table(Object.fromEntries(items.map(({ name }, at) => [name, all[at]])));
}
