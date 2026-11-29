import { dispose, type Effect, set, signal } from "stage1/lite";
import { whenSource } from "./one-shot-condition.ts";

const status = signal("idle");
const output = document.querySelector<HTMLOutputElement>("#status")!;
let pending: Effect | undefined;
let starts = 0;
function reset(): void {
  if (pending) dispose(pending);
  set(status, "idle");
  output.value = "Waiting";
  pending = whenSource(
    status,
    (value) => value === "ready",
    () => {
      pending = undefined;
      output.value = `Started ${++starts} time(s)`;
    },
  );
}
reset();
document.querySelector<HTMLButtonElement>("#ready")!.onclick = () => {
  set(status, "ready");
};
document.querySelector<HTMLButtonElement>("#idle")!.onclick = () => {
  set(status, "idle");
};
document.querySelector<HTMLButtonElement>("#reset")!.onclick = reset;
