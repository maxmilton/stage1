import type { Checked, TemplateRefs, TemplateRoot } from "../macro/refs.ts";
import type { InferRefs, Refs } from "../types.ts";
import { create } from "../utils.ts";

// oxlint-disable node/no-process-env
const REFS: unique symbol = (
  process.env.NODE_ENV === "production" ? /* @__PURE__ */ Symbol() : /* @__PURE__ */ Symbol("REFS")
) as never;
// oxlint-enable node/no-process-env

/** Entries of a flat array of ref keys and distances from the preceding ref or root. */
type RefMeta = string | number;

interface View extends ChildNode {
  /** @internal */
  [REFS]: readonly RefMeta[];
}

/** What a literal template says of its root and refs. */
type Inferred<Html extends string, T> = string extends Html
  ? T
  : TemplateRoot<Html, T> & InferRefs<TemplateRefs<Html>>;

const compilerTemplate = /* @__PURE__ */ create("template");
const treeWalker = /* @__PURE__ */ document.createTreeWalker(compilerTemplate);

/** Extracts the ref key and removes the marker from the node. */
const extract = /*@__NOINLINE__*/ (node: Node): string | undefined => {
  let marker: string | null;
  if (node.nodeType === Node.ELEMENT_NODE) {
    const attrs = (node as Element).attributes;
    let index = attrs.length;
    do {
      if (!index--) return undefined;
      marker = attrs[index].name;
    } while (marker[0] !== "@");
    // Attribute removal can synchronously reenter scan().
    (node as Element).removeAttribute(marker);
  } else {
    marker = node.nodeValue;
    if (!marker || marker[0] !== "@") return undefined;
    node.nodeValue = "";
  }
  return marker.slice(1);
};

/**
 * Creates a DOM node from a template and collects ref node metadata.
 *
 * The types of the refs and the root come from a literal template. Give the root's,
 * `h<HTMLDivElement>(…)`, to turn that off.
 *
 * Collapses any Unicode whitespace; write `&nbsp;` to keep a no-break space.
 *
 * @param template - HTML template string.
 */
export const h = <T extends Node = Element, Html extends string = string>(
  template: Checked<Html>,
): View & Inferred<Html, T> => {
  // nosemgrep: insecure-document-method
  compilerTemplate.innerHTML = template
    // Reduce any whitespace to a single space
    .replace(/\s+/g, " ")
    // Remove space adjacent to tags
    .replace(/> /g, ">")
    .replace(/ </g, "<");

  const node = compilerTemplate.content.firstChild as View & Inferred<Html, T>;
  // oxlint-disable-next-line no-multi-assign
  const metadata: RefMeta[] = (node[REFS] = []);
  // oxlint-disable-next-line no-multi-assign
  let current: Node | null = (treeWalker.currentNode = node);
  let distance = 0;
  let key: string | undefined;

  while (current) {
    if ((key = extract(current))) {
      metadata.push(key, distance);
      distance = 0;
    }
    distance++;
    current = treeWalker.nextNode();
  }

  return node;
};

export const html = <T extends Node = Element>(
  template: TemplateStringsArray,
  ...substitutions: unknown[]
): View & T => h(String.raw(template, ...substitutions));

/**
 * Collects node refs from a compiled template view.
 *
 * @param root - Root node.
 * @param view - Compiled template view.
 * @returns An object mapping ref keys to their nodes.
 */
export const collect = /*@__NOINLINE__*/ <R extends Refs<R> = Refs>(
  root: Node,
  view: View & InferRefs<R>,
): R => {
  const refs: Refs = {};
  const metadata = view[REFS];
  const len = metadata.length;
  let index = 0;
  // oxlint-disable-next-line no-multi-assign
  let current = (treeWalker.currentNode = root);

  while (index < len) {
    const key = metadata[index++] as string;
    let distance = metadata[index++] as number;
    // oxlint-disable-next-line typescript/no-non-null-assertion
    while (distance--) current = treeWalker.nextNode()!;
    refs[key] = current;
  }

  return refs as R;
};

/**
 * Collects node refs from an existing DOM tree.
 *
 * Scan only trusted markup. Scanning removes ref attributes and clears comment markers.
 * The walker skips descendant text nodes. The root is checked directly, so a text root
 * such as `new Text("@name")` can itself be collected and cleared.
 *
 * @param root - Root node.
 * @returns An object mapping ref keys to their nodes.
 */
export const scan = <R extends Refs<R> = Refs>(root: Node): R => {
  const refs: Refs = {};
  // oxlint-disable-next-line no-bitwise
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  let node: Node | null = root;

  do {
    const key = extract(node);
    if (key) refs[key] = node;
  } while ((node = walker.nextNode()));

  return refs as R;
};
