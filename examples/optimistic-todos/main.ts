import { type Todo, Todos } from "./optimistic-todos.ts";

let saved: readonly Todo[] = [{ id: "initial", title: "Read the example" }];
const fail = document.querySelector<HTMLInputElement>("#fail")!;
const status = document.querySelector<HTMLOutputElement>("#status")!;
const input = document.querySelector<HTMLInputElement>("#title")!;
const wait = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 600);
  });
const app = Todos(
  document.querySelector("#panel")!,
  async () => {
    await wait();
    return saved;
  },
  async (todo) => {
    const reject = fail.checked;
    fail.checked = false;
    status.value = "Saving…";
    await wait();
    if (reject) {
      status.value = "Save failed";
      throw new Error("Save failed");
    }
    saved = [...saved, todo];
    status.value = "Saved";
  },
);
document.querySelector<HTMLFormElement>("#form")!.onsubmit = (event) => {
  event.preventDefault();
  const title = input.value.trim();
  if (!title) return;
  app.add(title);
  input.value = "";
};
document.querySelector<HTMLButtonElement>("#reload")!.onclick = app.reload;
