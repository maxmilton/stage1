import { checkClick } from "./dev.ts";

// oxlint-disable node/no-process-env
export const ONCLICK: unique symbol = (
  process.env.NODE_ENV === "production"
    ? /* @__PURE__ */ Symbol()
    : /* @__PURE__ */ Symbol("ONCLICK")
) as never;
// oxlint-enable node/no-process-env

type ClickNode = Node & { [ONCLICK]?: (event: Event) => false | undefined };

/** The event map of a common target. Augment one of these maps to type a custom event's name. */
// prettier-ignore
type EventMap<T> =
  T extends Window ? WindowEventMap :
  T extends Document ? DocumentEventMap :
  T extends HTMLElement ? HTMLElementEventMap :
  T extends SVGElement ? SVGElementEventMap :
  T extends Element ? ElementEventMap :
  unknown;

/** The event `T` dispatches as `K`: from its event map, or else from its `on${K}` property. */
type EventOf<T, K extends string> = K extends keyof EventMap<T>
  ? EventMap<T>[K]
  : `on${K}` extends keyof T
    ? NonNullable<T[`on${K}`]> extends (event: infer Ev, ...args: never[]) => unknown
      ? Ev extends Event
        ? Ev
        : Event
      : Event
    : Event;

/** A method, so that its parameters are bivariant: a handler may declare a narrower event. */
interface Handler<T, Ev> {
  // oxlint-disable-next-line typescript/method-signature-style
  handle(this: T, event: Ev): void;
}

/**
 * A click listener for an ancestor of the elements that have an `[ONCLICK]` handler: the document,
 * or a component's own root. Calls the first handler found from `event.target` up its `parentNode`s
 * (only that one, its `this` the element it is on), and returns what it returns. The walk ends at
 * the element listened on (`event.currentTarget`), its own handler included, so call it during the
 * event's dispatch: after it, there is no such element, and the walk goes on to the top.
 *
 * ```ts
 * button[ONCLICK] = save;
 * root.onclick = handleClick; // or document.onclick, for the whole page
 * defer(listen(container, "click", handleClick)); // an element that outlives the component
 * ```
 *
 * The `onclick` form can return `false` to prevent default (shorter than `event.preventDefault()`).
 * It is a single slot: where other code may set it, use `listen`, which ignores what a handler
 * returns.
 *
 * A click must meet one `handleClick` listener in its tree: a second one on the way up (a root
 * inside a root, a root in a page that listens on its document, a shadow root around slotted
 * content) calls the same handler again. Development builds warn. See README "Delegated clicks".
 */
// Loose equality is safe on nodes and keeps the bundled code smaller
// oxlint-disable-next-line typescript/consistent-return
export const handleClick = (event: Event): false | undefined => {
  for (
    let node = event.target as ClickNode | null | false, root = event.currentTarget;
    node;
    // oxlint-disable-next-line eqeqeq
    node = node != root && node.parentNode
  ) {
    if (node[ONCLICK]) {
      // oxlint-disable-next-line node/no-process-env
      if (process.env.NODE_ENV !== "production") checkClick(event, node);
      return node[ONCLICK](event);
    }
  }
};

/**
 * Adds an event listener and returns its cleanup, for a target that outlives the code listening to
 * it (a window, document, media query, or socket). Give the cleanup to an owner:
 *
 * ```ts
 * defer(listen(window, "resize", layout)); // not defer(() => listen(…)): that listens on disposal
 * effect(() => (get(open) ? listen(document, "keydown", onKey) : undefined));
 * const acquire = lease(() => listen(query, "change", update));
 * ```
 *
 * It is `addEventListener` and `removeEventListener`, with their semantics:
 *
 * - The same target, type, handler, and capture is one registration: the first cleanup removes it for
 *   every caller. Pass each caller's own closure, or share one listener with `lease`.
 * - A cleanup removes what matches when it is called, a later registration included. Call it once.
 * - Do not change `options.capture` after the call: the cleanup reads it again.
 * - The handler is not batched, and has the owner and tracker of the code that dispatches the event
 *   (none, for the browser's own).
 *
 * To type a custom event, declare it on the handler's parameter, or for every handler:
 *
 * ```ts
 * declare global {
 *   interface HTMLElementEventMap {
 *     "app:ready": CustomEvent<{ id: number }>;
 *   }
 * }
 * ```
 */
// The string intersection keeps event-name completions without widening an explicit K.
export const listen = <
  T extends EventTarget,
  K extends (keyof EventMap<T> & string) | (string & Record<never, never>),
>(
  target: T,
  type: K,
  handler: Handler<T, EventOf<T, K>>["handle"],
  options?: AddEventListenerOptions | boolean,
): (() => void) => {
  target.addEventListener(type, handler as EventListener, options);
  // oxlint-disable-next-line typescript/no-confusing-void-expression
  return () => target.removeEventListener(type, handler as EventListener, options);
};
