import type { InferRefs, Refs } from "./types.ts";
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

/**
 * Collects node refs from a compiled template.
 *
 * Refs after a `<select>` with rich content (anything but option, optgroup,
 * hr, script, and style) are unsupported: parsers build that content
 * differently, so the distances miss. The default runtime is not affected.
 *
 * @param root - Root node.
 * @param k - Ref keys in template order.
 * @param d - Depth-first walk distances from the previous ref or template root.
 * @returns An object mapping ref keys to their nodes.
 */
export const collect = /*@__NOINLINE__*/ <R extends Refs<R>>(
  root: Node,
  k: readonly string[],
  d: readonly number[] & InferRefs<R>,
): R => {
  const refs: Refs = {};
  const len = k.length;
  let index = 0;
  let distance: number;
  let current: Node;
  let node: Node | null = root;

  for (; index < len; ++index) {
    distance = d[index];

    while (distance--) {
      current = node;
      node = node.firstChild || node.nextSibling;

      while (!node) {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        current = current.parentNode!;
        node = current.nextSibling;
      }
    }
    refs[k[index]] = node;
  }

  return refs as R;
};
