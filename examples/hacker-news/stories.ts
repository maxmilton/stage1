// Load and render one numbered page of stories from a feed or a user's submissions. Keyed rows keep
// their DOM when a refresh returns the same story ids.

import {
  abortable,
  clone,
  collect,
  computed,
  effect,
  get,
  h,
  IDLE,
  list,
  type RefsOf,
  reloadable,
  type Source,
  sub,
  task,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Api, Story } from "./api.ts";
import { plural, Status } from "./parts.ts";
import { clampPage, pageCount, PER_PAGE } from "./route.ts";

/** No page landed yet. */
const EMPTY: { readonly at: number; readonly of: number; readonly stories: readonly Story[] } = {
  at: 0,
  of: 0,
  stories: [],
};

const pagerMeta = compile(`
  <nav class=pager aria-label=Pages><a @prev rel=prev>Previous</a>@at<a @next rel=next>Next</a></nav>
`);
const pagerView = h(pagerMeta.html);

const storyMeta = compile(
  `
  <li>
    <a @title></a><small>@site</small>
    <p class=meta><span>@points</span> by <a @user></a> | <span>@ago</span> | <a @comments></a></p>
  </li>
`,
  { keepSpaces: true },
);
const storyView = h(storyMeta.html);

type StoryRow = HTMLLIElement & { refs: RefsOf<typeof storyMeta> };

const updateStory = (row: StoryRow, story: Story): void => {
  const { refs } = row;
  const title = refs[storyMeta.ref.title];
  title.textContent = story.title;
  // A question is its own discussion
  title.href = story.url ?? `#/item/${story.id}`;
  refs[storyMeta.ref.site].nodeValue = story.domain === undefined ? "" : `(${story.domain})`;
  refs[storyMeta.ref.points].nodeValue = plural(story.points, "point");
  const user = refs[storyMeta.ref.user];
  user.textContent = story.user;
  user.href = `#/user/${story.user}`;
  refs[storyMeta.ref.ago].nodeValue = story.timeAgo;
  const comments = refs[storyMeta.ref.comments];
  comments.textContent =
    story.commentsCount === 0 ? "discuss" : plural(story.commentsCount, "comment");
  comments.href = `#/item/${story.id}`;
};

const createStory = (story: Story): StoryRow => {
  const row = clone(storyView) as StoryRow;
  row.refs = collect(row, storyMeta.p);
  updateStory(row, story);
  return row;
};

/**
 * Page `asked` of the stories `ids` lists, numbered, with links to the pages beside it. It loads
 * nothing until there are ids (it is the second of two loads), and past the end it shows the last
 * page.
 */
export const Stories = (
  parent: Element,
  api: Api,
  ids: Source<readonly number[] | undefined>,
  asked: number,
  href: (page: number) => string,
): void => {
  // Clamped on read: the route keeps the page it asked for, which a longer list shows again
  const page = computed(() => clampPage(asked, get(ids)?.length ?? 0));
  const load = reloadable(() => {
    const all = get(ids);
    if (all === undefined) return IDLE;
    const at = get(page);
    const of = pageCount(all.length);
    const end = at * PER_PAGE;
    const wanted = all.slice(end - PER_PAGE, end);
    // With its page and page count: the rows, their numbers, and the pager show one landing, also
    // while the next page loads or after its load failed
    return abortable((abort) =>
      api.stories(wanted, abort).then((stories) => ({ at, of, stories })),
    );
  });
  const stories = task(load, EMPTY);
  Status(parent, stories, load.reload);
  const ol = parent.appendChild(document.createElement("ol"));
  const nav = parent.appendChild(clone(pagerView));
  const refs = collect(nav, pagerMeta.p);
  const prev = refs[pagerMeta.ref.prev];
  const next = refs[pagerMeta.ref.next];
  const shown = computed(() => get(stories).value);
  effect(() => {
    const { at, of } = get(shown);
    nav.hidden = of < 2;
    refs[pagerMeta.ref.at].nodeValue = `Page ${at} of ${of}`;
    prev.hidden = at === 1;
    prev.href = href(at - 1);
    next.hidden = at === of;
    next.href = href(at + 1);
  });
  const rows = list(ol, "id", createStory, updateStory);
  sub(shown, (landing) => {
    ol.start = (landing.at - 1) * PER_PAGE + 1;
    rows(landing.stories);
  });
};
