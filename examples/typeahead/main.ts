// Connect the search box to a deterministic fake catalogue and log when each request settles.
import { fakeCatalogue, PRODUCTS } from "./catalogue.ts";
import { Typeahead } from "./typeahead.ts";

const main = document.querySelector("main")!;
const requests = document.querySelector("#requests")!;
const picked = document.createElement("ol");

// "co" fails its first search, to show the error and the retry. The log is newest first: each line
// is a request, then how it ended
const search = fakeCatalogue(PRODUCTS, new Set(["co"]), (query) => {
  const line = requests.insertBefore(document.createElement("li"), requests.firstChild);
  line.textContent = `${query} …`;
  if (requests.childElementCount > 12) requests.lastElementChild!.remove();
  return (outcome) => {
    line.textContent = `${query} ${outcome}`;
    line.className = outcome;
  };
});

// A choice is an event, not state: the list only grows, so plain DOM is enough
Typeahead(main, search, (product) => {
  const li = document.createElement("li");
  li.textContent = product.name;
  picked.append(li);
});
main.append(picked);
