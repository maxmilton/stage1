// This script enhances the schedule already in index.html, which remains useful if it fails to load.
import { enhance } from "./schedule.js";

enhance(/** @type {HTMLElement} */ (document.querySelector("main")));
