import { encodePaths } from "./macro/paths.ts";
import type { Checked, TemplateRefs, TemplateRoot } from "./macro/refs.ts";
import {
  canOmitEndTag,
  type EndTag,
  FORMATTING,
  type Frame,
  HTML_NS,
  ignoresEnd,
  misplaced,
  SELECT_CONTENT,
  TABLE_CONTENT,
} from "./macro/structure.ts";
import type { InferRefs, InferRoot, RefKeys, Refs } from "./types.ts";

/** Elements whose text content must be preserved verbatim. */
const VERBATIM_TAGS: ReadonlySet<string> = new Set(["pre", "code", "textarea", "script", "style"]);

/** Subset of `VERBATIM_TAGS` whose text must never be read as a ref. */
const RAW_TAGS: ReadonlySet<string> = new Set(["script", "style"]);

// End tags with no element open, which HTMLRewriter drops but the parser turns
// into elements; also matches at the end of a run of text, where a comment or
// tag ends with the ">"
const P_END_RE = /<\/p(?![^\s/>])/giu;
const BR_END_RE = /<\/br(?![^\s/>])/giu;

/**
 * Valid ref key; lowercase because browsers normalise element attribute names
 * when rendering HTML, so a non-lowercase key would not survive a round trip.
 */
const REF_KEY_RE = /^[a-z][a-z0-9_-]*$/u;

// Named to match: keepSpaces, keepEndTags
// oxlint-disable-next-line oxclippy/struct-field-names
export interface CompileOptions {
  /**
   * Whether to keep end tags the HTML parser infers. When keepEndTags is
   * false, `<ul><li>a</li><li>b</li></ul>` becomes `<ul><li>a<li>b`.
   *
   * @default false
   */
  keepEndTags?: boolean;
  /**
   * Whether to keep spaces adjacent to tags in output HTML. When keepSpaces
   * is false, `<div> x </div>` becomes `<div>x</div>`. Either way, a run of any
   * Unicode whitespace collapses to one space; write `&nbsp;` to keep a no-break space.
   *
   * @default false
   */
  keepSpaces?: boolean;
}

export interface CompileResult<R, Root = unknown> {
  html: unknown extends Root ? string : string & InferRoot<Root>;
  /** Ref keys in template order. */
  k: readonly string[];
  /**
   * Ref distances in a depth-first walk from the previous ref or template root.
   * Wrong for refs after a `<select>` with rich content, which parsers build differently.
   */
  d: readonly number[] & InferRefs<R>;
  /** Encoded ref walk: ref count then traversal steps, see `collect()`. */
  p: string & InferRefs<R>;
  /** Maps ref keys to numeric indices in template order. */
  ref: RefKeys<R>;
  /** Whether the template was successfully compiled without any errors. */
  success: boolean;
}

/**
 * Bun macro to compile a template string at build-time into a format that can
 * be used by the runtime.
 *
 * The types of the refs and the root come from the template. Name the refs' types
 * yourself, `compile<{ foo: Text }>(…)`, for a ref inside an interpolation typed
 * `string`, or in a template of over about 500 elements.
 *
 * @param template - HTML template string.
 * @param options - Compile options.
 */
