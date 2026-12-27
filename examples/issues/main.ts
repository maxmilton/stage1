// Define the custom picker after the HTML is parsed, then let the native form submit its values.
import { createFake } from "./fake.ts";
import { NewIssue } from "./new-issue.ts";
import { pickerFor } from "./picker.ts";
import { createRepository } from "./repository.ts";

const requests = document.querySelector("#requests")!;
const failNext = document.querySelector<HTMLInputElement>("#fail-next")!;
const triage = document.querySelector<HTMLInputElement>("#triage")!;

// The box fails the next request, a load or an issue, and clears as that request arrives. The log
// is newest first: each line is a request, then how it ended
const server = createFake(
  500,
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
);

// Defined once the page is parsed (a module script runs then): the pickers in it upgrade here
customElements.define("repo-picker", pickerFor(createRepository(server.load)));
// The page lives as long as the form: nothing calls the unmount NewIssue returns
NewIssue(document.querySelector("form")!, server.create);

// Without triage rights the pickers are disabled, and the form sends neither
triage.onchange = () => {
  document.querySelector<HTMLFieldSetElement>("#triage-fields")!.disabled = !triage.checked;
};
