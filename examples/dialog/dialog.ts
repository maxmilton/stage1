// A question in a modal dialog, answered by a promise: `if (await ask(…))`. The dialog belongs to
// the owner that calls `ask`, wherever its nodes go, and closes when that owner is disposed. It
// then answers false, as Cancel does: a rejection would be reported as unhandled.
//
// Read next: members.ts, the page that asks.

import { clone, collect, dispose, h, scope } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };

// One dialog is open at a time, so one id names its title. Cancel comes first (initial focus on
// the least destructive choice) and is no submit button: Enter in a field submits the action
const meta = compile(`
  <dialog aria-labelledby=dialog-title>
    <form method=dialog>
      <h2 @title id=dialog-title></h2>
      <div @content></div>
      <p class=actions>
        <button @cancel type=button>Cancel</button>
        <button @action value=yes></button>
      </p>
    </form>
  </dialog>
`);
const view = h(meta.html);

/**
 * Asks `title` in a modal dialog that shows `content` above Cancel and `action`, and answers
 * whether `action` was chosen: false for Cancel, Escape, or the caller's owner disposed first.
 */
export const ask = (title: string, content: Node, action: string): Promise<boolean> =>
  new Promise((resolve) => {
    const dialog = clone(view);
    const refs = collect(dialog, meta.p);
    refs[meta.ref.title].textContent = title;
    refs[meta.ref.content].append(content);
    refs[meta.ref.action].textContent = action;
    refs[meta.ref.cancel].onclick = () => {
      dialog.close();
    };
    const self = scope(() => {
      document.body.append(dialog);
      dialog.showModal();
      return () => {
        dialog.remove();
        resolve(dialog.returnValue === "yes");
      };
    });
    dialog.onclose = () => {
      dispose(self);
    };
    // Chromium fires close a frame after the dialog hides, with the focus already back on the
    // opener: the action answers at once, or a second Enter could ask again about the same thing
    dialog.onsubmit = (event) => {
      event.preventDefault();
      dialog.close("yes");
      dispose(self);
    };
  });
