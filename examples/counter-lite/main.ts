import { set, signal, sub } from "stage1/lite";

const count = signal(0);
const value = document.querySelector<HTMLOutputElement>("#count")!;
const doubled = document.querySelector<HTMLOutputElement>("#double")!;

sub(count, (next) => {
  value.value = String(next);
});
sub(count, (next) => {
  doubled.value = String(next * 2);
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
