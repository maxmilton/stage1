// oxlint-disable node/no-top-level-await -- Bun CLI command

import { catalogue } from "./catalogue.ts";

const readme = Bun.file(new URL("../README.md", import.meta.url));
const start = "<!-- catalogue:start -->";
const end = "<!-- catalogue:end -->";
const section = [...Map.groupBy(catalogue, (example) => example.group)]
  .map(([group, examples]) => {
    const entries = examples.map(
      ({ slug, title, description, experimental }) =>
        `- [${title}](${slug}/) — ${description}${experimental ? " Uses an experimental API." : ""}`,
    );
    return `### ${group}\n\n${entries.join("\n")}`;
  })
  .join("\n\n");

const previous = await readme.text();
const from = previous.indexOf(start);
const to = previous.indexOf(end);
if (from === -1 || from >= to)
  throw new Error("README catalogue markers are missing or out of order");
const next = `${previous.slice(0, from)}${start}\n\n${section}\n\n${previous.slice(to)}`;
if (Bun.argv.includes("--check")) {
  if (previous !== next)
    throw new Error("Examples README is stale. Run bun run readme in examples/.");
} else if (previous !== next) {
  await Bun.write(readme, next);
}
