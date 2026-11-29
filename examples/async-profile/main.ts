import { set, signal } from "stage1";
import { Profile } from "./async-profile.ts";

const select = document.querySelector<HTMLSelectElement>("#user")!;
const id = signal(Number(select.value));
const card = Profile(document.querySelector("#panel")!, id, (key, abort) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (key === 3) reject(new Error("User not found"));
      else resolve({ name: key === 1 ? "Ada Lovelace" : "Grace Hopper" });
    }, key === 1 ? 800 : 350);
    abort.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(abort.reason);
    }, { once: true });
  }),
);
select.onchange = () => { set(id, Number(select.value)); };
document.querySelector<HTMLButtonElement>("#refresh")!.onclick = card.refresh;
