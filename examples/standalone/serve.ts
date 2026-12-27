// Serve the HTML, JavaScript, and stylesheet from this example directory. The import map expects
// the repository's prebuilt dist/standalone.mjs at ./stage1.mjs. The server can still show the
// schedule without that file because the base HTML does not depend on JavaScript.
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
    "/_shared/theme.css": Bun.file(`${import.meta.dir}/../_shared/theme.css`),
    "/*": { dir: import.meta.dir },
  },
});
console.info(`Lakeside Web Day: ${server.url.href}`);
