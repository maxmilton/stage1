// `bun start` as a reader runs it: a process of its own, which must serve what the page asks for.
// oxlint-disable node/no-process-env

import { expect, test } from "bun:test";

test("bun start serves the page, the examples' stylesheet, and the script", async () => {
  expect.assertions(2);
  await using server = Bun.spawn(["bun", "serve.ts"], {
    cwd: import.meta.dir,
    env: { ...process.env, PORT: "0" },
    stdout: "pipe",
    stderr: "ignore",
  });
  const { value } = await server.stdout.getReader().read();
  const [url] = /http\S+/u.exec(new TextDecoder().decode(value))!;
  const get = async (path: string): Promise<string> => {
    const response = await Bun.fetch(new URL(path, url).href);
    return response.text();
  };
  const own = (path: string): Promise<string> => Bun.file(`${import.meta.dir}/${path}`).text();
  // As the browser resolves it: ../theme.css, asked for from the root
  const link = /<link rel="stylesheet" href="(?<href>.+?)"/u.exec(await get("/"))!;
  expect(await get(link.groups!["href"])).toBe(await own("../theme.css"));
  expect(await get("/main.js")).toBe(await own("main.js"));
});
