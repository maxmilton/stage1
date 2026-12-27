// The page as a server would send it: its files as they are, with no build, the examples' look, and
// the library's prebuilt dist/standalone.mjs (made by `bun run build` in the repository root) as
// ./stage1.mjs.
// oxlint-disable no-console node/no-top-level-await -- a script for `bun start`
const stage1 = Bun.file(`${import.meta.dir}/../../dist/standalone.mjs`);
if (!(await stage1.exists())) {
  console.warn(
    "No dist/standalone.mjs: run `bun run build` in the repository root. Until then the",
  );
  console.warn("page works as it would without JavaScript.");
}
const server = Bun.serve({
  routes: {
    "/stage1.mjs": stage1,
    // The page asks for ../_shared/theme.css, which from the root is this
    "/_shared/theme.css": Bun.file(`${import.meta.dir}/../_shared/theme.css`),
    "/*": { dir: import.meta.dir },
  },
});
console.info(`Lakeside Web Day: ${server.url.href}`);
