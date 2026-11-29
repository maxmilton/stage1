import { clone, collect, h } from "stage1/standalone";

// This module is served to the browser unchanged. Only the library is prebuilt.
const template = h('<li><span @title></span> <button type="button" @remove>Remove</button></li>');
const cards = document.querySelector("ul");
const add = document.querySelector("button");
if (!cards || !add) throw new Error("Template demo controls missing");
let sequence = 0;

/** @param {HTMLUListElement} target the card list */
function appendCard(target) {
  const row = clone(template);
  /** @type {{ title: HTMLSpanElement; remove: HTMLButtonElement }} */
  const refs = collect(row, template);
  refs.title.textContent = `Card ${++sequence}`;
  refs.remove.onclick = () => {
    row.remove();
  };
  target.append(row);
}
appendCard(cards);
add.onclick = () => {
  appendCard(cards);
};
