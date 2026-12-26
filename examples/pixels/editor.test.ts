// The editor and its tools without the DOM: input comes as events on plain event targets, and the
// image is read as a picture, a row per string and a hex digit per pixel (palette index).

import { describe, expect, test } from "bun:test";
import { dispose, effect, get, scope, set, signal } from "stage1";
import { Editor, type Point } from "./editor.ts";
import { fill, line, pencil } from "./tools.ts";

const WHITE = 7;
const RED = 8;
const BLUE = 12;

/** A blank picture, 6 by 4 white pixels. */
const BLANK = ["777777", "777777", "777777", "777777"];

/**
 * A 6 by 4 white editor on the pencil, drawing in black, running its tools on plain targets: a
 * pointer event's `clientX` and `clientY` are the pixel's column and row. Disposed at the end of
 * the block (`using`).
 */
const open = () => {
  const canvas = new window.EventTarget();
  const doc = new window.EventTarget();
  const cursor = signal<Point>({ column: 0, row: 0 });
  const editor = new Editor(6, 4, WHITE, pencil);
  const root = scope(() => {
    editor.use({
      canvas,
      document: doc,
      cursor,
      at: (event) => ({ column: event.clientX, row: event.clientY }),
    });
  });
  const pointer = (target: EventTarget, type: string, [column, row]: number[], init = {}) => {
    // The main button held until the release, as in a drag
    const buttons = type === "pointerup" ? 0 : 1;
    target.dispatchEvent(
      new window.PointerEvent(type, {
        pointerId: 1,
        buttons,
        clientX: column,
        clientY: row,
        ...init,
      }),
    );
  };
  const key = (target: EventTarget, type: string, name: string, init = {}) => {
    target.dispatchEvent(new window.KeyboardEvent(type, { key: name, ...init }));
  };
  return {
    editor,
    cursor,
    /** The image, a row per string and a hex digit per pixel. */
    picture: (): string[] =>
      Array.from({ length: 4 }, (_, row) =>
        [...editor.image.v.subarray(row * 6, row * 6 + 6)]
          .map((colour) => colour.toString(16))
          .join(""),
      ),
    press: (at: number[], init = {}) => {
      pointer(canvas, "pointerdown", at, init);
    },
    move: (at: number[], init = {}) => {
      pointer(doc, "pointermove", at, init);
    },
    release: (at: number[], init = {}) => {
      pointer(doc, "pointerup", at, init);
    },
    cancel: (at: number[], init = {}) => {
      pointer(doc, "pointercancel", at, init);
    },
    /** Space down on the canvas, as a keyboard stroke starts. */
    space: (init = {}) => {
      key(canvas, "keydown", " ", init);
    },
    keyUp: (name: string) => {
      key(doc, "keyup", name);
    },
    escape: () => {
      key(doc, "keydown", "Escape");
    },
    /** The canvas loses the focus. */
    blur: () => {
      canvas.dispatchEvent(new window.FocusEvent("blur"));
    },
    [Symbol.dispose]: () => {
      dispose(root);
    },
  };
};

describe("the pencil", () => {
  test("a press paints the pixel under it in the chosen colour", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.colour, RED);
    page.press([2, 1]);
    expect(page.picture()).toEqual(["777777", "778777", "777777", "777777"]);
  });

  test("a drag paints every pixel between its moves, however far apart", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.move([5, 0]);
    page.move([5, 3]);
    expect(page.picture()).toEqual(["000000", "777770", "777770", "777770"]);
  });

  test("a drag off the image paints what is on it", () => {
    expect.assertions(1);
    using page = open();
    page.press([4, 1]);
    page.move([8, 1]);
    expect(page.picture()).toEqual(["777777", "777700", "777777", "777777"]);
  });

  test("a button other than the main one starts nothing", () => {
    expect.assertions(1);
    using page = open();
    page.press([1, 1], { button: 2 });
    page.release([1, 1], { button: 2 });
    expect(page.picture()).toEqual(BLANK);
  });

  test("another pointer neither moves the stroke nor ends it", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.press([3, 3], { pointerId: 2 });
    page.move([3, 2], { pointerId: 2 });
    page.release([3, 2], { pointerId: 2 });
    page.cancel([3, 2], { pointerId: 2 });
    page.move([1, 0]);
    expect(page.picture()).toEqual(["007777", "777777", "777777", "777777"]);
  });
});

