// Rules of the HTML parser which change where elements end up. The parser does
// not always build the tree the markup spells out: it closes elements
// implicitly, inserts or moves elements in tables, and breaks out of SVG and
// MathML. Ref paths come from the markup, so compile() rejects templates the
// parser would restructure; HTMLRewriter does no tree construction, so the
// relevant rules from the "in body" and table insertion modes are here, along
// with the end tags the parser infers.
// https://html.spec.whatwg.org/#tree-construction

const set = (names: string): ReadonlySet<string> => new Set(names.split(" "));

/** Start tags which close an open <p> in button scope. */
const CLOSES_P = set(
  "address article aside blockquote center details dialog dir div dl dd dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section summary table ul xmp",
);

// Foreign (SVG and MathML) elements are keyed with a ^ prefix, as HTML has
// unknown elements with the same names, e.g. <foreignobject> outside <svg>.

/** Elements which end a scope search. */
const SCOPE = set(
  "applet caption html table td th marquee object template ^mi ^mo ^mn ^ms ^mtext ^annotation-xml ^foreignobject ^desc ^title",
);

/** Special elements, which stop the search for an open <li>, <dd>, or <dt>. */
const SPECIAL = set(
  "address applet article aside blockquote body button caption center colgroup dd details dir div dl dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 head header hgroup html iframe li listing main marquee menu nav noembed noframes noscript object ol p plaintext pre script search section select style summary table tbody td template textarea tfoot th thead title tr ul xmp ^mi ^mo ^mn ^ms ^mtext ^annotation-xml ^foreignobject ^desc ^title",
);

/** Formatting elements, which the parser reopens if closed implicitly. */
export const FORMATTING = set("a b big code em font i nobr s small strike strong tt u");

const HEADINGS = set("h1 h2 h3 h4 h5 h6");

const P = set("p");

/** Elements the parser drops anywhere in a template. */
const IGNORED = set("html head body frameset frame");

/** Children each table section accepts; anything else is moved or wrapped. */
export const TABLE_CONTENT: Readonly<Partial<Record<string, ReadonlySet<string>>>> = {
  __proto__: null as never,
  table: set("caption colgroup tbody tfoot thead script style"),
  tbody: set("tr script style"),
  thead: set("tr script style"),
  tfoot: set("tr script style"),
  tr: set("td th script style"),
  colgroup: set("col"),
};

/** Table parts, which the parser ignores or uses to close a cell outside their section. */
const TABLE_PARTS = set("caption col colgroup tbody td tfoot th thead tr");

/**
 * <noscript> parses differently with scripting on and off; <plaintext> never ends; HTMLRewriter
 * reads <mglyph> and <malignmark> as HTML in MathML text, where the parser does not.
 */
const UNSUPPORTED = set("noscript plaintext mglyph malignmark");

/** Elements a legacy (pre customizable select) parser keeps inside <select>. */
export const SELECT_CONTENT = set("option optgroup hr script style");

/** SVG and MathML children which accept HTML, which HTMLRewriter reports as HTML. */
const INTEGRATION_POINTS = set("foreignobject desc title mi mo mn ms mtext");

export const HTML_NS = "http://www.w3.org/1999/xhtml";

// End tags the parser infers, which the output leaves out unless keepEndTags.
// https://html.spec.whatwg.org/#optional-tags — less <option> and <optgroup>,
// where select parsers differ, and <p> before <table>, which a quirks mode
// page does not close.

/** Elements whose end tag can go when the next sibling is one of these. */
const OMIT_BEFORE: Readonly<Partial<Record<string, ReadonlySet<string>>>> = {
  __proto__: null as never,
  li: set("li"),
  dt: set("dt dd"),
  dd: set("dd dt"),
  p: set(
    "address article aside blockquote details dialog div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre search section ul",
  ),
  rt: set("rt rp"),
  rp: set("rt rp"),
  thead: set("tbody tfoot"),
  tbody: set("tbody tfoot"),
  tr: set("tr"),
  td: set("td th"),
  th: set("td th"),
};

