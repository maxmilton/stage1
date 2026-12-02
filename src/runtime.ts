import type { FlatRefs, InferRefs, Refs } from "./types.ts";
import { create } from "./utils.ts";

const template = /* @__PURE__ */ create("template");

/**
 * Creates a DOM node from a compiled template.
 *
 * @param html - HTML string.
 */
export const h = <T extends Node = Element>(html: string): ChildNode & T => {
  // nosemgrep: insecure-document-method
  template.innerHTML = html;
  return template.content.firstChild as ChildNode & T;
};

// Loose equality is safe on numbers and keeps the bundled code smaller; one
// ternary chain bundles smaller than a switch; charCodeAt is the cheapest read,
// and compile() keeps every char below the surrogates, where it equals
// codePointAt
// oxlint-disable eqeqeq, no-bitwise, no-nested-ternary, unicorn/no-nested-ternary, unicorn/prefer-code-point

/**
 * Collects node refs from a compiled template.
 *
 * @param root - Root node.
 * @param paths - Compiler-generated ref path encodings. Ref count plus 48 as a character,
 *   then one character per step, 48 plus: 0 root, 1 nextSibling, 2 firstChild, 3 parentNode,
 *   4 lastChild, 5 previousSibling; plus 8 to also save the node reached as the next ref.
 * @returns An array of ref nodes in template order.
 */
export const collect = /*@__NOINLINE__*/ <R extends Refs<R>>(
  root: Node,
  paths: string & InferRefs<R>,
): FlatRefs<R> => {
  const count = paths.charCodeAt(0) - 48;
  const refs = new Array<Node>(count);
  let index = 1;
  let slot = 0;
  let char: number;
  let step: number;
  let node: Node = root;

  // oxlint-disable typescript/no-non-null-assertion
  // Char codes over one-char strings, which compare far slower; the last step
  // saves the last ref
  while (slot < count) {
    char = paths.charCodeAt(index++);
    step = char & 7;
    // Codes 1 to 5 go from the most common step to the least; root (0) is
    // the fallback
    node =
      step == 1
        ? node.nextSibling!
        : step == 2
          ? node.firstChild!
          : step == 3
            ? node.parentNode!
            : step == 4
              ? node.lastChild!
              : step == 5
                ? node.previousSibling!
                : root;
    if (char & 8) refs[slot++] = node;
  }
  // oxlint-enable typescript/no-non-null-assertion

  return refs as FlatRefs<R>;
};
