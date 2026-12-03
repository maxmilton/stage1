// Runs INSIDE the network-isolated container, not on the host. The outer sandbox replaces the
// historical browser sandbox, which could not start M69's renderer on the measurement host.
// oxlint-disable no-console, node/no-top-level-await, node/no-sync -- subprocess protocol

if (!(await Bun.file("/run/.containerenv").exists()))
  throw new Error("Run only inside the CTV container");
const [major, kind] = Bun.argv.slice(2);
const gate = kind === "gate";
const html = await Bun.file(`/study/page-${kind}.html`).text();
const js = await Bun.file("/study/collect.js").text();
const versionProcess = Bun.spawnSync(["/browser/chrome", "--version"]);
if (versionProcess.exitCode !== 0) throw new Error("Cannot read browser version");
const version = versionProcess.stdout.toString().trim();
const output = Promise.withResolvers<unknown>();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/result" && request.method === "POST") {
      output.resolve(await request.json());
      return new Response("ok");
    }
    if (path === "/bundle.js")
      return new Response(js, {
        headers: {
          "Content-Type": "text/javascript",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    return new Response(html, {
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
        "Content-Type": "text/html;charset=utf-8",
      },
    });
  },
});
const flags = [
  "--expose-gc",
  ...(Number(major) >= 150 ? ["--no-turbolev"] : []),
  ...(gate ? ["--allow-natives-syntax", "--trace-opt"] : []),
].join(" ");
const child = Bun.spawn(
  [
    "/browser/chrome",
    "--no-sandbox",
    "--headless",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-extensions",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-field-trial-config",
    "--no-proxy-server",
    "--remote-debugging-port=0",
    "--user-data-dir=/tmp/ctv-profile",
    `--js-flags=${flags}`,
    `http://127.0.0.1:${server.port}/${kind}`,
  ],
  { stdout: "inherit", stderr: "inherit" },
);
const timeout = Promise.withResolvers<{ timeout: true }>();
const timer = setTimeout(
  () => {
    timeout.resolve({ timeout: true });
  },
  gate ? 30_000 : 300_000,
);
try {
  const result = await Promise.race([
    output.promise.then((payload) => ({ payload })),
    child.exited.then((exit) => ({ exit })),
    timeout.promise,
  ]);
  if ("payload" in result)
    console.log(`CTV_RESULT:${JSON.stringify({ version, payload: result.payload })}`);
  else throw new Error(`No browser result: ${JSON.stringify(result)}`);
} finally {
  clearTimeout(timer);
  child.kill("SIGTERM");
  await Promise.race([child.exited, Bun.sleep(1000)]);
  await server.stop(true);
}
// The container exits even if a renderer failed to close.
// oxlint-disable-next-line unicorn/no-process-exit -- renderer descendants must not hold the container alive
process.exit(0);
