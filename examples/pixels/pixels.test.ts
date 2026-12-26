// What a user of the page sees, driven through its DOM. happy-dom has neither a canvas context nor
// layout: the canvas gets a fake context that keeps what was painted where, and a box of 10 CSS
// pixels per image pixel. Frames run by hand (Bun's fake timers do not run happy-dom's).

import { describe, expect, spyOn, test } from "bun:test";
import { dispose } from "stage1";
import { Editor, type Tool } from "./editor.ts";
import { PALETTE, Pixels } from "./pixels.ts";
import { fill, line, pencil } from "./tools.ts";

const WHITE = PALETTE[7].colour;
const BLACK = PALETTE[0].colour;
const RED = PALETTE[8].colour;

/**
 * The page in the document over a 6 by 4 white editor on `tool`, drawing in black, with its canvas
 * 60 by 40 CSS pixels at (100, 50). Disposed at the end of the block (`using`).
 */
const mount = (tool: Tool = pencil) => {
  // What fillRect painted, by "column,row", and how many pixels it painted
  const painted = new Map<string, string>();
  let fills = 0;
  const context: Partial<CanvasRenderingContext2D> & { fillStyle: string } = {
    fillStyle: "",
    fillRect(column: number, row: number) {
      painted.set(`${column},${row}`, this.fillStyle);
      fills++;
    },
  };
  const frames: (() => void)[] = [];
  const parent = document.body.appendChild(document.createElement("main"));
  const editor = new Editor(6, 4, 7, tool);
  const page = (() => {
    using _ = spyOn(window.HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as CanvasRenderingContext2D,
    );
    return Pixels(parent, editor, (run) => {
      frames.push(run);
    });
  })();
  const [canvas] = parent.getElementsByTagName("canvas");
  canvas.getBoundingClientRect = () => new window.DOMRect(100, 50, 60, 40);
  const button = (name: string): HTMLButtonElement => {
    const found = [...parent.querySelectorAll("button")].find((it) => it.textContent === name);
    if (!found) throw new Error(`no button ${name}`);
    return found;
  };
  const pointer = (target: EventTarget, type: string, [column, row]: number[]) => {
    // The middle of the pixel
    target.dispatchEvent(
      new window.PointerEvent(type, {
        pointerId: 1,
        // The main button held until the release, as in a drag
        buttons: type === "pointerup" ? 0 : 1,
        clientX: 105 + column * 10,
        clientY: 55 + row * 10,
        bubbles: true,
      }),
    );
  };
  return {
    page,
    editor,
    parent,
    canvas,
    frames,
    button,
    /** Runs the frames asked for. */
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    /** The colour painted at `column`, `row`. */
    colourAt: (column: number, row: number) => painted.get(`${column},${row}`),
    /** Pixels painted since the last call. */
    fills: () => {
      const count = fills;
      fills = 0;
      return count;
    },
    /** A stroke from the first pixel through the others, released on the last. */
    drag: (...at: number[][]) => {
      pointer(canvas, "pointerdown", at[0]);
      for (const to of at.slice(1)) pointer(document, "pointermove", to);
      pointer(document, "pointerup", at.at(-1)!);
    },
    press: (at: number[]) => {
      pointer(canvas, "pointerdown", at);
    },
    move: (at: number[]) => {
      pointer(document, "pointermove", at);
    },
    key: (target: EventTarget, type: string, key: string, init = {}) => {
      target.dispatchEvent(new window.KeyboardEvent(type, { key, bubbles: true, ...init }));
    },
    status: () => parent.querySelector("[role=status]")?.textContent,
    [Symbol.dispose]: () => {
      dispose(page);
      document.body.textContent = "";
    },
  };
};

