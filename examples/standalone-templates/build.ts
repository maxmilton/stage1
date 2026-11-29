import { fileURLToPath } from "node:url";

const directory = import.meta.dirname;
const standalone = fileURLToPath(new URL("../../src/standalone/index.ts", import.meta.url));

export async function buildModules(
  production: boolean,
): Promise<{ path: string; blob: Blob; initial: boolean }[]> {
  const result = await Bun.build({
    entrypoints: [standalone],
    target: "browser",
    format: "esm",
    minify: production,
    naming: production ? "stage1-[hash].mjs" : "stage1.mjs",
    define: { "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development") },
  });
  return [
    { initial: true, path: "index.html", blob: Bun.file(`${directory}/index.html`) },
    { initial: true, path: "main.js", blob: Bun.file(`${directory}/main.js`) },
    { initial: true, path: result.outputs[0].path, blob: result.outputs[0] },
  ];
}

if (import.meta.main) {
  const serve = Bun.argv.includes("--serve");
  const assets = await buildModules(!serve);
  if (serve) {
    const routes = Object.fromEntries(
      assets.map(({ path, blob }) => [`/${path}`, new Response(blob)]),
    );
    routes["/"] = new Response(assets[0].blob);
    const port = Number(Bun.argv.find((arg) => arg.startsWith("--port="))?.slice(7) ?? 3000);
    const server = Bun.serve({ hostname: "127.0.0.1", port, routes });
    console.info(server.url.href);
  } else {
    await Promise.all(assets.map(({ path, blob }) => Bun.write(`${directory}/dist/${path}`, blob)));
  }
}
