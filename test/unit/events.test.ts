import { afterEach, describe, expect, expectTypeOf, mock, onTestFinished, test } from "bun:test";
import { cleanup, render } from "@maxmilton/test-utils/dom";
import { lease } from "../../src/composables/lease.ts";
import {
  handleClick,
  listen,
  ONCLICK,
  removeSyntheticClick,
  setupSyntheticClick,
} from "../../src/events.ts";
import type { h } from "../../src/runtime.ts";
import { defer, dispose, effect, get, scope, set, signal } from "../../src/signal.ts";

declare global {
  interface HTMLElement {
    /** `stage1` synthetic click event handler. */
    // oxlint-disable-next-line typescript/no-invalid-void-type
    [ONCLICK]?: (event: Event) => false | void | Promise<void>;
  }
  interface HTMLElementEventMap {
    "test:html": CustomEvent<{ id: number }>;
  }
  interface ElementEventMap {
    "test:element": CustomEvent<string>;
  }
}

describe("handleClick", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(handleClick).not.toBeAny();
    expectTypeOf(handleClick).toBeFunction();
    expectTypeOf(handleClick).parameters.toEqualTypeOf<[Event]>();
    expectTypeOf(handleClick).returns.not.toBeAny();
    expectTypeOf(handleClick).returns.not.toBeNever();
    expectTypeOf(handleClick).returns.toEqualTypeOf<false | undefined>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(handleClick).toBeFunction();
    expect(handleClick).not.toBeClass();
  });

  test("expects 1 parameter", () => {
    expect.assertions(1);
    expect(handleClick).toHaveParameters(1, 0);
  });

  test("returns undefined when no handler is found", () => {
    expect.assertions(1);
    expect(handleClick({} as Event)).toBeUndefined();
  });

  // Serial: renders into the shared document.body.
  describe.serial("in DOM", () => {
    afterEach(cleanup);

    test("returns undefined when event handler is noop", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      button[ONCLICK] = () => {};
      render(button);
      expect(handleClick({ target: button } as unknown as Event)).toBeUndefined();
    });

    test("returns false when event handler returns false", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      button[ONCLICK] = () => false;
      render(button);
      expect(handleClick({ target: button } as unknown as Event)).toBe(false);
    });

    test("calls synthetic event handler", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      handleClick({ target: button } as unknown as Event);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("passes the event to the handler", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const event = { target: button } as unknown as Event;
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      handleClick(event);
      expect(handler).toHaveBeenCalledWith(event);
    });

    test("calls only the nearest handler", () => {
      expect.assertions(2);
      const outer = document.createElement("div");
      const button = document.createElement("button");
      const outerHandler = mock(() => {});
      const buttonHandler = mock(() => {});
      outer[ONCLICK] = outerHandler;
      button[ONCLICK] = buttonHandler;
      outer.appendChild(button);
      render(outer);
      handleClick({ target: button } as unknown as Event);
      expect(buttonHandler).toHaveBeenCalledTimes(1);
      expect(outerHandler).not.toHaveBeenCalled();
    });

    test("does not call native event handler", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button.onclick = handler;
      render(button);
      handleClick({ target: button } as unknown as Event);
      expect(handler).toHaveBeenCalledTimes(0);
    });
  });
});

