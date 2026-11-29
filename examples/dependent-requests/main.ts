import { set, signal } from "stage1";
import { Posts } from "./dependent-requests.ts";

const author = document.querySelector<HTMLSelectElement>("#author")!;
const name = signal(author.value);
const users = { ada: { id: 1, name: "Ada" }, grace: { id: 2, name: "Grace" } };
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

Posts(
  document.querySelector("#panel")!,
  name,
  async (key) => {
    await wait(350);
    if (key !== "ada" && key !== "grace") throw new Error("Author not found");
    return users[key];
  },
  async (id) => {
    await wait(650);
    return (
      id === 1 ? ["Analytical engines", "Notes on computation"] : ["Compilers", "Debugging"]
    ).map((title, index) => ({ id: index + 1, title }));
  },
);
author.onchange = () => {
  set(name, author.value);
};
