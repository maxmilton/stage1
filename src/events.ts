import { checkClick } from "./dev.ts";

// oxlint-disable node/no-process-env
export const ONCLICK: unique symbol = (
  process.env.NODE_ENV === "production"
    ? /* @__PURE__ */ Symbol()
    : /* @__PURE__ */ Symbol("ONCLICK")
) as never;
// oxlint-enable node/no-process-env

type ClickNode = Node & { [ONCLICK]?: (event: Event) => false | undefined };

/**
 * Walks from `event.target` up `parentNode` and calls only the first
 * `[ONCLICK]` handler. Its node is `this` and its return value passes through.
 * The search stops after checking `event.currentTarget` or reaching the end of the chain.
 * Call `handleClick` during dispatch. Afterwards `currentTarget` is null, so the search
 * can continue above the intended root. With slotted content the listener can also
 * fall outside the parent chain during dispatch.
 *
 * ```ts
 * button[ONCLICK] = save;
 * root.onclick = handleClick;
 * ```
 *
 * Use `onclick` only if you control that slot. A handler can then return false to prevent
 * default. Alternatively, use `defer(listen(root, "click", handleClick))` and call
 * `event.preventDefault()` explicitly because `addEventListener` ignores return values.
 *
 * Use one delegated listener per click path. Nested listeners can call the same handler
 * twice. Development builds warn when listeners on different targets reach the same
 * handler node for one event. See README "Delegated clicks".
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
 * - `listen` adds no batch, owner, or tracker. Synchronous dispatch inherits the caller's context.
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
