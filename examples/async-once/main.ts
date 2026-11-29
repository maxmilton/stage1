import { dispose, type Scope } from "stage1";
import { Profile } from "./async-once.ts";

const panel = document.querySelector<HTMLElement>("#panel")!;
const fail = document.querySelector<HTMLInputElement>("#fail")!;
let card: Scope | undefined;

function close(): void {
  if (card) dispose(card);
  card = undefined;
  panel.replaceChildren();
}
document.querySelector<HTMLButtonElement>("#load")!.onclick = () => {
  close();
  const reject = fail.checked;
  card = Profile(panel, async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 800);
    });
    if (reject) throw new Error("Profile unavailable");
    return { name: "Ada Lovelace" };
  });
};
document.querySelector<HTMLButtonElement>("#close")!.onclick = close;
