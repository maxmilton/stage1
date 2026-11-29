import { clone, collect as collectCompiled, h as compiledHtml } from "stage1";
import { collect, html } from "stage1/standalone";
import { compile } from "../../src/macro.ts" with { type: "macro" };

const template = html<HTMLLIElement>`<li>
  <span @name></span> <button type="button" @remove>Remove</button>
</li>`;
const cards = document.querySelector<HTMLUListElement>("#cards")!;
const add = document.querySelector<HTMLButtonElement>("#add")!;
let sequence = 0;

add.onclick = () => {
  const row = clone(template);
  const { name, remove } = collect<{ name: HTMLSpanElement; remove: HTMLButtonElement }>(
    row,
    template,
  );
  name.textContent = `Runtime card ${++sequence}`;
  remove.onclick = () => {
    row.remove();
  };
  cards.append(row);
};

const button = compile<{ toggle: HTMLButtonElement }>(
  `<button type="button" @toggle>Reveal message</button>`,
);
const buttonNode = compiledHtml<HTMLButtonElement>(button.html);
const toggle = collectCompiled(buttonNode, button.p)[button.ref.toggle];
const message = document.createElement("p");
message.textContent = "The macro compiled ref paths before the browser loaded.";
message.hidden = true;
toggle.onclick = () => {
  message.hidden = !message.hidden;
  toggle.textContent = message.hidden ? "Reveal message" : "Hide message";
};
document.querySelector("#macro")!.append(buttonNode, message);
