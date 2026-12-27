import { Editor } from "./editor.ts";
import { Pixels } from "./pixels.ts";
import { pencil } from "./tools.ts";

// Start with a 32-by-32 white image, the pencil tool, and the browser's frame scheduler
Pixels(document.querySelector("main")!, new Editor(32, 32, 7, pencil), requestAnimationFrame);
