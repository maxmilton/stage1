// The inbox's page: the mail's list, and beside it the open message (pane.ts) or a new one
// (composer.ts). mail.ts, to read first, holds the messages and owns each send, so the composer can
// close as it sends. The selection is an id, not a row, so it outlives the rows a reload replaces
// (README "Selecting a row").
//
//   const app = scope(() => {
//     Inbox(main, new Mail(server, hold, newId), () => {
//       dispose(app); // signed out: every send has settled
//     });
//   });

import {
  clone,
  collect,
  dispose,
  get,
  h,
  list,
  owner,
  type RefsOf,
  type Scope,
  scope,
  set,
  signal,
  sub,
  when,
  within,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { Composer } from "./composer.ts";
import type { Item, Mail, Outgoing, SendState } from "./mail.ts";
import { Pane, says, write } from "./pane.ts";

const meta = compile(`
  <div class=inbox>
    <header>
      <button @compose type=button>Compose</button>
      <button @refresh type=button>Refresh</button>
      <button @signout type=button>Sign out</button>
    </header>
    <p @note role=status></p>
    <h2 @heading tabindex=-1>Messages</h2>
    <p role=status>@status</p>
    <ul @list aria-label=Messages></ul>
    <div class=side>
      <div @writing></div>
      <div @reading></div>
      <p class=blank>Choose a message to read it.</p>
    </div>
  </div>
`);

// A send's state is announced where it shows: each row's own status
const rowMeta = compile(`
  <li>
    <button @open name=open type=button><b @from></b><span @subject></span></button>
    <span class=state role=status>@state</span>
    <button @undo name=undo type=button hidden>Undo</button>
    <button @retry name=retry type=button hidden>Retry</button>
    <button @discard name=discard type=button hidden>Discard</button>
  </li>
`);

const rowView = h(rowMeta.html);

type Row = HTMLLIElement & { item: Item; refs: RefsOf<typeof rowMeta> };

const STATES: Readonly<Record<SendState, string>> = {
  held: "Sending…",
  sending: "Sending…",
  failed: "Not sent",
  sent: "Sent",
};

/** Shows or hides a row's button: one that hides under the focus hands it to the row's message. */
const toggle = ({ refs }: Row, button: HTMLButtonElement, shown: boolean): void => {
  if (!shown && button === document.activeElement) refs[rowMeta.ref.open].focus();
  button.hidden = !shown;
};

const paint = (li: Row, item: Item): void => {
  li.item = item;
  const state = "state" in item ? item.state : undefined;
  const { refs } = li;
  // Held, then on its way: both say Sending…, once
  write(refs[rowMeta.ref.state], state === undefined ? "" : STATES[state]);
  // A message opens once the server has it
  refs[rowMeta.ref.open].setAttribute(
    "aria-disabled",
    String(state !== undefined && state !== "sent"),
  );
  toggle(li, refs[rowMeta.ref.undo], state === "held");
  toggle(li, refs[rowMeta.ref.retry], state === "failed");
  toggle(li, refs[rowMeta.ref.discard], state === "failed");
};

const createRow = (item: Item): Row => {
  const li = clone(rowView) as Row;
  const refs = collect(li, rowMeta.p);
  li.refs = refs;
  // An id's sender and subject never change
  refs[rowMeta.ref.from].textContent = item.from;
  refs[rowMeta.ref.subject].textContent = item.subject;
  refs[rowMeta.ref.undo].setAttribute("aria-label", `Undo ${item.subject}`);
  refs[rowMeta.ref.retry].setAttribute("aria-label", `Retry ${item.subject}`);
  refs[rowMeta.ref.discard].setAttribute("aria-label", `Discard ${item.subject}`);
  paint(li, item);
  return li;
};

/** The inbox of `mail` in `parent`. Sign out calls `signOut` once every send has settled. */
export const Inbox = (parent: Element, mail: Mail, signOut: () => void): Scope =>
  scope(() => {
    const app = owner()!;
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const heading = refs[meta.ref.heading];
    const ul = refs[meta.ref.list];
    const composeButton = refs[meta.ref.compose];
    const signOutButton = refs[meta.ref.signout];

    // The selected message's id: what the pane shows, and whose row is marked
    const selected = signal<string | undefined>(undefined);
    // The key marked, and the items the rows show: not selected.v and mail.shown's value, which a
    // batch writing both may give either subscription first
    let key: string | undefined;
    let shown: readonly Item[] = [];
    let lit: Row | undefined;
    const mark = (li: Row | undefined): void => {
      lit?.refs[rowMeta.ref.open].removeAttribute("aria-current");
      lit = li;
      li?.refs[rowMeta.ref.open].setAttribute("aria-current", "true");
    };
    const rows = list(
      ul,
      "id",
      (item: Item): Row => {
        const li = createRow(item);
        if (item.id === key) mark(li);
        return li;
      },
      paint,
    );
    sub(mail.shown, (next) => {
      rows(next);
      shown = next;
      if (lit && !lit.parentNode) lit = undefined;
    });

    const closePane = (): void => {
      // Its Close had the focus: the message's row takes it, else the heading
      const opened = lit;
      set(selected, undefined);
      (opened ? opened.refs[rowMeta.ref.open] : heading).focus();
    };
    let pane: Scope | undefined;
    sub(selected, (id) => {
      key = id;
      const li = ul.children[shown.findIndex((item) => item.id === id)] as Row | undefined;
      if (li !== lit) mark(li);
      if (pane) dispose(pane);
      pane =
        id === undefined ? undefined : Pane(refs[meta.ref.reading], mail.server, id, closePane);
    });

    // One listener for every row's buttons
    ul.onclick = (event) => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const li = button.parentNode as Row;
      const { item } = li;
      if (button.name === "open") {
        if (button.getAttribute("aria-disabled") === "false") set(selected, item.id);
      } else if (button.name === "retry") {
        mail.retry(item as Outgoing);
      } else {
        // Undo or Discard: the row goes, and the focus to the next row's message, else the
        // previous row's, else the heading
        const near = (li.nextElementSibling ?? li.previousElementSibling) as Row | null;
        mail.cancel(item.id);
        (near ? near.refs[rowMeta.ref.open] : heading).focus();
      }
    };

    let composer: Scope | undefined;
    const closeComposer = (): void => {
      if (composer) dispose(composer);
      // Shown first: a browser focuses no hidden control
      composeButton.hidden = false;
      composeButton.focus();
    };
    composeButton.onclick = () => {
      composeButton.hidden = true;
      // A click has no owner: the composer is made within the inbox's
      composer = within(app, () => Composer(refs[meta.ref.writing], mail, closeComposer));
    };

    refs[meta.ref.refresh].onclick = () => {
      mail.refresh();
    };
    sub(mail.listing, (listing) => {
      write(refs[meta.ref.status], says(listing, "messages"));
    });

    signOutButton.onclick = () => {
      // Once: a second press would sign out twice
      if (signOutButton.getAttribute("aria-disabled") === "true") return;
      signOutButton.setAttribute("aria-disabled", "true");
      refs[meta.ref.note].textContent = "Signing out once every message is sent…";
      within(app, () => {
        when(() => !get(mail.sending), signOut);
      });
    };

    return () => {
      root.remove();
    };
  });
