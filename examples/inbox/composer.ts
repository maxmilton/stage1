// Composer owns the new-message form in its own scope. Submitting gives the draft to Mail, then
// closes the form. Mail owns the send separately, so closing the form does not end it.
//
//   const composer = Composer(side, mail, () => dispose(composer));

import { clone, collect, h, type Scope, scope } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Mail } from "./mail.ts";

const meta = compile(`
  <form class=composer aria-label="New message">
    <label>To <input @to type=email required></label>
    <label>Subject <input @subject required></label>
    <label>Message <textarea @body rows=6></textarea></label>
    <p><button>Send</button><button @close type=button>Close</button></p>
  </form>
`);

const view = h(meta.html);

/** A new message's form in `parent`, its To focused: Send gives it to `mail`, then calls `close`. */
export const Composer = (parent: Element, mail: Mail, close: () => void): Scope =>
  scope(() => {
    const form = parent.appendChild(clone(view));
    const refs = collect(form, meta.p);
    const to = refs[meta.ref.to];
    form.onsubmit = (event) => {
      event.preventDefault();
      mail.send({
        to: to.value.trim(),
        subject: refs[meta.ref.subject].value.trim(),
        body: refs[meta.ref.body].value,
      });
      close();
    };
    refs[meta.ref.close].onclick = close;
    to.focus();

    return () => {
      form.remove();
    };
  });