export function compile<R extends Refs<R> = object, Template extends string = string>(
  template: Checked<Template>,
  { keepEndTags, keepSpaces }: CompileOptions = {},
): CompileResult<TemplateRefs<Template, R>, TemplateRoot<Template>> {
  if (typeof template !== "string") {
    throw new TypeError("Template must be a string literal");
  }
  if (template.includes("\0")) {
    throw new TypeError("Template must not contain NUL characters");
  }

  let didFail = false;
  const k: string[] = [];
  const d: number[] = [];
  let distance = 0;
  let verbatimDepth = 0;
  let isRawText = false;
  let textBuffer = "";
  let roots = 0;
  // Open elements; [0] holds the template's top level nodes
  const stack: Frame[] = [{ tag: "", key: "", ns: HTML_NS, index: 0, children: 0, text: 0 }];
  // All ref markers contain a literal "@"; other uses may still enable bookkeeping.
  const frames = template.includes("@") ? new Map<string, Frame>() : undefined;
  const refPaths: number[][] = [];
  let select: { rich: boolean; refs: boolean } | undefined;
  let closedP = 0;
  // </p and </br in text, comments, and attribute values, which are not end tags
  let inertP = 0;
  let inertBr = 0;
  const totalP = template.match(P_END_RE)?.length ?? 0;
  const totalBr = template.match(BR_END_RE)?.length ?? 0;
  const countInert = (text: string) => {
    if (totalP) inertP += text.match(P_END_RE)?.length ?? 0;
    if (totalBr) inertBr += text.match(BR_END_RE)?.length ?? 0;
  };
  // Each end tag in the output, swapped for "\0index\0" until it is known
  // whether the parser can infer it
  const ends: EndTag[] = [];
  // End tags since the last node, which are inferred at the end of the input
  let trailingStart = 0;

  // TODO: Better message detail once feature is done: https://github.com/oven-sh/bun/issues/39695
  const fail = (message: string) => {
    const detail = Bun.enableANSIColors ? `\u001B[2m${template}\u001B[0m` : template;
    // oxlint-disable-next-line no-console
    console.error(`${message} in template:\n${detail}`);
    didFail = true;
  };

  const claimRoot = () => {
    if (stack.length !== 1) return;
    if (++roots === 2) fail("Multiple root nodes");
  };

  /** Path of the next node counted in the innermost open element. */
  const nextPath = () => [
    ...stack.slice(2).map((frame) => frame.index),
    stack.at(-1)?.children ?? 0,
  ];

  const addRef = (key: string) => {
    if (!REF_KEY_RE.test(key)) fail(`Invalid ref key "${key}"`);
    if (k.includes(key)) fail(`Duplicate ref key "${key}"`);
    k.push(key);
    d.push(distance);
    distance = 0;
    refPaths.push(stack.length > 1 ? nextPath() : []);
    if (select) select.refs = true;
  };

  /**
   * Counts a node which exists in the runtime DOM.
   *
   * @param follower - Element name, or "#" for text or a comment.
   */
  const step = (follower = "#", text: Frame["text"] = 0) => {
    distance++;
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const parent = stack.at(-1)!;
    if (parent.pending) {
      parent.pending.omit = canOmitEndTag(parent.pending, follower, parent.key);
      parent.pending = undefined;
    }
    trailingStart = ends.length;
    parent.text = text;
    return parent.children++;
  };

  const html = new HTMLRewriter()
    .onDocument({
      doctype() {
        fail("Doctype not allowed");
      },
      comments(node) {
        countInert(node.text);
        const text = node.text.trim();
        node.remove();
        if (!isRawText && text[0] === "@") {
          claimRoot();
          addRef(text.slice(1));
          // Replace with <!> which renders a Comment node at runtime
          node.after("<!>", { html: true });
          step();
        }
      },
      // A single Text node can arrive as several chunks — the tokenizer splits
      // on a bare "<" which does not start a tag, e.g. "a < b" — always ending
      // with an empty last chunk, so buffer it and handle the whole node once.
      text(chunk) {
        textBuffer += chunk.text;
        if (!chunk.lastInTextNode) {
          chunk.remove();
          return;
        }
        const raw = textBuffer;
        textBuffer = "";
        const text = raw.trim();
        const isRef = !isRawText && text[0] === "@";
        // oxlint-disable-next-line typescript/no-non-null-assertion
        const parent = stack.at(-1)!;
        // Only raw text, e.g. in <script> or CDATA, holds "</p" as text
        countInert(raw);

        if (text) claimRoot();

        if (isRef) {
          // Replace with single space which renders a Text node at runtime
          chunk.replace(" ", { html: true });
        } else if (verbatimDepth) {
          // Whitespace-sensitive or raw content; never minified
          chunk.replace(raw, { html: true });
        } else if (text) {
          // Reduce any whitespace to a single space
          chunk.replace((keepSpaces ? raw : text).replace(/\s+/gu, " "), { html: true });
          if (TABLE_CONTENT[parent.tag]) fail(`Text is not allowed in <${parent.tag}>`);
        } else {
          return; // a removed node does not count towards distance
        }

        // A removed comment leaves text beside text, which the parser merges
        if (parent.text) {
          if (isRef || parent.text === 2) fail("Text ref merges with adjacent text");
          return;
        }
        if (isRef) addRef(text.slice(1));
        step("#", isRef ? 2 : 1);
      },
    })
    .on("*", {
      // oxlint-disable-next-line complexity
      element(node) {
        const { tagName: tag, namespaceURI: ns } = node;
        // Void elements have no end tag to hook into; onEndTag throws for them.
        // NOTE: `selfClosing` is deliberately not consulted — in HTML content
        // "/>" is ignored by the parser, so <div/> is an OPEN div which does
        // have an end tag. Foreign content which really does self-close (e.g.
        // <svg/>) reports canHaveContent false, so this covers it already.
        const hasEndTag = node.canHaveContent;
        const isVerbatim = hasEndTag && VERBATIM_TAGS.has(tag);
        const isRaw = isVerbatim && RAW_TAGS.has(tag);

        // A DOM <template> keeps its children in .content, which the
        // firstChild/nextSibling walk in collect() cannot enter, so every
        // distance past it would be wrong — reject rather than crash at runtime
        if (tag === "template") {
          fail("Unsupported <template> element");
        }
        const problem = misplaced(tag, ns, stack);
        if (problem) fail(problem);
        if (select && !SELECT_CONTENT.has(tag)) select.rich = true;

        claimRoot();
        if (isVerbatim) verbatimDepth++;
        if (isRaw) isRawText = true;

        if (frames || totalP || totalBr) {
          // Collect first; removing an attribute while iterating is not safe
          const refAttrs: string[] = [];
          for (const [name, value] of node.attributes) {
            if (name[0] === "@") refAttrs.push(name);
            countInert(value);
          }
          for (const name of refAttrs) node.removeAttribute(name);
          if (refAttrs.length > 1) {
            fail("Multiple ref markers on one element");
          }
          const lastRefAttr = refAttrs.at(-1);
          if (lastRefAttr) addRef(lastRefAttr.slice(1));
        }
        const index = step(tag);

        if (!hasEndTag) return;
        // HTMLRewriter reports an integration point (e.g. <foreignObject>) as
        // HTML, as that is what its children are, but it is still foreign
        // oxlint-disable-next-line typescript/no-non-null-assertion
        const isForeign = ns !== HTML_NS || stack.at(-1)!.ns !== HTML_NS;
        const frame: Frame = {
          tag,
          key: isForeign ? `^${tag}` : tag,
          ns,
          index,
          children: 0,
          text: 0,
        };
        stack.push(frame);
        frames?.set(nextPath().slice(0, -1).join(","), frame);
        const isSelect = tag === "select" && !select;
        if (isSelect) select = { rich: false, refs: false };

        // Registering a second end tag handler replaces the first, so
        // everything which unwinds here has to share the one handler
        node.onEndTag((end) => {
          stack.pop();
          if (frame.pending) {
            frame.pending.omit = canOmitEndTag(frame.pending, null, frame.key);
          }
          const name = end.name.toLowerCase();
          if (name !== tag && ignoresEnd(name, frame, stack)) {
            fail(`</${name}> does not close the open <${tag}>`);
          }
          // oxlint-disable-next-line typescript/no-non-null-assertion
          const parent = stack.at(-1)!;
          // Implicitly closed by an ancestor's end tag; nothing to leave out
          parent.pending = undefined;
          if (name === tag && keepEndTags) {
            end.before(`</${tag}>`, { html: true });
            end.remove();
          } else if (name === tag) {
            const entry: EndTag = {
              tag,
              omit: false,
              inner: frame.pending?.omit ? frame.pending : undefined,
            };
            end.before(`\0${ends.push(entry) - 1}\0`, { html: true });
            end.remove();
            parent.pending = entry;
          }
          if (tag === "p" && name === "p") closedP++;
          // The parser reopens a formatting element closed by another's end tag
          if (FORMATTING.has(tag) && name !== tag) fail(`Unclosed <${tag}>`);
          if (isSelect) {
            // Legacy parsers drop rich content, which would move the refs in it
            if (select?.rich && select.refs) fail("Ref inside <select> with rich content");
            select = undefined;
          }
          if (isVerbatim) verbatimDepth--;
          if (isRaw) isRawText = false;
        });
      },
    })
    .transform(template.trim());

  if (html === "") {
    fail("Empty html string");
  }
  // The parser closes everything left open at the end of the input
  for (let index = trailingStart; index < ends.length; index++) ends[index].omit = true;
  if (select?.rich && select.refs) fail("Ref inside <select> with rich content");

  // HTMLRewriter drops end tags with no open element, but the parser turns
  // </p> and </br> into elements
  if (totalP > closedP + inertP) fail("Unmatched </p>");
  if (totalBr > inertBr) fail("Unsupported </br>");

  return {
    html: keepEndTags
      ? html
      : html.replace(/\0\d+\0/gu, (marker) => {
          const { tag, omit } = ends[Number(marker.slice(1, -1))];
          return omit ? "" : `</${tag}>`;
        }),
    k,
    d,
    p:
      frames && refPaths.length > 0
        ? encodePaths(refPaths, (key) => frames.get(key)?.children ?? 0, fail)
        : "0",
    // RefKeys encodes each index by key for TypeScript. At runtime it is a number.
    ref: Object.fromEntries<number>(k.map((key, index) => [key, index])) as unknown as RefKeys<
      TemplateRefs<Template, R>
    >,
    success: !didFail,
  };
}