describe("Pixels' canvas", () => {
  test("is painted all over as it mounts", () => {
    expect.assertions(1);
    using page = mount();
    expect(page.fills()).toBe(24);
  });

  test("shows a stroke at the next frame", () => {
    expect.assertions(2);
    using page = mount();
    page.press([2, 1]);
    expect(page.colourAt(2, 1)).toBe(WHITE);
    page.frame();
    expect(page.colourAt(2, 1)).toBe(BLACK);
  });

  test("shows a stroke's later moves at the next frame", () => {
    expect.assertions(1);
    using page = mount();
    page.press([0, 0]);
    page.frame();
    page.move([2, 0]);
    page.frame();
    expect(page.colourAt(2, 0)).toBe(BLACK);
  });

  test("moves between two frames ask for one frame", () => {
    expect.assertions(1);
    using page = mount();
    page.press([0, 0]);
    page.move([1, 0]);
    page.move([2, 0]);
    expect(page.frames).toHaveLength(1);
  });

  test("moves within the pixel a stroke is on ask for no frame", () => {
    expect.assertions(1);
    using page = mount();
    page.press([0, 0]);
    page.frame();
    page.move([0, 0]);
    page.move([0, 0]);
    expect(page.frames).toHaveLength(0);
  });

  test("a frame repaints only the pixels changed since the last one", () => {
    expect.assertions(1);
    using page = mount();
    page.fills();
    page.drag([0, 0], [1, 0]);
    page.frame();
    expect(page.fills()).toBe(2);
  });

  test("a fill dragged within the area it filled repaints nothing", () => {
    expect.assertions(1);
    using page = mount(fill);
    page.press([0, 0]);
    page.frame();
    page.fills();
    page.move([5, 3]);
    page.frame();
    expect(page.fills()).toBe(0);
  });

  test("maps a pointer to the pixel under it by the canvas's box", () => {
    expect.assertions(1);
    using page = mount();
    page.press([5, 3]);
    page.frame();
    expect(page.colourAt(5, 3)).toBe(BLACK);
  });
});

describe("Pixels' tools", () => {
  test("choosing one presses its button and no other", () => {
    expect.assertions(1);
    using page = mount();
    page.button("Line").click();
    expect(
      ["Pencil", "Line", "Fill"].map((name) => page.button(name).getAttribute("aria-pressed")),
    ).toEqual(["false", "true", "false"]);
  });

  test("Left from the first focuses the last, which becomes the toolbar's tab stop", () => {
    expect.assertions(2);
    using page = mount();
    page.button("Pencil").focus();
    page.key(page.button("Pencil"), "keydown", "ArrowLeft");
    expect(document.activeElement?.textContent).toBe("Fill");
    expect(["Pencil", "Line", "Fill"].map((name) => page.button(name).tabIndex)).toEqual([
      -1, -1, 0,
    ]);
  });

  test("the toolbar's tab stop starts on the current tool", () => {
    expect.assertions(1);
    using page = mount(line);
    expect(["Pencil", "Line", "Fill"].map((name) => page.button(name).tabIndex)).toEqual([
      -1, 0, -1,
    ]);
  });

  test("one focused other than by the arrows, as by a click, becomes the toolbar's tab stop", () => {
    expect.assertions(1);
    using page = mount();
    page.button("Fill").focus();
    expect(["Pencil", "Line", "Fill"].map((name) => page.button(name).tabIndex)).toEqual([
      -1, -1, 0,
    ]);
  });

  test("Right focuses the next one", () => {
    expect.assertions(1);
    using page = mount();
    page.button("Pencil").focus();
    page.key(page.button("Pencil"), "keydown", "ArrowRight");
    expect(document.activeElement?.textContent).toBe("Line");
  });
});

describe("Pixels' palette", () => {
  test("starts on the editor's colour", () => {
    expect.assertions(1);
    using page = mount();
    expect(page.parent.querySelector("input:checked")?.getAttribute("aria-label")).toBe("Black");
  });

  test("a colour chosen is the next stroke's", () => {
    expect.assertions(1);
    using page = mount();
    page.parent.querySelector<HTMLInputElement>('[aria-label="Red"]')?.click();
    page.drag([0, 0]);
    page.frame();
    expect(page.colourAt(0, 0)).toBe(RED);
  });

  test("says which colours the image uses", () => {
    expect.assertions(2);
    using page = mount();
    const used = page.parent.querySelector("[role=status] + p");
    expect(used?.textContent).toBe("Colours in use: White");
    page.drag([0, 0]);
    expect(used?.textContent).toBe("Colours in use: Black, White");
  });
});

