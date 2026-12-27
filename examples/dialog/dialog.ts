// Ask a yes/no question in a modal dialog. `ask` resolves true for its action and false for Cancel,
// Escape or disposal. The dialog creates a scope under its caller's current owner, so disposing
// that owner removes the dialog and resolves the promise even if the user has not answered.
//
// Read next: members.ts, the page that asks.

import { clone, collect, dispose, h, scope } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };

// One dialog is open at a time, so its title id is unique. Cancel gets initial focus. It is a
// non-submit button, so Enter in a field activates the dialog's action instead.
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
