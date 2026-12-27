// A sign-up form on stage1/semilite. The form's native validity rules check each field's shape.
// Computeds combine signals to check a password confirmation and the latest server answer for a
// username. Effects pass those results to the browser's validation API.
//
// Semilite has no owners, so an effect lasts until it is disposed: the unmount SignUp returns does
// it.
//
// Read next: account.ts (what is asked of the server, and the rules), check.ts, latest.ts,
// and fake.ts (the fake server).
//
//   const unmount = SignUp(main, server);

import { compile } from "stage1/macro" with { type: "macro" };
import { collect, computed, dispose, effect, get, h, listen, set, signal } from "stage1/semilite";
import { type Answer, type Availability, availability, confirms, type Server } from "./account.ts";
import { checkName } from "./check.ts";
import { latest } from "./latest.ts";

// One form per page: its ids tie the hints and the note to their fields. `pattern`, not minlength: a
// browser applies minlength only to typed edits, so a short password it filled would pass. novalidate:
// the submit handler reads the fields, then asks for the browser's verdicts
const meta = compile(`
  <div class=sign-up>
    <form @form novalidate>
      <label>Username <input @username required pattern="[a-z0-9_]{3,20}" title="3 to 20 lowercase letters, digits, or underscores" autocomplete=username autocapitalize=none spellcheck=false aria-describedby="username-hint username-note"></label>
      <small id=username-hint>3 to 20 lowercase letters, digits, or underscores</small>
      <p id=username-note role=status>@note</p>
      <label>Email <input @email type=email required autocomplete=email></label>
      <label>Password <input @password type=password required pattern=".{8,}" title="At least 8 characters" autocomplete=new-password aria-describedby=password-hint></label>
      <small id=password-hint>At least 8 characters</small>
      <label>Confirm password <input @confirm type=password required autocomplete=new-password></label>
      <p><button @submit>Sign up</button></p>
      <p role=status>@status</p>
    </form>
    <h2 @welcome tabindex=-1 hidden></h2>
  </div>
`);

const NOTES: Readonly<Record<Availability, string>> = {
  "": "",
  // The same for every name: the live region says it once, not at each keystroke
  checking: "Checking whether this name is free…",
  free: "This name is free.",
  taken: "This name is taken.",
  unknown: "Could not check this name: signing up checks it again.",
};

/**
 * Mounts a sign-up form in `parent` that asks `server`, and a welcome once it signs up. Returns its
 * unmount.
 */
export const SignUp = (parent: Element, server: Server): (() => void) => {
  const root = parent.appendChild(h(meta.html));
  // `@name` markers in the compiled template identify the controls and messages collected here.
  const refs = collect(root, meta.p);
  const form = refs[meta.ref.form];
  const usernameField = refs[meta.ref.username];
  const note = refs[meta.ref.note];
  const passwordField = refs[meta.ref.password];
  const confirmField = refs[meta.ref.confirm];
  const submit = refs[meta.ref.submit];
  const status = refs[meta.ref.status];
  const welcome = refs[meta.ref.welcome];

  // The fields as last read. The name is the one to ask about, or "" while the field's own rules
  // reject it: the browser's verdict, read with the value it is for. The email's rules are all
  // HTML's: only the sign-up reads it
  const candidate = signal("");
  const password = signal("");
  const confirmation = signal("");
  // The server's last answer for a name: a check's, or a sign-up's refusal
  const answer = signal<Answer | undefined>(undefined);
  const read = (): void => {
    set(candidate, usernameField.validity.patternMismatch ? "" : usernameField.value);
    set(password, passwordField.value);
    set(confirmation, confirmField.value);
  };

  // `get` tracks each input signal. These computed values combine them without storing duplicate answers.
  const available = computed(() => availability(get(candidate), get(answer)));
  const confirmed = computed(() => confirms(get(password), get(confirmation)));

  effect(() => {
    // Recheck password confirmation whenever either of its signals changes.
    confirmField.setCustomValidity(get(confirmed) ? "" : "The passwords do not match.");
  });
  effect(() => {
    // Apply the latest answer only for the username that the availability computed checked.
    const state = get(available);
    note.nodeValue = NOTES[state];
    usernameField.setCustomValidity(state === "taken" ? NOTES.taken : "");
  });
  const check = checkName(server, candidate, answer);

  // Its outcome carries the name it sent, as an answer does: another may be typed meanwhile
  const signUp = latest<{ name: string; result: "created" | "taken" }>((outcome, payload) => {
    if (outcome === "pending") {
      submit.setAttribute("aria-disabled", "true");
      status.nodeValue = "Signing up…";
      return;
    }
    submit.removeAttribute("aria-disabled");
    if (outcome === "error") {
      const why = payload instanceof Error ? payload.message : String(payload);
      status.nodeValue = `Not signed up: ${why}. Try again.`;
      return;
    }
    const { name, result } = payload;
    if (result === "created") {
      welcome.textContent = `Welcome, ${name}!`;
      form.remove();
      welcome.hidden = false;
      welcome.focus();
      return;
    }
    status.nodeValue = `Not signed up: ${name} was taken meanwhile.`;
    // Not over the answer for a name typed since
    if (candidate.v === name) {
      set(answer, { name, verdict: "taken" });
      form.reportValidity();
    }
  });
  form.oninput = (event) => {
    // An IME's text is not the user's until its composition ends: read then too, as Chromium sends
    // the committing input while still composing, then compositionend
    if (!event.isComposing) read();
  };
  form.addEventListener("compositionend", read);
  form.onsubmit = (event) => {
    event.preventDefault();
    // One at a time: a press while signing up joins it
    if (signUp.pending()) return;
    // Read first, in case a field was filled with no input event, then ask: the browser focuses the
    // first invalid field and shows its message
    read();
    if (!form.reportValidity()) return;
    // Not invalid, but not known yet: the field's note says why the form waits. A failed check blocks
    // nothing, as signing up checks the name again
    if (get(available) === "checking") {
      usernameField.focus();
      return;
    }
    const name = usernameField.value;
    const account = { name, email: refs[meta.ref.email].value, password: passwordField.value };
    signUp.start((abort) => server.signUp(account, abort).then((result) => ({ name, result })));
  };
  const unlisten = listen(window, "pageshow", read);

  return () => {
    // What would outlive the form: the check's pause and request (its cleanup ends both), the
    // listener, and a sign-up in flight, whose outcome then lands only in the removed form. The
    // effects that judge only the form's own signals go with it
    dispose(check);
    unlisten();
    signUp.stop();
    root.remove();
  };
};
