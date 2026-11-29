import "./disposable.ts";
import { defer, scope } from "stage1";

const log = document.querySelector<HTMLPreElement>("#log")!;
document.querySelector<HTMLButtonElement>("#run")!.onclick = () => {
  log.textContent = "";
  {
    // oxlint-disable-next-line eslint/no-underscore-dangle -- the binding exists for its disposal
    using _app = scope(() => {
      log.textContent += "Acquired resource\n";
      defer(() => {
        log.textContent += "Released resource\n";
      });
    });
    log.textContent += "Working\n";
  }
  log.textContent += "Outside scope";
};
