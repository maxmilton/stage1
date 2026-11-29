import { set, signal } from "stage1";
import { Search } from "./async-search.ts";

const titles = ["Apple", "Apricot", "Banana", "Blackberry", "Blueberry", "Pear", "Peach", "Pineapple"];
const data = titles.map((title, id) => ({ id, title }));
const input = document.querySelector<HTMLInputElement>("#query")!;
const query = signal(input.value);
const search = Search(document.querySelector("#panel")!, query, (text, abort) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (text === "error") reject(new Error("Search unavailable"));
      else resolve(data.filter((item) => item.title.toLowerCase().includes(text.toLowerCase())));
    }, 500);
    abort.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(abort.reason);
    }, { once: true });
  }),
);
input.oninput = () => { set(query, input.value); };
document.querySelector<HTMLButtonElement>("#refresh")!.onclick = search.refresh;