describe("the line", () => {
  test("shows only the line from the press to the pointer as it moves", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.tool, line);
    page.press([0, 0]);
    page.move([5, 3]);
    page.move([5, 0]);
    expect(page.picture()).toEqual(["000000", "777777", "777777", "777777"]);
  });

  test("a step it commits undoes to the image before the stroke", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.tool, line);
    page.press([0, 3]);
    page.move([5, 3]);
    page.move([5, 0]);
    page.release([5, 0]);
    page.editor.undo();
    expect(page.picture()).toEqual(BLANK);
  });
});

describe("the fill", () => {
  test("paints the area of one colour around the pixel, not past other colours", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.tool, line);
    page.press([2, 0]);
    page.move([2, 3]);
    page.release([2, 3]);
    set(page.editor.tool, fill);
    set(page.editor.colour, BLUE);
    page.press([5, 1]);
    expect(page.picture()).toEqual(["770ccc", "770ccc", "770ccc", "770ccc"]);
  });

  test("dragged, fills the area under the pointer instead", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.tool, line);
    page.press([2, 0]);
    page.move([2, 3]);
    page.release([2, 3]);
    set(page.editor.tool, fill);
    set(page.editor.colour, BLUE);
    page.press([5, 1]);
    page.move([0, 1]);
    expect(page.picture()).toEqual(["cc0777", "cc0777", "cc0777", "cc0777"]);
  });
});

describe("a keyboard stroke", () => {
  test("Space paints at the cursor, and the cursor's moves draw while it is down", () => {
    expect.assertions(1);
    using page = open();
    set(page.cursor, { column: 1, row: 1 });
    page.space();
    set(page.cursor, { column: 2, row: 1 });
    set(page.cursor, { column: 2, row: 2 });
    expect(page.picture()).toEqual(["777777", "700777", "770777", "777777"]);
  });

  test("Space's release commits one step", () => {
    expect.assertions(2);
    using page = open();
    page.space();
    set(page.cursor, { column: 1, row: 0 });
    page.keyUp(" ");
    expect(get(page.editor.canUndo)).toBe(true);
    page.editor.undo();
    expect(page.picture()).toEqual(BLANK);
  });

  test("after Escape, the still-held Space's repeats start no new stroke", () => {
    expect.assertions(1);
    using page = open();
    page.space();
    page.escape();
    page.space({ repeat: true });
    expect(page.picture()).toEqual(BLANK);
  });

  test("the cursor's moves after Space's release draw nothing", () => {
    expect.assertions(1);
    using page = open();
    page.space();
    page.keyUp(" ");
    set(page.cursor, { column: 3, row: 0 });
    expect(page.picture()).toEqual(["077777", "777777", "777777", "777777"]);
  });
});

describe("a stroke under way", () => {
  test("is shown before it commits, and adds no step", () => {
    expect.assertions(2);
    using page = open();
    page.press([0, 0]);
    expect(page.picture()).toEqual(["077777", "777777", "777777", "777777"]);
    expect(get(page.editor.canUndo)).toBe(false);
  });

  test("Escape rolls it back", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.move([3, 0]);
    page.escape();
    expect(page.picture()).toEqual(BLANK);
  });

  test("a cancelled pointer rolls it back", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.move([3, 0]);
    page.cancel([3, 0]);
    expect(page.picture()).toEqual(BLANK);
  });

  test("a move with no button down rolls it back: its release went elsewhere", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.move([3, 0]);
    page.move([4, 0], { buttons: 0 });
    expect(page.picture()).toEqual(BLANK);
  });

  test("the canvas losing the focus rolls a keyboard stroke back", () => {
    expect.assertions(1);
    using page = open();
    page.space();
    set(page.cursor, { column: 1, row: 0 });
    page.blur();
    expect(page.picture()).toEqual(BLANK);
  });

  test("a new tool rolls it back", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.move([3, 0]);
    set(page.editor.tool, fill);
    expect(page.picture()).toEqual(BLANK);
  });

  test("ends with its tool: the release that follows a new tool commits nothing", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    set(page.editor.tool, line);
    page.release([0, 0]);
    expect(get(page.editor.canUndo)).toBe(false);
  });

  test("rolls back when the page that runs the tools goes", () => {
    expect.assertions(1);
    const page = open();
    page.press([0, 0]);
    page[Symbol.dispose]();
    expect(page.picture()).toEqual(BLANK);
  });

  test("Undo rolls it back and undoes the step before it", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.release([0, 0]);
    page.press([5, 3]);
    page.editor.undo();
    expect(page.picture()).toEqual(BLANK);
  });

  test("a rolled-back stroke lets the next one start", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.escape();
    page.press([5, 3]);
    expect(page.picture()).toEqual(["777777", "777777", "777777", "777770"]);
  });
});

