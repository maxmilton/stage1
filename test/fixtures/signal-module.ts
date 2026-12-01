// Test-only module copies: public witnesses share APIs, while source edits remain explicit here
// and at their call sites. A failed transform or build must fail before a semantic assertion.
import type * as Full from "../../src/signal.ts";

/** Replaces one known source site; a moved implementation requires an explicit fixture update. */
export const replaceOnce = (source: string, before: string, after: string): string => {
  if (source.split(before).length !== 2) {
    throw new Error(`Expected exactly one signal fixture site: ${before}`);
  }
  return source.replace(before, () => after);
};

/** Imports generated JavaScript without leaving generated files in the repository. */
const loadJavaScript = async <T>(code: string): Promise<T> => {
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  try {
    return (await import(url)) as T;
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** Builds the actual export surface with the production define and minification. */
export const loadProduction = async <T>(entry: string | URL): Promise<T> => {
  const out = await Bun.build({
    entrypoints: [entry instanceof URL ? Bun.fileURLToPath(entry) : entry],
    target: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    minify: true,
  });
  if (!out.success) throw new AggregateError(out.logs, "Signal fixture build failed");
  return loadJavaScript<T>(await out.outputs[0].text());
};

/** Loads a full-core experiment. Transforms and imports are outside inverted assertions. */
export const loadFullVariant = async (
  transform: (source: string) => string,
): Promise<typeof Full> => {
  const original = await Bun.file(new URL("../../src/signal.ts", import.meta.url)).text();
  const code = transform(original).replaceAll(
    /(?<= from ")\.\/(?=[^"]+")/gu,
    new URL("../../src/", import.meta.url).href,
  );
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code);
  return loadJavaScript<typeof Full>(js);
};
