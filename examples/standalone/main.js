// The page's one script: enhances the schedule the server sent.
import { enhance } from "./schedule.js";

enhance(/** @type {HTMLElement} */ (document.querySelector("main")));