describe("Editor's history", () => {
  test("a release adds one step: Undo puts back the image before the stroke", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.release([0, 0]);
    page.press([1, 1]);
    page.move([2, 1]);
    page.release([2, 1]);
    page.editor.undo();
    expect(page.picture()).toEqual(["077777", "777777", "777777", "777777"]);
  });

  test("Redo puts back what Undo took", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.move([2, 0]);
    page.release([2, 0]);
    page.editor.undo();
    page.editor.redo();
    expect(page.picture()).toEqual(["000777", "777777", "777777", "777777"]);
  });

  test("a stroke over its own pixels undoes to their colour before the stroke", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.colour, RED);
    page.press([0, 0]);
    page.release([0, 0]);
    set(page.editor.colour, BLUE);
    page.press([0, 0]);
    page.move([1, 0]);
    page.move([0, 0]);
    page.move([1, 0]);
    page.release([1, 0]);
    page.editor.undo();
    expect(page.picture()).toEqual(["877777", "777777", "777777", "777777"]);
  });

  test("a stroke that changes nothing adds no step", () => {
    expect.assertions(1);
    using page = open();
    set(page.editor.colour, WHITE);
    page.press([0, 0]);
    page.release([0, 0]);
    expect(get(page.editor.canUndo)).toBe(false);
  });

  test("a new step clears what Redo would put back", () => {
    expect.assertions(2);
    using page = open();
    page.press([0, 0]);
    page.release([0, 0]);
    page.editor.undo();
    page.press([1, 0]);
    page.release([1, 0]);
    expect(get(page.editor.canRedo)).toBe(false);
    page.editor.redo();
    expect(page.picture()).toEqual(["707777", "777777", "777777", "777777"]);
  });

  test("Undo with no step and Redo with none change nothing", () => {
    expect.assertions(1);
    using page = open();
    page.editor.undo();
    page.editor.redo();
    expect(page.picture()).toEqual(BLANK);
  });

  test("an undo is one delivery: what reads the image and the history sees them agree", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.release([0, 0]);
    const seen: string[] = [];
    const reader = effect(() => {
      seen.push(
        `${get(page.editor.image)[0]} ${get(page.editor.canUndo)} ${get(page.editor.canRedo)}`,
      );
    });
    page.editor.undo();
    dispose(reader);
    expect(seen).toEqual(["0 true false", "7 false true"]);
  });

  test("a commit is one delivery: what reads Undo and Redo never sees both available", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.release([0, 0]);
    page.editor.undo();
    const seen: string[] = [];
    const reader = effect(() => {
      seen.push(`${get(page.editor.canUndo)} ${get(page.editor.canRedo)}`);
    });
    page.press([1, 0]);
    page.release([1, 0]);
    dispose(reader);
    expect(seen).toEqual(["false true", "true false"]);
  });
});

describe("Editor's colours in use", () => {
  test("follow the image: a stroke adds its colour and its undo takes it away", () => {
    expect.assertions(2);
    using page = open();
    set(page.editor.colour, RED);
    page.press([0, 0]);
    page.release([0, 0]);
    expect(get(page.editor.used)).toBe(2 ** WHITE + 2 ** RED);
    page.editor.undo();
    expect(get(page.editor.used)).toBe(2 ** WHITE);
  });

  test("a stroke in a colour already used notifies nothing past them", () => {
    expect.assertions(1);
    using page = open();
    page.press([0, 0]);
    page.release([0, 0]);
    let runs = 0;
    const reader = effect(() => {
      get(page.editor.used);
      runs++;
    });
    page.press([1, 0]);
    page.move([5, 0]);
    page.release([5, 0]);
    dispose(reader);
    expect(runs).toBe(1);
  });
});
