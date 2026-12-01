import type { Refs } from "../types.ts";
import { create } from "../utils.ts";

// oxlint-disable node/no-process-env
const REFS: unique symbol = (
  process.env.NODE_ENV === "production" ? /* @__PURE__ */ Symbol() : /* @__PURE__ */ Symbol("REFS")
) as never;
// oxlint-enable node/no-process-env

interface RefMeta {
  /** Ref key name. */
  readonly k: string;
  /** Distance from previous ref node or root. */
  readonly d: number;
}

interface View extends ChildNode {
  /** @internal */
  [REFS]: readonly RefMeta[];
}

const compilerTemplate = /* @__PURE__ */ create("template");
const treeWalker = /* @__PURE__ */ document.createTreeWalker(compilerTemplate);
let str: string | null | undefined;

const collector = /*@__NOINLINE__*/ (node: Node): string | undefined => {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const attrs = (node as Element).attributes;
    let index = attrs.length;

    while (index--) {
      str = attrs[index].name;
      if (str[0] === "@") {
        (node as Element).removeAttribute(str);
        return str.slice(1);
      }
    }
    // oxlint-disable-next-line typescript/consistent-return
    return;
  }

  str = node.nodeValue;
  if (str && str[0] === "@") {
    node.nodeValue = "";
    return str.slice(1);
  }
};

/**
 * Creates a DOM node from a template and collects ref node metadata.
 *
 * @param template - HTML template string.
 */
export const h = <T extends Node = Element>(template: string): View & T => {
  // nosemgrep: insecure-document-method
  compilerTemplate.innerHTML = template
    // Reduce any whitespace to a single space
    .replace(/\s+/g, " ")
    // Remove space adjacent to tags
    .replace(/> /g, ">")
    .replace(/ </g, "<");

  const node = compilerTemplate.content.firstChild as View & T;
  // oxlint-disable-next-line no-multi-assign
  const metadata: RefMeta[] = (node[REFS] = []);
  // oxlint-disable-next-line no-multi-assign
  let current: Node | null = (treeWalker.currentNode = node);
  let distance = 0;

  while (current) {
    if ((str = collector(current))) {
      metadata.push({ k: str, d: distance });
      distance = 1;
    } else {
      distance++;
    }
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
 * @returns An object mapping ref nodes keyed by their ref name.
 */
export const collect = /*@__NOINLINE__*/ <R extends Refs<R> = Refs>(root: Node, view: View): R => {
  const refs: Refs = {};
  const len = view[REFS].length;
  let index = 0;
  let metadata: RefMeta;
  let distance: number;
  treeWalker.currentNode = root;

  for (; index < len; index++) {
    metadata = view[REFS][index];
    distance = metadata.d;
    while (distance--) treeWalker.nextNode();
    refs[metadata.k] = treeWalker.currentNode;
  }

  return refs as R;
};

/**
 * Collects node refs from an existing DOM tree.
 *
 * Refs are read from element attributes and comments; text is left alone.
 * Only scan trusted markup.
 *
 * @param root - Root node.
 * @returns An object mapping ref nodes keyed by their ref name.
 */
export const scan = <R extends Refs<R> = Refs>(root: Node): R => {
  const refs: Refs = {};
  // oxlint-disable-next-line no-bitwise
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  let node: Node | null = root;

  do {
    const key = collector(node);
    if (key) refs[key] = node;
  } while ((node = walker.nextNode()));

  return refs as R;
};
