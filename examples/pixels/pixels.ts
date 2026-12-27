// This module builds the toolbar, palette, undo controls, and canvas. The canvas has one bitmap
// pixel for each image pixel; CSS scales it for display. A scheduled effect follows the image and
// paints the dirty pixel indexes at the next frame.
//
//   const pixels = Pixels(main, new Editor(32, 32, 7, pencil), requestAnimationFrame);
//   dispose(pixels); // removes its listeners and nodes; a stroke under way rolls back

import {
  clone,
  collect,
  defer,
  effect,
  get,
  h,
  listen,
  scheduledEffect,
  type Scheduler,
  type Scope,
  scope,
  set,
  signal,
  sub,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Editor, Point, Tool } from "./editor.ts";
import { fill, line, pencil } from "./tools.ts";

/** The palette (PICO-8's): an image pixel is an index into it. */
export const PALETTE: readonly { readonly name: string; readonly colour: string }[] = [
  { name: "Black", colour: "#000000" },
  { name: "Dark blue", colour: "#1d2b53" },
  { name: "Dark purple", colour: "#7e2553" },
  { name: "Dark green", colour: "#008751" },
  { name: "Brown", colour: "#ab5236" },
  { name: "Dark grey", colour: "#5f574f" },
  { name: "Light grey", colour: "#c2c3c7" },
  { name: "White", colour: "#fff1e8" },
  { name: "Red", colour: "#ff004d" },
  { name: "Orange", colour: "#ffa300" },
  { name: "Yellow", colour: "#ffec27" },
  { name: "Green", colour: "#00e436" },
  { name: "Blue", colour: "#29adff" },
  { name: "Lavender", colour: "#83769c" },
  { name: "Pink", colour: "#ff77a8" },
  { name: "Peach", colour: "#ffccaa" },
];

const TOOLS: readonly (readonly [string, Tool])[] = [
  ["Pencil", pencil],
  ["Line", line],
  ["Fill", fill],
];

/** The cursor's move for each arrow key. */
const ARROWS: Readonly<Partial<Record<string, Point>>> = {
  ArrowLeft: { column: -1, row: 0 },
  ArrowRight: { column: 1, row: 0 },
  ArrowUp: { column: 0, row: -1 },
  ArrowDown: { column: 0, row: 1 },
};

/** The focus's move along the toolbar for each arrow key. */
const ALONG: Readonly<Partial<Record<string, number>>> = { ArrowLeft: -1, ArrowRight: 1 };

// aria-disabled, not disabled: a browser moves the focus off a button that becomes disabled
const meta = compile(`
  <div class=pixels>
    <div class=controls>
      <div @tools role=toolbar aria-label=Tools></div>
      <button @undo type=button aria-disabled=true aria-keyshortcuts=Control+Z>Undo</button>
      <button @redo type=button aria-disabled=true aria-keyshortcuts="Control+Shift+Z Control+Y">Redo</button>
    </div>
    <fieldset @palette><legend>Colour</legend></fieldset>
    <div class=frame>
      <canvas @canvas tabindex=0 role=application aria-label=Image aria-describedby=pixels-help></canvas>
      <div @cursor class=cursor></div>
    </div>
    <p id=pixels-help>Arrow keys move the cursor. Hold Space to draw with the tool, moving the cursor; Escape cancels a stroke.</p>
    <p role=status>@status</p>
    <p>@used</p>
  </div>
`);
const toolView = h<HTMLButtonElement>(
  "<button type=button tabindex=-1 aria-pressed=false></button>",
);
const swatchView = h<HTMLInputElement>("<input type=radio name=colour autocomplete=off>");