describe("setupSyntheticClick", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(setupSyntheticClick).not.toBeAny();
    expectTypeOf(setupSyntheticClick).toBeFunction();
    expectTypeOf(setupSyntheticClick).parameters.toEqualTypeOf<[]>();
    expectTypeOf(setupSyntheticClick).returns.not.toBeAny();
    expectTypeOf(setupSyntheticClick).returns.toBeVoid();
    expectTypeOf(setupSyntheticClick).returns.not.toBeUndefined();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(setupSyntheticClick).toBeFunction();
    expect(setupSyntheticClick).not.toBeClass();
  });

  test("expects 0 parameters", () => {
    expect.assertions(1);
    expect(setupSyntheticClick).toHaveParameters(0, 0);
  });

  // Serial: adds a listener to the shared document.
  test.serial("returns undefined", () => {
    expect.assertions(1);
    onTestFinished(removeSyntheticClick);
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(setupSyntheticClick()).toBeUndefined();
  });

  // Serial: renders into the shared document.body and adds a document listener.
  describe.serial("in DOM", () => {
    afterEach(cleanup);

    test("calls synthetic click event handler on element.click()", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      button.click();
      button.click();
      button.click();
      expect(handler).toHaveBeenCalledTimes(3);
    });

    test("calls synthetic click event handler on a dispatched click event", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      const event = new window.MouseEvent("click", {
        view: window,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      button.dispatchEvent(event);
      button.dispatchEvent(event);
      expect(handler).toHaveBeenCalledTimes(3);
    });

    test("does not call synthetic event click handler on non-click event", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      // Bubbles so it reaches the document listener; a non-bubbling event would pass vacuously.
      button.dispatchEvent(new window.Event("mouseover", { bubbles: true }));
      expect(handler).not.toHaveBeenCalled();
    });

    test("propagates click event from deeply nested element", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const div = document.createElement("div");
      const span = document.createElement("span");
      const img = document.createElement("img");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      button.appendChild(div);
      div.appendChild(span);
      span.appendChild(img);
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      img.click();
      img.click();
      img.click();
      expect(handler).toHaveBeenCalledTimes(3);
    });

    test("propagates up to document body", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      document.body[ONCLICK] = handler;
      onTestFinished(() => {
        // oxlint-disable-next-line typescript/no-dynamic-delete
        delete document.body[ONCLICK];
      });
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      button.click();
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("no longer propagates click event once handled", () => {
      expect.assertions(1);
      const div1 = document.createElement("div");
      const div2 = document.createElement("div");
      const handler = mock(() => {});
      div1[ONCLICK] = handler;
      div2[ONCLICK] = handler;
      div1.appendChild(div2);
      render(div1);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      div2.click();
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("does not call handler if synthetic event is not setup", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      button.click();
      expect(handler).not.toHaveBeenCalled();
    });

    test("does not call handler if event originates from another DOM tree branch", () => {
      expect.assertions(2);
      const div = document.createElement("div");
      const button1 = document.createElement("button");
      const button2 = document.createElement("button");
      const handler1 = mock(() => {});
      const handler2 = mock(() => {});
      button1[ONCLICK] = handler1;
      button2[ONCLICK] = handler2;
      render(div);
      div.appendChild(button1);
      div.appendChild(button2);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      button1.click();
      expect(handler1).toHaveBeenCalledTimes(1);
      expect(handler2).not.toHaveBeenCalled();
    });

    test("only registers synthetic click handler once", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      setupSyntheticClick();
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      button.click();
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });
});

describe("removeSyntheticClick", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(removeSyntheticClick).not.toBeAny();
    expectTypeOf(removeSyntheticClick).toBeFunction();
    expectTypeOf(removeSyntheticClick).parameters.toEqualTypeOf<[]>();
    expectTypeOf(removeSyntheticClick).returns.not.toBeAny();
    expectTypeOf(removeSyntheticClick).returns.toBeVoid();
    expectTypeOf(removeSyntheticClick).returns.not.toBeUndefined();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(removeSyntheticClick).toBeFunction();
    expect(removeSyntheticClick).not.toBeClass();
  });

  test("expects 0 parameters", () => {
    expect.assertions(1);
    expect(removeSyntheticClick).toHaveParameters(0, 0);
  });

  // Serial: removes a listener from the shared document.
  test.serial("returns undefined", () => {
    expect.assertions(1);
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(removeSyntheticClick()).toBeUndefined();
  });

  // Serial: renders into the shared document.body and adds a document listener.
  // Cleanup also calls removeSyntheticClick() so a failed assertion can't leak the listener.
  describe.serial("in DOM", () => {
    afterEach(cleanup);

    test("does not call synthetic click handler after removal", () => {
      expect.assertions(2);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      button.click();
      expect(handler).toHaveBeenCalledTimes(1);
      removeSyntheticClick();
      button.click();
      button.click();
      button.click();
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("is safe to call more than once", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      render(button);
      setupSyntheticClick();
      onTestFinished(removeSyntheticClick);
      removeSyntheticClick();
      removeSyntheticClick();
      button.click();
      expect(handler).not.toHaveBeenCalled();
    });
  });
});