/** Elements whose end tag can go when they are the last child. */
const OMIT_LAST = set("li dd p rt rp tbody tfoot tr td th");

/**
 * End tags which close any special element left open inside, e.g. <p>; the
 * parser ignores any other end tag with one open, e.g. </span> in <span><p>.
 */
const CLOSES_SPECIAL = set(
  "address article aside blockquote button center details dialog dir div dl fieldset figcaption figure footer header hgroup listing main menu nav ol pre search section summary ul form p li dd dt h1 h2 h3 h4 h5 h6 applet marquee object table tbody thead tfoot tr td th caption select",
);

export interface EndTag {
  tag: string;
  omit: boolean;
  /** End tag of the last child, if it was left out. */
  inner?: EndTag | undefined;
}

/**
 * Whether a start tag closing `end` finds it as the current node, or behind
 * only table parts. Per spec it closes more, e.g. <li><p>a<li>, but simpler
 * parsers (happy-dom) do not.
 */
const isSimpleClose = ({ tag, inner }: EndTag): boolean =>
  !inner || (TABLE_PARTS.has(tag) && TABLE_PARTS.has(inner.tag) && isSimpleClose(inner));

/**
 * Whether the end tag of `end` can go when followed by `next`: an element
 * name, "#" for text or a comment, or null for no more content in the
 * parent, keyed `parent`.
 */
export const canOmitEndTag = (end: EndTag, next: string | null, parent: string): boolean => {
  const { tag } = end;
  if (next === null) {
    // rt and rp are not special, so their parent's end tag closes them; kept
    // outside <ruby>, where simpler parsers (happy-dom) treat them differently
    return (
      OMIT_LAST.has(tag)
      && (tag === "rt" || tag === "rp"
        ? parent === "ruby" || parent === "rtc"
        : CLOSES_SPECIAL.has(parent))
    );
  }
  if (!isSimpleClose(end)) return false;
  // <rt> and <rp> close one only inside <ruby>
  if ((tag === "rt" || tag === "rp") && parent !== "ruby" && parent !== "rtc") return false;
  return OMIT_BEFORE[tag]?.has(next) ?? false;
};

export interface Frame {
  tag: string;
  /** Tag name, with a ^ prefix for a foreign element. */
  key: string;
  ns: string;
  /** Child index of the element in its parent. */
  index: number;
  /** Number of DOM children so far. */
  children: number;
  /** Kind of the last child: 0 not text, 1 static text, 2 text ref. */
  text: 0 | 1 | 2;
  /** End tag of the last child, until what follows it is known. */
  pending?: EndTag | undefined;
}

/**
 * Whether the parser ignores an end tag, with `frame` open inside its element: with a special one
 * (unless it closes them all), and an HTML one in a foreign element, e.g. <mtext><span></mtext>.
 */
export const ignoresEnd = (name: string, frame: Frame, stack: readonly Frame[]): boolean =>
  (SPECIAL.has(frame.key) && !CLOSES_SPECIAL.has(name))
  || (frame.key === frame.tag && stack.findLast((open) => open.tag === name)?.key !== name);

type Stop = ReadonlySet<string> | ((key: string) => boolean);

/** Finds the innermost open element named in `names`, unless one in `stop` comes first. */
const findOpen = (
  stack: readonly Frame[],
  names: ReadonlySet<string>,
  stop: Stop,
): string | undefined => {
  for (let index = stack.length - 1; index > 0; index--) {
    const { key } = stack[index];
    if (names.has(key)) return key;
    if (typeof stop === "function" ? stop(key) : stop.has(key)) return undefined;
  }
  return undefined;
};

const NONE: ReadonlySet<string> = new Set();
const SELECT = set("select");
const P_SCOPE: ReadonlySet<string> = new Set([...SCOPE, "button"]);
const RUBY = set("ruby");

/** Elements "generate implied end tags" pops while one is the current node. */
const IMPLIED_END = set("dd dt li optgroup option p rb rp rt rtc");
/** ...for <rt> and <rp>, which leave an <rtc> open. */
const IMPLIED_END_NOT_RTC: ReadonlySet<string> = new Set(
  [...IMPLIED_END].filter((name) => name !== "rtc"),
);
const LIST_SCOPE = (key: string) =>
  SPECIAL.has(key) && key !== "address" && key !== "div" && key !== "p";