/** Mounts the editor's page in `parent`, painting at the frames `frame` gives. */
export const Pixels = (parent: Element, editor: Editor, frame: Scheduler): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const { width, height, image } = editor;
    const tools = refs[meta.ref.tools];
    const undo = refs[meta.ref.undo];
    const redo = refs[meta.ref.redo];
    const canvas = refs[meta.ref.canvas];
    const status = refs[meta.ref.status];
    const doc = parent.ownerDocument;

    // A toolbar is one stop in the tab order, first the current tool, then the one last focused, by
    // a click too: arrows move the focus along it
    const buttons = TOOLS.map(([name, tool], index) => {
      const button = tools.appendChild(clone(toolView));
      button.value = String(index);
      button.textContent = name;
      if (tool === editor.tool.v) button.tabIndex = 0;
      return button;
    });
    sub(editor.tool, (current) => {
      for (const [index, button] of buttons.entries()) {
        button.setAttribute("aria-pressed", String(TOOLS[index][1] === current));
      }
    });
    tools.onclick = (event) => {
      const button = (event.target as Element).closest("button");
      if (button) set(editor.tool, TOOLS[Number(button.value)][1]);
    };
    // No onfocusin property in every browser
    tools.addEventListener("focusin", (event) => {
      for (const button of buttons) button.tabIndex = button === event.target ? 0 : -1;
    });
    tools.onkeydown = (event) => {
      const step = ALONG[event.key];
      if (step === undefined) return;
      const from = buttons.indexOf(event.target as HTMLButtonElement);
      buttons[(from + step + buttons.length) % buttons.length].focus();
    };

    const palette = refs[meta.ref.palette];
    for (const [index, { name, colour }] of PALETTE.entries()) {
      const swatch = palette.appendChild(clone(swatchView));
      swatch.value = String(index);
      swatch.checked = index === editor.colour.v;
      swatch.setAttribute("aria-label", name);
      swatch.style.background = colour;
    }
    palette.onchange = (event) => {
      set(editor.colour, Number((event.target as HTMLInputElement).value));
    };

    sub(editor.canUndo, (can) => {
      undo.setAttribute("aria-disabled", String(!can));
    });
    sub(editor.canRedo, (can) => {
      redo.setAttribute("aria-disabled", String(!can));
    });
    undo.onclick = () => {
      editor.undo();
    };
    redo.onclick = () => {
      editor.redo();
    };
    defer(
      listen(doc, "keydown", (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        const key = event.key.toLowerCase();
        if (key === "z" && !event.shiftKey) editor.undo();
        else if (key === "y" || (key === "z" && event.shiftKey)) editor.redo();
        else return;
        event.preventDefault();
      }),
    );

    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    // The Set starts with every pixel for the initial paint and contains only edits after that
    for (let index = 0; index < width * height; index++) editor.dirty.add(index);
    scheduledEffect(() => {
      const pixels = get(image);
      // Read the array once, then visit only the positions the editor changed
      for (const index of editor.dirty) {
        context.fillStyle = PALETTE[pixels[index]].colour;
        context.fillRect(index % width, Math.floor(index / width), 1, 1);
      }
      editor.dirty.clear();
    }, frame);

    const cursor = signal<Point>({ column: 0, row: 0 });
    canvas.onkeydown = (event) => {
      const arrow = ARROWS[event.key];
      // With a modifier it is the browser's (Alt and Left: Back)
      if (!arrow || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault(); // no scrolling
      const column = cursor.v.column + arrow.column;
      const row = cursor.v.row + arrow.row;
      if (column >= 0 && row >= 0 && column < width && row < height) set(cursor, { column, row });
    };
    const box = refs[meta.ref.cursor];
    box.style.width = `${100 / width}%`;
    box.style.height = `${100 / height}%`;
    sub(cursor, ({ column, row }) => {
      box.style.left = `${(100 * column) / width}%`;
      box.style.top = `${(100 * row) / height}%`;
    });
    // Read out as the cursor moves, and as the pixel under it changes
    effect(() => {
      const { column, row } = get(cursor);
      const { name } = PALETTE[get(image)[row * width + column]];
      const text = `Column ${column + 1}, row ${row + 1}: ${name}`;
      if (status.nodeValue !== text) status.nodeValue = text;
    });

    const used = refs[meta.ref.used];
    effect(() => {
      const mask = get(editor.used);
      // oxlint-disable-next-line no-bitwise -- a bit per palette index
      const names = PALETTE.filter((_, index) => mask & (1 << index)).map(({ name }) => name);
      used.nodeValue = `Colours in use: ${names.join(", ")}`;
    });

    editor.use({
      canvas,
      document: doc,
      cursor,
      at: (event) => {
        const rect = canvas.getBoundingClientRect();
        return {
          column: Math.floor(((event.clientX - rect.left) * width) / rect.width),
          row: Math.floor(((event.clientY - rect.top) * height) / rect.height),
        };
      },
    });

    return () => {
      root.remove();
    };
  });
