// The composer: a form in a scope of its own, which closes as it sends. The send is the mail's.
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
