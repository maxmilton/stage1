import { catalogue } from "./catalogue.ts";
import { buildInfo, bundle, distDir, indexHtml, withNavigation } from "./gallery.ts";

const preview = Bun.argv.includes("--preview");
const port = Number(Bun.argv.find((argument) => argument.startsWith("--port="))?.slice(7) ?? 3000);
const examples = new Map(catalogue.map((example) => [example.slug, example]));
const assets = new Map<string, Map<string, Blob>>();
const prefix = "/examples/";
const notFound = () => new Response("Not found", { status: 404 });

async function serveFile(path: string): Promise<Response> {
  const file = Bun.file(distDir + path);
  return (await file.exists()) ? new Response(file) : notFound();
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/examples") {
      return Response.redirect(new URL(prefix, url));
    }
    if (url.pathname === prefix) {
      return preview
        ? serveFile("index.html")
        : new Response(indexHtml(buildInfo()), {
            headers: { "Content-Type": "text/html;charset=utf-8" },
          });
    }
    if (preview && url.pathname === `${prefix}sizes.json`) return serveFile("sizes.json");

    const route = /^\/examples\/(?<slug>[a-z0-9-]+)(?<suffix>\/[\w.-]*)?$/u.exec(
      url.pathname,
    )?.groups;
    const slug = route?.["slug"];
    if (!slug) return notFound();
    const { suffix } = route;
    const example = examples.get(slug);
    if (!example) return notFound();
    if (!suffix) return Response.redirect(new URL(`${url.pathname}/${url.search}`, url));

    const filename = suffix.slice(1) || "index.html";
    if (preview) return serveFile(`${slug}/${filename}`);
    if (filename === "index.html") {
      const built = await bundle(example, false);
      const outputs = new Map(built.map(({ blob, path }) => [path, blob]));
      const index = outputs.get(filename);
      if (!index) throw new Error(`No HTML output for ${slug}`);
      assets.set(slug, outputs);
      return new Response(await withNavigation(index, example, buildInfo()));
    }
    const asset = assets.get(slug)?.get(filename);
    return asset ? new Response(asset) : notFound();
  },
});

// oxlint-disable-next-line eslint/no-console -- report the actual URL, including an assigned port
console.info(new URL(prefix, server.url).href);
