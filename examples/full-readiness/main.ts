import { dispose, get, type Scope, scope, set, signal, when } from "stage1";

const accountInput = document.querySelector<HTMLInputElement>("#account")!;
const settingsInput = document.querySelector<HTMLInputElement>("#settings")!;
const output = document.querySelector<HTMLOutputElement>("#status")!;
const account = signal(accountInput.checked);
const settings = signal(settingsInput.checked);
let pending: Scope | undefined;
let starts = 0;

function arm(): void {
  if (pending) dispose(pending);
  output.value = "Waiting for dependencies";
  pending = scope(() => {
    when(
      () => get(account) && get(settings),
      () => {
        output.value = `Started ${++starts} time(s)`;
      },
    );
  });
}

accountInput.onchange = () => {
  set(account, accountInput.checked);
};
settingsInput.onchange = () => {
  set(settings, settingsInput.checked);
};
document.querySelector<HTMLButtonElement>("#arm")!.onclick = arm;
document.querySelector<HTMLButtonElement>("#cancel")!.onclick = () => {
  if (pending) dispose(pending);
  pending = undefined;
  output.value = "Gate cancelled";
};
arm();
