export const ONCLICK = Symbol();

type ClickNode = Node & { [ONCLICK]?: (event: Event) => false | undefined };

// oxlint-disable-next-line typescript/consistent-return
export const handleClick = (event: Event): false | undefined => {
  let node = event.target as ClickNode | null;

  while (node) {
    if (node[ONCLICK]) {
      return node[ONCLICK](event);
    }
    node = node.parentNode;
  }
};

/**
 * Installs the legacy document listener with `addEventListener`, which ignores return
 * values. Use the legacy `ONCLICK` symbol for handlers. If you control the document's
 * `onclick` slot, you can use this shorter alternative and return false to prevent default.
 *
 * ```ts
 * import { handleClick } from "stage1/legacy";
 * document.onclick = handleClick;
 * ```
 */
export const setupSyntheticClick = (): void => {
  // oxlint-disable-next-line typescript/strict-void-return
  document.addEventListener("click", handleClick);
};

export const removeSyntheticClick = (): void => {
  // oxlint-disable-next-line typescript/strict-void-return
  document.removeEventListener("click", handleClick);
};
