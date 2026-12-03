// @ts-nocheck -- plain node script, run inside a Playwright image
// Usage (podmanArgv in browsers.ts): bench-pw pw-server.mjs <playwright-core dir> <firefox|webkit>
// <launchServer options JSON> <launch token> — runs the client's own playwright-core (mounted
// read-only) inside the image, so client and server are the same version by construction and the
// image supplies only the OS libraries and /ms-playwright. Prints {"ws", "exe"} (or {"error"}) as
// its first stdout line; the browser's stderr goes to stderr. Closes the browser and exits on stdin
// EOF (the orchestrator closed the pipe, or died) or SIGTERM. The token only marks this process for
// the host (its command line), which finds the engine's processes under it.
// A plain node script: it waits for the server it starts
// oxlint-disable node/no-top-level-await node/no-process-env unicorn/no-process-exit typescript/no-unsafe-assignment typescript/no-unsafe-call typescript/no-unsafe-member-access typescript/no-unsafe-argument

import { createRequire } from "node:module";

const [core, name, json] = process.argv.slice(2);
const pw = createRequire(import.meta.url)(core);
const options = JSON.parse(json);
if (options.env) options.env = { ...process.env, ...options.env };
let server;
try {
  server = await pw[name].launchServer({ host: "127.0.0.1", port: 0, ...options });
} catch (error) {
  process.stdout.write(
    `${JSON.stringify({ error: String(error).split("\n").slice(0, 6).join(" | ") })}\n`,
  );
  process.exit(1);
}
server.process().stderr?.on("data", (chunk) => process.stderr.write(chunk));
process.stdout.write(
  `${JSON.stringify({ ws: server.wsEndpoint(), exe: pw[name].executablePath() })}\n`,
);
const stop = () => {
  void (async () => {
    await server.close().catch(() => null);
    process.exit(0);
  })();
};
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.resume();
process.on("SIGTERM", stop);