describe("Pixels' Undo and Redo", () => {
  test("start unavailable", () => {
    expect.assertions(1);
    using page = mount();
    expect(
      [page.button("Undo"), page.button("Redo")].map((it) => it.getAttribute("aria-disabled")),
    ).toEqual(["true", "true"]);
  });

  test("a stroke makes Undo available", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    expect(page.button("Undo").getAttribute("aria-disabled")).toBe("false");
  });

  test("Undo puts back the image before the last stroke", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.frame();
    page.button("Undo").click();
    page.frame();
    expect(page.colourAt(0, 0)).toBe(WHITE);
  });

  test("Undo of the only step makes Undo unavailable and Redo available", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.button("Undo").click();
    expect(
      [page.button("Undo"), page.button("Redo")].map((it) => it.getAttribute("aria-disabled")),
    ).toEqual(["true", "false"]);
  });

  test("Redo puts back what Undo took", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.button("Undo").click();
    page.frame();
    page.button("Redo").click();
    page.frame();
    expect(page.colourAt(0, 0)).toBe(BLACK);
  });

  test("Ctrl+Z undoes", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.key(document.body, "keydown", "z", { ctrlKey: true });
    expect(page.button("Undo").getAttribute("aria-disabled")).toBe("true");
  });

  test("Z alone undoes nothing", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.key(document.body, "keydown", "z");
    expect(page.button("Undo").getAttribute("aria-disabled")).toBe("false");
  });

  test("Ctrl+Shift+Z redoes", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.button("Undo").click();
    page.key(document.body, "keydown", "Z", { ctrlKey: true, shiftKey: true });
    expect(page.button("Redo").getAttribute("aria-disabled")).toBe("true");
  });

  test("Ctrl+Y redoes", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    page.button("Undo").click();
    page.key(document.body, "keydown", "y", { ctrlKey: true });
    expect(page.button("Redo").getAttribute("aria-disabled")).toBe("true");
  });
});

describe("Pixels' keyboard cursor", () => {
  test("arrow keys move it, read out with the colour under it", () => {
    expect.assertions(1);
    using page = mount();
    page.key(page.canvas, "keydown", "ArrowRight");
    page.key(page.canvas, "keydown", "ArrowDown");
    expect(page.status()).toBe("Column 2, row 2: White");
  });

  test("its box sits over the pixel it is on", () => {
    expect.assertions(1);
    using page = mount();
    page.key(page.canvas, "keydown", "ArrowRight");
    page.key(page.canvas, "keydown", "ArrowRight");
    page.key(page.canvas, "keydown", "ArrowDown");
    const box = page.canvas.nextElementSibling as HTMLElement;
    expect([box.style.left, box.style.top]).toEqual([`${200 / 6}%`, "25%"]);
  });

  test("the read-out is not written again while what it says stays the same", () => {
    expect.assertions(1);
    using page = mount();
    const observer = new window.MutationObserver(() => undefined);
    observer.observe(page.parent.querySelector("[role=status]")!, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    page.drag([3, 2], [4, 2]);
    expect(observer.takeRecords().length).toBe(0);
  });

  test("Alt and an arrow key are the browser's: the cursor stays", () => {
    expect.assertions(1);
    using page = mount();
    page.key(page.canvas, "keydown", "ArrowRight", { altKey: true });
    expect(page.status()).toBe("Column 1, row 1: White");
  });

  test("stops at the image's edge", () => {
    expect.assertions(1);
    using page = mount();
    for (const key of ["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"]) {
      page.key(page.canvas, "keydown", key);
    }
    expect(page.status()).toBe("Column 2, row 2: White");
  });

  test("Space paints under it, and the read-out says so", () => {
    expect.assertions(1);
    using page = mount();
    page.key(page.canvas, "keydown", "ArrowRight");
    page.key(page.canvas, "keydown", " ");
    page.key(page.canvas, "keyup", " ");
    expect(page.status()).toBe("Column 2, row 1: Black");
  });
});

describe("Pixels' disposal", () => {
  test("removes the page", () => {
    expect.assertions(1);
    using page = mount();
    dispose(page.page);
    expect(page.parent.childElementCount).toBe(0);
  });

  test("stops the shortcuts", () => {
    expect.assertions(1);
    using page = mount();
    page.drag([0, 0]);
    dispose(page.page);
    page.key(document.body, "keydown", "z", { ctrlKey: true });
    expect(page.editor.canUndo.v).toBe(true);
  });
});
