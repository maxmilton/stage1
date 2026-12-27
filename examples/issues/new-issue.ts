// The browser validates the pickers alongside the built-in fields. Once the form is valid,
// FormData includes the pickers' entries. Wait for the issue tracker to reply before allowing
// another submission.

import type { Server } from "./fake.ts";

/**
 * Sends the form's data with `create`. Success resets the form unless the user edited it while
 * waiting. Returns its unmount, which leaves the form as served.
 */
export const NewIssue = (form: HTMLFormElement, create: Server["create"]): (() => void) => {
  const submit = form.querySelector("button")!;
  const status = form.querySelector("output")!;
  let sending = false;
  const settle = (text: string): void => {
    sending = false;
    form.oninput = null;
    submit.removeAttribute("aria-disabled");
    status.textContent = text;
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    let edited = false;
    form.oninput = () => {
      edited = true;
    };
    submit.setAttribute("aria-disabled", "true");
    status.textContent = "Creating…";
    create(new FormData(form)).then(
      ({ number, title, labels, assignees }) => {
        if (!sending) return; // unmounted meanwhile
        if (!edited) form.reset();
        settle(
          `Created #${number}, ${title}. Labels: ${labels.join(", ") || "none"}. Assignees: ${assignees.join(", ") || "none"}.`,
        );
      },
      () => {
        if (sending) settle("Could not create the issue. Try again.");
      },
    );
  };
  return () => {
    form.onsubmit = null;
    // A create in flight goes on, and says nothing here
    settle("");
  };
};
