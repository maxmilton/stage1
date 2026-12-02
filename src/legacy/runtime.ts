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
 * hr, script and style) are unsupported: parsers build that content
 * differently, so the distances miss. The default runtime is not affected.
 *
 * @param root - Root node.
 * @param keys - Ref key names.
 * @param distances - Distances from previous ref node or root.
 * @returns An object mapping ref nodes keyed by their ref name.
 */
export const collect = /*@__NOINLINE__*/ <R extends Refs<R>>(
  root: Node,
  keys: readonly string[],
  distances: readonly number[] & InferRefs<R>,
): R => {
  const refs: Refs = {};
  const length = keys.length;
  let index = 0;
  let steps: number;
  let current: Node;
  let node: Node | null = root;

  for (; index < length; ++index) {
    steps = distances[index];

    while (steps--) {
      current = node;
      node = node.firstChild || node.nextSibling;

      while (!node) {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        current = current.parentNode!;
        node = current.nextSibling;
      }
    }
    refs[keys[index]] = node;
  }

  return refs as R;
};
