// A team list whose Edit and Remove buttons ask before changing members. The click callback has no
// owner of its own, so `within` restores the page owner while opening the dialog. That owner keeps
// the dialog's lifetime tied to the page, and `inject` reads the signed-in member from its context.
//
//   const members = Members(main, team); // under an owner that provides SignedIn
//   dispose(members); // closes an open dialog, which answers no, and removes the page

import {
  clone,
  collect,
  context,
  h,
  inject,
  list,
  owner,
  type RefsOf,
  type Scope,
  scope,
  set,
  type Signal,
  sub,
  within,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { ask } from "./dialog.ts";

export type Role = "Owner" | "Admin" | "Member";

export interface Member {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
}

/**
 * The id of the member who is signed in. Context, not a module value: each app root (each test's
 * too) signs in its own member.
 */
export const SignedIn = context<string>();

const meta = compile(`
  <section class=members>
    <h2 @heading tabindex=-1>Members</h2>
    <table>
      <thead><tr><th>Name</th><th>Role</th><td></td></tr></thead>
      <tbody @rows></tbody>
    </table>
  </section>
`);
const rowMeta = compile(`
  <tr>
    <th scope=row>@name</th>
    <td>@role</td>
    <td><button @edit type=button>Edit</button><button @remove type=button>Remove</button></td>
  </tr>
`);
// One dialog is open at a time, so one id names the note. pattern: spaces alone are no name
const fieldsMeta = compile(`
  <div class=fields>
    <label>Name <input @name required pattern=".*\\S.*" autocomplete=off></label>
    <label>Role <select @role><option>Owner</option><option>Admin</option><option>Member</option></select></label>
    <small @own id=own-role>You cannot change your own role.</small>
  </div>
`);
const rowView = h(rowMeta.html);
const fieldsView = h(fieldsMeta.html);

type Row = HTMLTableRowElement & { item: Member; refs: RefsOf<typeof rowMeta> };

const paint = (row: Row, member: Member): void => {
  const { refs } = row;
  const { name, role } = member;
  row.item = member;
  refs[rowMeta.ref.name].nodeValue = name;
  refs[rowMeta.ref.role].nodeValue = role;
  refs[rowMeta.ref.edit].setAttribute("aria-label", `Edit ${name}`);
  refs[rowMeta.ref.remove].setAttribute("aria-label", `Remove ${name}`);
};

/** Asks for `member` edited: answers with the edited member, or undefined if cancelled. */
const edit = (member: Member): Promise<Member | undefined> => {
  const form = clone(fieldsView);
  const refs = collect(form, fieldsMeta.p);
  const name = refs[fieldsMeta.ref.name];
  const role = refs[fieldsMeta.ref.role];
  name.value = member.name;
  role.value = member.role;
  if (member.id === inject(SignedIn)) {
    role.disabled = true;
    role.setAttribute("aria-describedby", "own-role");
  } else {
    refs[fieldsMeta.ref.own].remove();
  }
  return ask(`Edit ${member.name}`, form, "Save").then((saved) =>
    saved ? { id: member.id, name: name.value.trim(), role: role.value as Role } : undefined,
  );
};

/** Asks whether to remove `member`. */
const remove = (member: Member): Promise<boolean> => {
  const text = document.createElement("p");
  text.textContent = `${member.name} will lose access to the team's work.`;
  return ask(`Remove ${member.name}?`, text, "Remove");
};

/** Mounts the members of `team` in `parent`, each with Edit and Remove. */
export const Members = (parent: Element, team: Signal<readonly Member[]>): Scope =>
  scope(() => {
    const page = owner()!;
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const heading = refs[meta.ref.heading];
    const rows = refs[meta.ref.rows];

    sub(
      team,
      list(
        rows,
        "id",
        (member: Member): Row => {
          const tr = clone(rowView) as Row;
          tr.refs = collect(tr, rowMeta.p);
          paint(tr, member);
          return tr;
        },
        paint,
      ),
    );

    // Browser events have no reactive owner. Restore the page owner for the dialog opened by a click.
    rows.onclick = (event) => {
      within(page, () => {
        const button = (event.target as Element).closest("button");
        if (!button) return;
        const tr = button.closest("tr") as Row;
        const member = tr.item;
        if (button === tr.refs[rowMeta.ref.edit]) {
          void edit(member).then((edited) => {
            if (edited)
              set(
                team,
                team.v.map((item) => (item === member ? edited : item)),
              );
          });
        } else {
          void remove(member).then((removed) => {
            if (!removed) return;
            // Its Remove had the focus back from the dialog and goes with the row: the next row's
            // Remove takes it, else the previous row's, else the heading
            const near = (tr.nextElementSibling ?? tr.previousElementSibling) as Row | null;
            set(
              team,
              team.v.filter((item) => item !== member),
            );
            (near ? near.refs[rowMeta.ref.remove] : heading).focus();
          });
        }
      });
    };

    return () => {
      root.remove();
    };
  });