/**
 * Start tags which the parser uses to close an open element, or drops, as
 * `[open elements, elements which end the search]`.
 */
const CLOSERS: Readonly<Partial<Record<string, readonly [ReadonlySet<string>, Stop]>>> = {
  __proto__: null as never,
  li: [set("li"), LIST_SCOPE],
  dd: [set("dd dt"), LIST_SCOPE],
  dt: [set("dd dt"), LIST_SCOPE],
  // oxlint-disable-next-line id-length
  a: [set("a"), set("td th caption object marquee applet template")],
  button: [set("button"), SCOPE],
  nobr: [set("nobr"), SCOPE],
  form: [set("form"), NONE],
  select: [SELECT, NONE],
  input: [SELECT, NONE],
  textarea: [SELECT, NONE],
  keygen: [SELECT, NONE],
  option: [set("option"), SELECT],
  optgroup: [set("option optgroup"), SELECT],
};

/** Ruby text with a <ruby> in scope generates implied end tags, closing e.g. a <dd> it is in. */
const closesForRuby = (tag: string, parent: Frame, stack: readonly Frame[]): string | undefined =>
  (tag === "rb" || tag === "rtc" || tag === "rp" || tag === "rt")
  && (tag === "rp" || tag === "rt" ? IMPLIED_END_NOT_RTC : IMPLIED_END).has(parent.key)
  && findOpen(stack, RUBY, SCOPE)
    ? `<${tag}> closes the open <${parent.tag}>`
    : undefined;

/** Why an element in SVG or MathML would not stay where its start tag is, if so. */
const misplacedForeign = (tag: string, ns: string, parent: Frame): string | undefined => {
  // An HTML element ends the foreign content...
  if (ns === HTML_NS) {
    return INTEGRATION_POINTS.has(tag) ? undefined : `<${tag}> breaks out of <${parent.tag}>`;
  }
  // ...and <svg> or <math> takes the namespace of its parent, which
  // HTMLRewriter does not model; <svg> in <annotation-xml> is the exception
  return ns === parent.ns || (tag === "svg" && parent.tag === "annotation-xml")
    ? undefined
    : `<${tag}> cannot be inside <${parent.tag}>`;
};

/**
 * Why the parser would not insert an element where its start tag is, if so.
 *
 * @param tag - Element name.
 * @param ns - Namespace HTMLRewriter reports for the element.
 * @param stack - Open elements; [0] is the template root level.
 */
export const misplaced = (tag: string, ns: string, stack: readonly Frame[]): string | undefined => {
  const parent = stack.at(-1) ?? stack[0];
  if (IGNORED.has(tag)) return `The parser ignores <${tag}>`;
  if (UNSUPPORTED.has(tag)) return `Unsupported <${tag}> element`;
  if (parent.ns !== HTML_NS) return misplacedForeign(tag, ns, parent);
  const content = TABLE_CONTENT[parent.tag];
  if (content ? !content.has(tag) : TABLE_PARTS.has(tag) && stack.length > 1) {
    return `<${tag}> is not allowed in <${parent.tag}>`;
  }
  if (ns !== HTML_NS) return undefined;
  if (
    CLOSES_P.has(tag)
    && findOpen(stack, P, P_SCOPE)
    // <hr> in <select> is select content
    && !(tag === "hr" && findOpen(stack, SELECT, NONE))
  ) {
    return `<${tag}> closes the open <p>`;
  }
  if (HEADINGS.has(tag) && HEADINGS.has(parent.tag)) {
    return `<${tag}> closes the open <${parent.tag}>`;
  }
  const ruby = closesForRuby(tag, parent, stack);
  if (ruby) return ruby;
  const closer = CLOSERS[tag];
  const open = closer && findOpen(stack, ...closer);
  return open ? `<${tag}> cannot be inside <${open}>` : undefined;
};
