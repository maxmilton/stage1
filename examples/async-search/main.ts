import { set, signal } from "stage1";
import { Search } from "./async-search.ts";

const titles = [
  "Apple",
  "Apricot",
  "Banana",
  "Blackberry",
  "Blueberry",
  "Pear",
  "Peach",
  "Pineapple",
];
const data = titles.map((title, id) => ({ id, title }));
const input = document.querySelector<HTMLInputElement>("#query")!;
const query = signal(input.value);
const search = Search(
  document.querySelector("#panel")!,
  query,
  (text, abort) =>
    new Promise((resolve, reject) => {
      const cancel = () => {
        // oxlint-disable-next-line eslint/no-use-before-define -- cancellation is registered after creating the timer
        clearTimeout(timer);
        reject(new Error("Request cancelled", { cause: abort.reason }));
      };
      const timer = setTimeout(() => {
        abort.removeEventListener("abort", cancel);
        if (text === "error") reject(new Error("Search unavailable"));
        else resolve(data.filter((item) => item.title.toLowerCase().includes(text.toLowerCase())));
      }, 500);
      abort.addEventListener("abort", cancel, { once: true });
    }),
);
input.oninput = () => {
  set(query, input.value);
};
document.querySelector<HTMLButtonElement>("#refresh")!.onclick = search.refresh;
