// Serves dist/ (the built gallery) under a path prefix for the browser suite, on a free port, and
// hands the specs its URL in BASE_URL. Spawned with Bun: the runner may be Node.
// oxlint-disable node/no-process-env

import { spawn } from "node:child_process";

const SERVER = `
const server = Bun.serve({
  port: 0,
  routes: {
    "/a/b/*": { dir: "dist" },
    "/favicon.ico": new Response(null, { status: 204 }), // asked for by every page, outside the prefix
  },
});
console.log(server.url.href);
`;

// oxlint-disable-next-line import/no-default-export -- Playwright takes globalSetup's default export
export default async function serve(): Promise<() => void> {
  const server = spawn("bun", ["--eval", SERVER], {
    cwd: `${import.meta.dirname}/..`,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = await new Promise<string>((resolve, reject) => {
    server.stdout.once("data", (data: Buffer) => {
      resolve(data.toString().trim());
    });
    server.once("exit", (code) => {
      reject(new Error(`the server exited (${code})`));
    });
  });
  process.env["BASE_URL"] = `${url}a/b/`;
  return () => {
    server.kill();
  };
}
