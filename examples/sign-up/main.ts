// Mount the form once for this page. Its semilite effects follow only signals created by the form.

import { createFake } from "./fake.ts";
import { SignUp } from "./sign-up.ts";

const requests = document.querySelector("#requests")!;
const failNext = document.querySelector<HTMLInputElement>("#fail-next")!;

// The box fails the next request, a check or a sign-up, and clears as that request arrives. The log
// is newest first: each line is a request, then how it ended
SignUp(
  document.querySelector("main")!,
  createFake(
    600,
    () => {
      const failing = failNext.checked;
      if (failing) failNext.checked = false;
      return failing;
    },
    (request) => {
      const line = requests.insertBefore(document.createElement("li"), requests.firstChild);
      line.textContent = `${request} …`;
      if (requests.childElementCount > 12) requests.lastElementChild!.remove();
      return (outcome) => {
        line.textContent = `${request} ${outcome}`;
        line.className = outcome;
      };
    },
  ),
);
