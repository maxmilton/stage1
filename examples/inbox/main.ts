// The shell's elements are in index.html, so the queries below always find them

import { dispose, scope } from "stage1";
import { createFake } from "./fake.ts";
import { Inbox } from "./inbox.ts";
import { type Hold, Mail } from "./mail.ts";

/** How long Undo is offered after Send, in milliseconds. */
const UNDO = 5000;

const main = document.querySelector("main")!;
const title = main.querySelector("h1")!;
const signedOut = document.querySelector<HTMLElement>("#signed-out")!;
const signIn = document.querySelector<HTMLButtonElement>("#sign-in")!;
const failNext = document.querySelector<HTMLInputElement>("#fail-next")!;

// One server for every sign-in: what was sent is there the next time. The box fails the next send,
// and clears as that send arrives
const server = createFake(600, () => {
  const failing = failNext.checked;
  if (failing) failNext.checked = false;
  return failing;
});

const hold: Hold = (start) => {
  const timer = setTimeout(start, UNDO);
  return () => {
    clearTimeout(timer);
  };
};

const open = (): void => {
  signedOut.hidden = true;
  // The app's root, which owns the mail and its inbox: signing out disposes both
  const app = scope(() => {
    // crypto.randomUUID needs a secure context: https, or localhost
    Inbox(main, new Mail(server, hold, () => crypto.randomUUID()), () => {
      dispose(app);
      signedOut.hidden = false;
      signIn.focus();
    });
  });
};
signIn.onclick = () => {
  open();
  // Sign in hid with its paragraph: the focus goes to the page's heading
  title.focus();
};
open();
