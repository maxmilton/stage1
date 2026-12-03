// oxlint-disable id-length -- keys are HTML tag names

// Seeded random templates for differential tests. Refs are marked so a test
// can find them in a parsed DOM without trusting the compiler: element refs
// carry data-r, text refs compile to the only " " text nodes, and comment refs
// to the only comments.

/** Linear congruential generator; quality is irrelevant, determinism is not. */
const rng = (seed: number) => {
  let state = seed;
  return () => {
    // oxlint-disable-next-line no-bitwise
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
};

/** Children a parent usually has, so most templates are valid; anything goes otherwise. */
const LIKELY: Readonly<Record<string, readonly string[]>> = {
  "": ["div", "section", "ul", "table", "p", "form", "tr", "tbody", "svg", "dl", "select"],
  div: [
    "div",
    "span",
    "p",
    "ul",
    "h1",
    "h2",
    "a",
    "b",
    "button",
    "table",
    "form",
    "section",
    "svg",
    "math",
    "select",
    "ruby",
    "#text",
    "#ref",
    "#comment",
  ],
  section: ["div", "p", "h1", "h2", "ul", "ol", "dl", "table", "#text", "#ref"],
  span: ["b", "i", "em", "a", "span", "#text", "#ref", "#comment", "br"],
  p: ["span", "b", "i", "em", "a", "br", "#text", "#ref", "#comment", "button"],
  h1: ["span", "b", "#text", "#ref"],
  h2: ["span", "i", "#text", "#ref"],
  a: ["span", "b", "div", "#text", "#ref"],
  b: ["i", "em", "#text", "#ref"],
  i: ["b", "#text", "#ref"],
  em: ["#text", "#ref"],
  button: ["span", "div", "#text", "#ref"],
  ul: ["li"],
  ol: ["li"],
  li: ["span", "div", "p", "ul", "a", "#text", "#ref", "#comment"],
  dl: ["dt", "dd"],
  dt: ["span", "#text", "#ref"],
  dd: ["div", "p", "#text", "#ref"],
  form: ["label", "input", "button", "div", "fieldset", "select"],
  fieldset: ["label", "input", "div"],
  label: ["span", "input", "#text", "#ref"],
  table: ["caption", "thead", "tbody", "tbody"],
  caption: ["span", "#text"],
  thead: ["tr"],
  tbody: ["tr", "tr"],
  tr: ["td", "th", "td"],
  td: ["div", "span", "a", "table", "#text", "#ref", "#comment"],
  th: ["span", "#text", "#ref"],
  select: ["option", "option", "optgroup", "hr"],
  optgroup: ["option"],
  option: ["#text", "#ref"],
  svg: ["g", "circle", "rect", "foreignObject"],
  g: ["circle", "rect", "g"],
  foreignObject: ["div", "p", "span"],
  math: ["mi", "mrow"],
  mrow: ["mi", "mo"],
  mi: ["#text", "span"],
  mo: ["#text"],
  ruby: ["#text", "rt", "rp"],
  rt: ["#text"],
  rp: ["#text"],
};
const ANY = Object.keys(LIKELY).filter(Boolean);
/** Parents which get no unlikely children. */
const CALM = new Set(["select", "optgroup", "option", "svg", "g", "math", "mrow", "mo"]);
const VOID = new Set(["input", "br", "hr", "img", "col", "circle", "rect"]);

/** A random template; `chaos` is the chance of an unlikely child. */
export const generateTemplate = (seed: number, chaos = 0.12): string => {
  const rand = rng(seed);
  let refCount = 0;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  const node = (parent: string, depth: number): string => {
    const options = LIKELY[parent] ?? LIKELY["div"];
    // No chaos in <select>, whose parsing differs between browsers, nor in
    // SVG or MathML, where HTML void elements are not void
    const calm = CALM.has(parent);
    const kind =
      !calm && rand() < chaos ? pick([...ANY, "#text", "#ref", "#comment", "</p>"]) : pick(options);
    if (kind === "#text") return pick(["x", "hello", "a b"]);
    if (kind === "#ref") return `@t${refCount++}`;
    if (kind === "#comment") return rand() < 0.5 ? `<!-- @c${refCount++} -->` : "<!-- note -->";
    if (kind === "</p>") return "</p>";
    const refAttrs = rand() < 0.3 ? ` @r${refCount} data-r="r${refCount++}"` : "";
    if (VOID.has(kind))
      return kind === "circle" || kind === "rect"
        ? `<${kind}${refAttrs}></${kind}>`
        : `<${kind}${refAttrs}>`;
    const children = depth < 5 ? Math.floor(rand() * (5 - depth)) : 0;
    let inner = "";
    for (let index = 0; index < children; index++) {
      const child = node(kind, depth + 1);
      // Text beside text in the source is one text node; keep them apart
      inner += /[^>]$/u.test(inner) && /^[^<]/u.test(child) ? `<br>${child}` : child;
    }
    return `<${kind}${refAttrs}>${inner}</${kind}>`;
  };
  let root = node("", 0);
  while (!root.startsWith("<") || root.startsWith("</") || root.startsWith("<!"))
    root = node("", 0);
  return root;
};
