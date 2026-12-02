import {
  afterEach,
  describe,
  expect,
  expectTypeOf,
  mock,
  onTestFinished,
  spyOn,
  test,
} from "bun:test";
import { cleanup, render } from "@maxmilton/test-utils/dom";
import { lease } from "../../src/composables/lease.ts";
import { handleClick, listen, ONCLICK } from "../../src/events.ts";
import type { h } from "../../src/runtime.ts";
import {
  context,
  defer,
  dispose,
  effect,
  get,
  inject,
  owner,
  provide,
  scope,
  set,
  signal,
  within,
} from "../../src/signal.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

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

    test("calls the handler with its element as this", () => {
      expect.assertions(1);
      const button = document.createElement("button");
      const icon = button.appendChild(document.createElement("i"));
      let self: unknown;
      button[ONCLICK] = function handler() {
        // oxlint-disable-next-line typescript/no-this-alias unicorn/no-this-assignment
        self = this;
      };
      render(button);
      handleClick({ target: icon } as unknown as Event);
      expect(self).toBe(button);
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

// Serial: renders into the shared document.body and listens on the document.
describe.serial("handleClick on the document", () => {
  afterEach(cleanup);

  /** Listens until the test ends, whatever its outcome. */
  const start = (): void => {
    document.onclick = handleClick;
    onTestFinished(() => {
      document.onclick = null;
    });
  };

  test("calls the handler of an element on its click()", () => {
    expect.assertions(1);
    const button = document.createElement("button");
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    render(button);
    start();
    button.click();
    button.click();
    button.click();
    expect(handler).toHaveBeenCalledTimes(3);
  });

  test("calls the handler each time one event is dispatched", () => {
    expect.assertions(1);
    const button = document.createElement("button");
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    render(button);
    start();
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

  test("calls the handler of a distant ancestor of the target", () => {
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
    start();
    img.click();
    img.click();
    img.click();
    expect(handler).toHaveBeenCalledTimes(3);
  });

  test("calls the document body's handler", () => {
    expect.assertions(1);
    const button = document.createElement("button");
    const handler = mock(() => {});
    document.body[ONCLICK] = handler;
    onTestFinished(() => {
      // oxlint-disable-next-line typescript/no-dynamic-delete
      delete document.body[ONCLICK];
    });
    render(button);
    start();
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("calls no handler above the one it called", () => {
    expect.assertions(1);
    const div1 = document.createElement("div");
    const div2 = document.createElement("div");
    const handler = mock(() => {});
    div1[ONCLICK] = handler;
    div2[ONCLICK] = handler;
    div1.appendChild(div2);
    render(div1);
    start();
    div2.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("does not call the handlers of the target's siblings", () => {
    expect.assertions(2);
    const div = document.createElement("div");
    const previous = div.appendChild(document.createElement("button"));
    const target = div.appendChild(document.createElement("button"));
    const next = div.appendChild(document.createElement("button"));
    const previousHandler = mock(() => {});
    const nextHandler = mock(() => {});
    previous[ONCLICK] = previousHandler;
    next[ONCLICK] = nextHandler;
    render(div);
    start();
    target.click();
    expect(previousHandler).not.toHaveBeenCalled();
    expect(nextHandler).not.toHaveBeenCalled();
  });

  test("without a listener, calls no handler", () => {
    expect.assertions(1);
    const button = document.createElement("button");
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    render(button);
    button.click();
    expect(handler).not.toHaveBeenCalled();
  });

  test("through listen, calls the handler until its cleanup", () => {
    expect.assertions(2);
    const button = document.createElement("button");
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    render(button);
    // oxlint-disable-next-line typescript/strict-void-return
    const off = listen(document, "click", handleClick);
    onTestFinished(off);
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);
    off();
    button.click();
    button.click();
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

// One listener on a component's own element, instead of the document's. What only a browser shows
// (shadow roots, default actions) is in test/e2e/browser-events.spec.ts.
// Serial: renders into the shared document.body.
describe.serial("handleClick on a root", () => {
  afterEach(cleanup);

  /** `outer > inner > button > icon`, rendered. */
  const tree = () => {
    const outer = document.createElement("div");
    const inner = outer.appendChild(document.createElement("div"));
    const button = inner.appendChild(document.createElement("button"));
    const icon = button.appendChild(document.createElement("i"));
    render(outer);
    return { outer, inner, button, icon };
  };

  /** What `fn` logs through console.warn. */
  const warnings = (fn: () => void): unknown[][] => {
    using warn = spyOn(console, "warn").mockImplementation(() => {});
    fn();
    return warn.mock.calls;
  };

  test("as its onclick, calls a handler inside it", () => {
    expect.assertions(1);
    const { outer, button, icon } = tree();
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    outer.onclick = handleClick;
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("through listen, calls a handler inside it", () => {
    expect.assertions(1);
    const { outer, button, icon } = tree();
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    // oxlint-disable-next-line typescript/strict-void-return
    listen(outer, "click", handleClick);
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("calls the root's own handler", () => {
    expect.assertions(1);
    const { outer, icon } = tree();
    const handler = mock(() => {});
    outer[ONCLICK] = handler;
    outer.onclick = handleClick;
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("does not hear a click outside it", () => {
    expect.assertions(1);
    const { outer } = tree();
    const other = document.createElement("button");
    const handler = mock(() => {});
    other[ONCLICK] = handler;
    render(other);
    outer.onclick = handleClick;
    other.click();
    expect(handler).not.toHaveBeenCalled();
  });

  test("hears a click in a detached tree", () => {
    expect.assertions(1);
    const { outer, button, icon } = tree();
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    outer.onclick = handleClick;
    outer.remove();
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("calls the handler of an element moved into it", () => {
    expect.assertions(1);
    const { inner, button, icon } = tree();
    const other = document.createElement("div");
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    inner.onclick = handleClick;
    other.onclick = handleClick;
    render(other);
    other.appendChild(button);
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  describe("with owners", () => {
    test("deferred, its elements are inert once the owner is disposed", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      const app = scope(() => {
        // oxlint-disable-next-line typescript/strict-void-return
        defer(listen(outer, "click", handleClick));
      });
      icon.click();
      dispose(app);
      icon.click();
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test("within an owner, a handler runs as that owner", () => {
      expect.assertions(2);
      const { outer, button, icon } = tree();
      const key = context<string>();
      let seen: unknown[] = [];
      button[ONCLICK] = () => {
        seen = [inject(key), owner()];
      };
      const app = scope(() => {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        const self = owner()!;
        provide(key, "provided");
        outer.onclick = (event) => within(self, () => handleClick(event));
      });
      icon.click();
      expect(seen[0]).toBe("provided");
      expect(seen[1]).toBe(app);
    });

    test("within an owner, a handler's effects are disposed with it", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      const value = signal(0);
      const seen: number[] = [];
      button[ONCLICK] = () => {
        effect(() => {
          seen.push(get(value));
        });
      };
      const app = scope(() => {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        const self = owner()!;
        outer.onclick = (event) => within(self, () => handleClick(event));
      });
      icon.click();
      dispose(app);
      set(value, 1);
      expect(seen).toEqual([0]);
    });

    test("within a disposed owner, calls no handler", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      const app = scope(() => {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        const self = owner()!;
        outer.onclick = (event) => within(self, () => handleClick(event));
      });
      dispose(app);
      icon.click();
      expect(handler).not.toHaveBeenCalled();
    });

    test("leased, roots inside roots call a handler once", () => {
      expect.assertions(1);
      const { button, icon } = tree();
      const handler = mock(() => {});
      button[ONCLICK] = handler;
      // oxlint-disable-next-line typescript/strict-void-return
      const clicks = lease(() => listen(document, "click", handleClick));
      const root = scope(() => {
        defer(clicks());
        scope(() => {
          defer(clicks());
        });
      });
      onTestFinished(() => {
        dispose(root);
      });
      icon.click();
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });

  test("does not call a handler above it", () => {
    expect.assertions(1);
    const { outer, inner, icon } = tree();
    const handler = mock(() => {});
    outer[ONCLICK] = handler;
    inner.onclick = handleClick;
    icon.click();
    expect(handler).not.toHaveBeenCalled();
  });

  test("called by its listener, does not call a handler above it", () => {
    expect.assertions(1);
    const { outer, inner, icon } = tree();
    const handler = mock(() => {});
    outer[ONCLICK] = handler;
    inner.onclick = (event) => handleClick(event);
    icon.click();
    expect(handler).not.toHaveBeenCalled();
  });

  test("returns undefined, not false, for a click nothing in it handles", () => {
    expect.assertions(1);
    const { inner, icon } = tree();
    let result: unknown = "not called";
    inner.onclick = (event) => {
      result = handleClick(event);
    };
    icon.click();
    expect(result).toBeUndefined();
  });

  test("leaves a click it has no handler for to the root around it", () => {
    expect.assertions(1);
    const { outer, inner, icon } = tree();
    const handler = mock(() => {});
    outer[ONCLICK] = handler;
    inner.onclick = handleClick;
    outer.onclick = handleClick;
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  describe("without a root to end at", () => {
    const OUTSIDE = [
      "stage1: handleClick called outside its event's dispatch, so its walk has no root to end at",
    ];
    const LEFT = [
      "stage1: handleClick called a handler outside the element it listens on: check that it contains event.target",
    ];

    test.if(DEV)("dev: warns when the event's dispatch is over", () => {
      expect.assertions(1);
      const { outer, icon } = tree();
      outer[ONCLICK] = () => {};
      expect(
        warnings(() => {
          handleClick({ target: icon, currentTarget: null } as unknown as Event);
        }),
      ).toEqual([OUTSIDE]);
    });

    test.if(DEV)("dev: warns for a connected handler outside the element listened on", () => {
      expect.assertions(1);
      const { button, icon } = tree();
      const other = document.createElement("div");
      button[ONCLICK] = () => {};
      expect(
        warnings(() => {
          handleClick({ target: icon, currentTarget: other } as unknown as Event);
        }),
      ).toEqual([LEFT]);
    });

    test("does not warn when an earlier listener removed the target", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      button[ONCLICK] = () => {};
      button.remove();
      expect(
        warnings(() => {
          handleClick({ target: icon, currentTarget: outer } as unknown as Event);
        }),
      ).toBeEmpty();
    });

    test("does not warn for a direct call, which has no listener", () => {
      expect.assertions(1);
      const { button, icon } = tree();
      button[ONCLICK] = () => {};
      expect(
        warnings(() => {
          handleClick({ target: icon } as unknown as Event);
        }),
      ).toBeEmpty();
    });

    test("does not warn for a listener on the window", () => {
      expect.assertions(1);
      const { button, icon } = tree();
      button[ONCLICK] = () => {};
      expect(
        warnings(() => {
          handleClick({ target: icon, currentTarget: window } as unknown as Event);
        }),
      ).toBeEmpty();
    });
  });

  test("accepted tradeoff: listening on two of a click's ancestors calls a handler twice", () => {
    expect.assertions(1);
    const { outer, inner, button, icon } = tree();
    const handler = mock(() => {});
    button[ONCLICK] = handler;
    inner.onclick = handleClick;
    outer.onclick = handleClick;
    warnings(() => {
      icon.click();
    });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  test("a handler that stops propagation is called once in a root inside a root", () => {
    expect.assertions(1);
    const { outer, inner, button, icon } = tree();
    const handler = mock((event: Event) => {
      event.stopPropagation();
    });
    button[ONCLICK] = handler;
    inner.onclick = handleClick;
    outer.onclick = handleClick;
    icon.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  describe("the same handler called twice for one click", () => {
    const TWICE = [
      "stage1: handleClick called the same handler twice for one click: it listens on two of the click's ancestors",
    ];

    test.if(DEV)("dev: warns for a root inside a root", () => {
      expect.assertions(1);
      const { outer, inner, button, icon } = tree();
      button[ONCLICK] = () => {};
      inner.onclick = handleClick;
      outer.onclick = handleClick;
      expect(
        warnings(() => {
          icon.click();
        }),
      ).toEqual([TWICE]);
    });

    test.if(DEV)("dev: warns for a root in a listening document", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      button[ONCLICK] = () => {};
      outer.onclick = handleClick;
      document.onclick = handleClick;
      onTestFinished(() => {
        document.onclick = null;
      });
      expect(
        warnings(() => {
          icon.click();
        }),
      ).toEqual([TWICE]);
    });

    test("does not warn for a handler above a root that has none", () => {
      expect.assertions(1);
      const { outer, inner, icon } = tree();
      outer[ONCLICK] = () => {};
      inner.onclick = handleClick;
      outer.onclick = handleClick;
      expect(
        warnings(() => {
          icon.click();
        }),
      ).toBeEmpty();
    });

    test("does not warn for two clicks", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      button[ONCLICK] = () => {};
      outer.onclick = handleClick;
      expect(
        warnings(() => {
          icon.click();
          icon.click();
        }),
      ).toBeEmpty();
    });

    test("does not warn for one event dispatched twice", () => {
      expect.assertions(1);
      const { outer, button, icon } = tree();
      const event = new window.MouseEvent("click", { bubbles: true });
      button[ONCLICK] = () => {};
      outer.onclick = handleClick;
      expect(
        warnings(() => {
          icon.dispatchEvent(event);
          icon.dispatchEvent(event);
        }),
      ).toBeEmpty();
    });

    test("does not warn for two elements' handlers, one per listener", () => {
      expect.assertions(1);
      const { outer, inner, button, icon } = tree();
      button[ONCLICK] = () => {
        // Found by the inner listener only
        // oxlint-disable-next-line typescript/no-dynamic-delete
        delete button[ONCLICK];
      };
      outer[ONCLICK] = () => {};
      inner.onclick = handleClick;
      outer.onclick = handleClick;
      expect(
        warnings(() => {
          icon.click();
        }),
      ).toBeEmpty();
    });

    test.if(!DEV)("production: does not warn", () => {
      expect.assertions(1);
      const { outer, inner, button, icon } = tree();
      button[ONCLICK] = () => {};
      inner.onclick = handleClick;
      outer.onclick = handleClick;
      expect(
        warnings(() => {
          icon.click();
        }),
      ).toBeEmpty();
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
    expectTypeOf<Parameters<typeof listen<HTMLElement, "x">>[1]>().toEqualTypeOf<"x">();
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
        mixedName,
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
        mixedName: "click" | "keydown";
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
        listen<HTMLElement, "click">(element, "click", (event) => {
          expectTypeOf(event).toEqualTypeOf<PointerEvent>();
        });
        listen(element, mixedName, (event) => {
          expectTypeOf(event).toEqualTypeOf<PointerEvent | KeyboardEvent>();
        });
        // @ts-expect-error - the explicitly selected event name must match the argument
        listen<HTMLElement, "click">(element, "keydown", (_event: PointerEvent) => {});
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
