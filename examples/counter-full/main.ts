import { computed, get, set, signal, sub } from "stage1";

const count = signal(0);
const value = document.querySelector<HTMLOutputElement>("#count")!;
const doubled = document.querySelector<HTMLOutputElement>("#double")!;

const double = computed(() => get(count) * 2);
sub(count, (next) => {
  value.value = String(next);
});
sub(double, (next) => {
  doubled.value = String(next);
});

document.querySelector<HTMLButtonElement>("#decrement")!.onclick = () => {
  set(count, count.v - 1);
};
document.querySelector<HTMLButtonElement>("#increment")!.onclick = () => {
  set(count, count.v + 1);
};
document.querySelector<HTMLButtonElement>("#reset")!.onclick = () => {
  set(count, 0);
};
