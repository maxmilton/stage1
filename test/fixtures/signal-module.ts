// Load test-only module copies before running the witnesses. A failed transform, build, or
// import must never satisfy an inverted assertion.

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
export const loadProduction = async <T>(entry: URL): Promise<T> => {
  const out = await Bun.build({
    entrypoints: [Bun.fileURLToPath(entry)],
    target: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    minify: true,
  });
  if (!out.success) throw new AggregateError(out.logs, "Signal fixture build failed");
  return loadJavaScript<T>(await out.outputs[0].text());
};

/** Loads an edited copy of a signal core in the current build mode. */
export const loadVariant = async <T>(
  entry: URL,
  transform: (source: string) => string,
): Promise<T> => {
  const original = await Bun.file(entry).text();
  // A blob URL has no directory. Resolve relative imports against the original module.
  const code = transform(original).replaceAll(
    /(?<= from ")\.{1,2}\/[^"]+/gu,
    (path) => new URL(path, entry).href,
  );
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code);
  return loadJavaScript<T>(js);
};