// Targets are Bun's own EventTarget: happy-dom removes a listener whatever its capture.
describe("listen", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(listen).not.toBeAny();
    expectTypeOf(listen).toBeFunction();
    expectTypeOf(listen).returns.not.toBeAny();
    expectTypeOf(listen).returns.toEqualTypeOf<() => void>();
    expectTypeOf(listen<EventTarget, "x">).parameters.toEqualTypeOf<
      [
        target: EventTarget,
        type: "x",
        handler: (this: EventTarget, event: Event) => void,
        options?: AddEventListenerOptions | boolean | undefined,
      ]
    >();
    // The map's names complete
    expectTypeOf<Parameters<typeof listen<HTMLElement, "x">>[1]>().toEqualTypeOf<
      "x" | keyof HTMLElementEventMap
    >();
    expectTypeOf(
      ({
        win,
        doc,
        element,
        video,
        body,
        svg,
        math,
        made,
        socket,
        query,
        source,
        target,
        name,
        missing,
      }: {
        win: Window & typeof globalThis;
        doc: Document;
        element: HTMLElement;
        video: HTMLVideoElement;
        body: HTMLBodyElement;
        svg: SVGElement;
        math: MathMLElement;
        made: ReturnType<typeof h<Element>>;
        socket: WebSocket;
        query: MediaQueryList;
        source: EventSource;
        target: EventTarget;
        name: string;
        missing: HTMLElement | null;
      }) => {
        listen(element, "click", (event) => {
          expectTypeOf(event).toEqualTypeOf<PointerEvent>();
        });
        // From the event map: names with no on* property, which would hide a missing row
        listen(win, "focusin", (event) => {
          expectTypeOf(event).toEqualTypeOf<FocusEvent>();
        });
        listen(doc, "compositionend", (event) => {
          expectTypeOf(event).toEqualTypeOf<CompositionEvent>();
        });
        listen(element, "focusin", (event) => {
          expectTypeOf(event).toEqualTypeOf<FocusEvent>();
        });
        listen(svg, "focusin", (event) => {
          expectTypeOf(event).toEqualTypeOf<FocusEvent>();
        });
        // From its on* property
        listen(video, "encrypted", (event) => {
          expectTypeOf(event).toEqualTypeOf<MediaEncryptedEvent>();
        });
        listen(body, "storage", (event) => {
          expectTypeOf(event).toEqualTypeOf<StorageEvent>();
        });
        listen(socket, "close", (event) => {
          expectTypeOf(event).toEqualTypeOf<CloseEvent>();
        });
        listen(query, "change", (event) => {
          expectTypeOf(event).toEqualTypeOf<MediaQueryListEvent>();
        });
        // Otherwise an Event
        listen(target, "click", (event) => {
          expectTypeOf(event).toEqualTypeOf<Event>();
        });
        listen(element, "unknown", (event) => {
          expectTypeOf(event).toEqualTypeOf<Event>();
        });
        listen(element, name, (event) => {
          expectTypeOf(event).toEqualTypeOf<Event>();
        });
        // Augmented maps
        listen(video, "test:html", (event) => {
          expectTypeOf(event).toEqualTypeOf<CustomEvent<{ id: number }>>();
        });
        listen(made, "test:element", (event) => {
          expectTypeOf(event).toEqualTypeOf<CustomEvent<string>>();
        });
        listen(math, "test:element", (event) => {
          expectTypeOf(event).toEqualTypeOf<CustomEvent<string>>();
        });
        listen(element, "click", function handler() {
          expectTypeOf(this).toEqualTypeOf<HTMLElement>();
        });
        // A handler may declare a narrower event
        listen(target, "custom", (_event: CustomEvent<number>) => {});
        listen(source, "named", (_event: MessageEvent<string>) => {});
        // @ts-expect-error - a click is not a KeyboardEvent
        listen(element, "click", (_event: KeyboardEvent) => {});
        // @ts-expect-error - the target may be null
        listen(missing, "click", () => {});
        // @ts-expect-error - a handler is a function
        listen(element, "click", { handleEvent() {} });
      },
    ).toBeFunction();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(listen).toBeFunction();
    expect(listen).not.toBeClass();
  });

  test("expects 4 parameters", () => {
    expect.assertions(1);
    expect(listen).toHaveParameters(4, 0);
  });

  test("calls the handler with the event", () => {
    expect.assertions(1);
    const target = new EventTarget();
    const seen: Event[] = [];
    listen(target, "ping", (event) => {
      seen.push(event);
    });
    const event = new Event("ping");
    target.dispatchEvent(event);
    expect(seen).toEqual([event]);
  });

  test("calls the handler with the target as this", () => {
    expect.assertions(1);
    const target = new EventTarget();
    let self: unknown;
    listen(target, "ping", function handler() {
      // oxlint-disable-next-line typescript/no-this-alias unicorn/no-this-assignment
      self = this;
    });
    target.dispatchEvent(new Event("ping"));
    expect(self).toBe(target);
  });

  test("does not call the handler for another type", () => {
    expect.assertions(1);
    const target = new EventTarget();
    const handler = mock(() => {});
    listen(target, "ping", handler);
    target.dispatchEvent(new Event("pong"));
    expect(handler).not.toHaveBeenCalled();
  });

  describe("options", () => {
    test("once calls the handler for the first event only", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      listen(target, "ping", handler, { once: true });
      target.dispatchEvent(new Event("ping"));
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("signal removes the listener when it aborts", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const controller = new AbortController();
      listen(target, "ping", handler, { signal: controller.signal });
      controller.abort();
      target.dispatchEvent(new Event("ping"));
      expect(handler).not.toHaveBeenCalled();
    });
  });

  describe("cleanup", () => {
    test("removes the listener", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const off = listen(target, "ping", handler);
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).not.toHaveBeenCalled();
    });

    test.each([
      ["true", true],
      ["{ capture: true }", { capture: true }],
    ])("removes a listener added with %s", (_, options) => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const off = listen(target, "ping", handler, options);
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).not.toHaveBeenCalled();
    });

    test("keeps the same handler's listener of the other capture", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const off = listen(target, "ping", handler);
      listen(target, "ping", handler, true);
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("keeps another handler's listener", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const off = listen(target, "ping", () => {});
      listen(target, "ping", handler);
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("stops a later listener of the event being dispatched", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      let off = (): void => {};
      listen(target, "ping", () => {
        off();
      });
      off = listen(target, "ping", handler);
      target.dispatchEvent(new Event("ping"));
      expect(handler).not.toHaveBeenCalled();
    });

    test("accepted tradeoff: one call's cleanup removes a listener two calls share", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const off = listen(target, "ping", handler);
      listen(target, "ping", handler);
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).not.toHaveBeenCalled();
    });

    test("accepted tradeoff: a second call removes a later registration", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const off = listen(target, "ping", handler);
      off();
      listen(target, "ping", handler);
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).not.toHaveBeenCalled();
    });

    test("accepted tradeoff: misses the listener when options.capture has changed", () => {
      expect.assertions(1);
      const target = new EventTarget();
      const handler = mock(() => {});
      const options = { capture: true };
      const off = listen(target, "ping", handler, options);
      options.capture = false;
      off();
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });

  describe("with owners", () => {
    test("deferred, stays until the owner is disposed", () => {
      expect.assertions(2);
      const target = new EventTarget();
      const handler = mock(() => {});
      const root = scope(() => {
        defer(listen(target, "ping", handler));
      });
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
      dispose(root);
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("returned from a scope, stays until the scope is disposed", () => {
      expect.assertions(2);
      const target = new EventTarget();
      const handler = mock(() => {});
      const root = scope(() => listen(target, "ping", handler));
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
      dispose(root);
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("returned from an effect, stays until its next run", () => {
      expect.assertions(2);
      const target = new EventTarget();
      const handler = mock(() => {});
      const open = signal(true);
      effect(() => (get(open) ? listen(target, "ping", handler) : undefined));
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
      set(open, false);
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("returned from a lease, stays until its last release", () => {
      expect.assertions(2);
      const target = new EventTarget();
      const handler = mock(() => {});
      const acquire = lease(() => listen(target, "ping", handler));
      const first = scope(acquire);
      const second = scope(acquire);
      dispose(first);
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
      dispose(second);
      target.dispatchEvent(new Event("ping"));
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });
});
