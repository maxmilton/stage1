// Load one story and render its nested comments. Each comment owns a keyed list for its replies, so
// refreshing a thread updates rows in place and keeps their expanded state.

import { abortable, clone, collect, computed, get, h, list, reloadable, sub, task } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Api, Comment } from "./api.ts";
import { plural, Refresh, Status } from "./parts.ts";

const meta = compile(
  `
  <div hidden>
    <p class=meta><span>@points</span> by <a @user></a> | <span>@ago</span></p>
    <p @source><a @link></a></p>
    <p>@text</p>
  </div>
`,
  { keepSpaces: true },
);
const view = h(meta.html);

const commentMeta = compile(`
  <li>
    <p class=head>
      <a @user></a><span>@ago</span>
      <button @toggle aria-expanded=true>[–]</button>
    </p>
    <div><p>@text</p><ul @replies></ul></div>
  </li>
`);
const commentView = h(commentMeta.html);

// A comment's replies are a list of their own, kept in step by the comment's row: a refresh keeps
// the row of every comment still there, collapsed or not, at every depth
type CommentRow = HTMLLIElement & {
  ago: Text;
  text: Text;
  replies: (comments: readonly Comment[]) => void;
};

const updateComment = (row: CommentRow, comment: Comment): void => {
  row.ago.nodeValue = comment.timeAgo;
  row.text.nodeValue = comment.text;
  row.replies(comment.comments);
};

const createComment = (comment: Comment): CommentRow => {
  const row = clone(commentView) as CommentRow;
  const refs = collect(row, commentMeta.p);
  const user = refs[commentMeta.ref.user];
  user.textContent = comment.user;
  user.href = `#/user/${comment.user}`;
  // Its state is aria-expanded's: the name stays
  refs[commentMeta.ref.toggle].setAttribute("aria-label", `${comment.user}'s comment`);
  row.ago = refs[commentMeta.ref.ago];
  row.text = refs[commentMeta.ref.text];
  row.replies = list(refs[commentMeta.ref.replies], "id", createComment, updateComment);
  updateComment(row, comment);
  return row;
};

/** Collapses or expands the comment whose button was clicked: one listener for a whole thread. */
const toggleComment = (event: MouseEvent): void => {
  const button = (event.target as Element).closest("button");
  if (button === null) return;
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? "[–]" : "[+]";
  // The comment's text and replies
  ((button.parentNode as Element).nextElementSibling as HTMLElement).hidden = !open;
};

export const ItemPage = (section: Element, heading: HTMLElement, api: Api, id: number): void => {
  heading.textContent = `Item ${id}`;
  const load = reloadable(() => abortable((abort) => api.item(id, abort)));
  const item = task(load);
  const head = section.appendChild(clone(view));
  const refs = collect(head, meta.p);
  Refresh(section, item, load.reload);
  Status(section, item, load.reload);
  const count = section.appendChild(h<HTMLHeadingElement>("<h2 hidden></h2>"));
  const thread = section.appendChild(h<HTMLUListElement>("<ul class=thread></ul>"));
  thread.onclick = toggleComment;
  const rows = list(thread, "id", createComment, updateComment);
  sub(
    computed(() => get(item).value),
    (story) => {
      if (story === undefined) return;
      if (story === null) {
        heading.textContent = "No such item";
        head.hidden = true;
        count.hidden = true;
        rows([]);
        return;
      }
      heading.textContent = story.title;
      refs[meta.ref.points].nodeValue = plural(story.points, "point");
      const user = refs[meta.ref.user];
      user.textContent = story.user;
      user.href = `#/user/${story.user}`;
      refs[meta.ref.ago].nodeValue = story.timeAgo;
      refs[meta.ref.source].hidden = story.url === undefined;
      const link = refs[meta.ref.link];
      link.textContent = story.url ?? "";
      link.href = story.url ?? "";
      refs[meta.ref.text].nodeValue = story.text;
      head.hidden = false;
      count.textContent = plural(story.commentsCount, "comment");
      count.hidden = false;
      rows(story.comments);
    },
  );
};
