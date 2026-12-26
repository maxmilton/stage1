import { set, signal } from "stage1/lite";
import { TodoMVC } from "./todomvc.ts";

// The route is the page's: its hash, followed as a signal
const hash = signal(window.location.hash);
window.onhashchange = () => {
  set(hash, window.location.hash);
};
// crypto.randomUUID needs a secure context: https, or localhost
TodoMVC(
  document.querySelector("main")!,
  hash,
  () => crypto.randomUUID(),
  () => localStorage,
);
