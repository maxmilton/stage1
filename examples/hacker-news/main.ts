// The shell's elements are in index.html, so the queries below always find them

import { set, signal } from "stage1";
import { createFake } from "./fake.ts";
import { App } from "./hacker-news.ts";

const latency = document.querySelector<HTMLSelectElement>("#latency")!;
const failing = document.querySelector<HTMLInputElement>("#failing")!;
const requests = document.querySelector("#requests")!;

// The fake's request log, newest first: each line is a request, then how it ended
const fake = createFake((path) => {
  const line = requests.insertBefore(document.createElement("li"), requests.firstChild);
  line.textContent = `${path} …`;
  if (requests.childElementCount > 12) requests.lastElementChild!.remove();
  return (outcome) => {
    line.textContent = `${path} ${outcome}`;
    line.className = outcome;
  };
});
fake.latency = Number(latency.value);
fake.failing = failing.checked;
latency.onchange = () => {
  fake.latency = Number(latency.value);
};
failing.onchange = () => {
  fake.failing = failing.checked;
};

const hash = signal(window.location.hash);
window.onhashchange = () => {
  set(hash, window.location.hash);
};
App(document.querySelector("main")!, fake, hash);
