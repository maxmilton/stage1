import { effect } from "stage1";
import { Pager } from "./pagination.ts";

const items = Array.from({ length: 47 }, (_, index) => `Product ${index + 1}`);
const pager = new Pager(5);
pager.total = items.length;
const list = document.querySelector<HTMLUListElement>("#items")!;
const page = document.querySelector<HTMLOutputElement>("#page")!;
const prev = document.querySelector<HTMLButtonElement>("#prev")!;
const next = document.querySelector<HTMLButtonElement>("#next")!;
const limit = document.querySelector<HTMLSelectElement>("#limit")!;

effect(() => {
  page.value = `Page ${pager.page + 1} of ${pager.pages}`;
  prev.disabled = pager.page === 0;
  next.disabled = pager.page === pager.pages - 1;
  list.replaceChildren(
    ...items.slice(pager.offset, pager.offset + pager.limit).map((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      return li;
    }),
  );
});
prev.onclick = () => {
  pager.prev();
};
next.onclick = () => {
  pager.next();
};
limit.onchange = () => {
  pager.resize(Number(limit.value));
};
