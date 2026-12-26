// A user's profile and submissions: the stories are a second load, which waits for the first.

import { abortable, clone, collect, computed, get, h, reloadable, sub, task } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Api } from "./api.ts";
import { Status } from "./parts.ts";
import { Stories } from "./stories.ts";

const meta = compile(`
  <dl hidden><dt>Created</dt><dd>@created</dd><dt>Karma</dt><dd>@karma</dd><dt>About</dt><dd>@about</dd></dl>
`);
const view = h(meta.html);

export const UserPage = (
  section: Element,
  heading: HTMLElement,
  api: Api,
  name: string,
  asked: number,
): void => {
  heading.textContent = name;
  const load = reloadable(() => abortable((abort) => api.user(name, abort)));
  const user = task(load);
  Status(section, user, load.reload);
  const profile = section.appendChild(clone(view));
  const refs = collect(profile, meta.p);
  const submissions = section.appendChild(h<HTMLHeadingElement>("<h2 hidden>Submissions</h2>"));
  const found = computed(() => get(user).value);
  sub(found, (account) => {
    if (account === undefined) return;
    if (account === null) {
      heading.textContent = "No such user";
      profile.hidden = true;
      submissions.hidden = true;
      return;
    }
    refs[meta.ref.created].nodeValue = account.created;
    refs[meta.ref.karma].nodeValue = String(account.karma);
    refs[meta.ref.about].nodeValue = account.about;
    profile.hidden = false;
    submissions.hidden = false;
  });
  // The user's stories: a second load, which waits for the first
  Stories(
    section,
    api,
    computed(() => get(found)?.submitted),
    asked,
    (page) => `#/user/${name}/${page}`,
  );
};
