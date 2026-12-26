import { Editor } from "./editor.ts";
import { Pixels } from "./pixels.ts";
import { pencil } from "./tools.ts";

// 32 by 32 white pixels
Pixels(document.querySelector("main")!, new Editor(32, 32, 7, pencil), requestAnimationFrame);
