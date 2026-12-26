// The new-issue form: a plain <form> in the page, which the browser validates before it submits,
// the pickers included. A submit sends the form's data, each picker's entries among them, and says
// what the tracker made of it; one submit at a time.

import type { Server } from "./fake.ts";

/**
 * Sends `form`'s data with `create` at each submit, and resets the form once it is made. Returns
 * its unmount, which leaves the form as served.
 */
export const NewIssue = (form: HTMLFormElement, create: Server["create"]): (() => void) => {
  const submit = form.querySelector("button")!;
  const status = form.querySelector("output")!;
  let sending = false;
  const settle = (text: string): void => {
    sending = false;
    submit.removeAttribute("aria-disabled");
    status.textContent = text;
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    submit.setAttribute("aria-disabled", "true");
    status.textContent = "Creating…";
    create(new FormData(form)).then(
      ({ number, title, labels, assignees }) => {
        if (!sending) return; // unmounted meanwhile
        form.reset();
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
