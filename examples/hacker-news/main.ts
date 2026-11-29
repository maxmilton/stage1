import { list, set, signal, sub } from "stage1";
import { stories } from "./stories.ts";

const route = signal(window.location.hash.slice(1));
const view = document.querySelector<HTMLElement>("#view")!;
const feed = document.createElement("ol");
const storyList = list(feed, "id", (story: (typeof stories)[number]) => {
  const item = document.createElement("li");
  const title = document.createElement("a");
  title.href = story.url;
  title.textContent = story.title;
  const comments = document.createElement("a");
  comments.href = `#item/${story.id}`;
  comments.textContent = `${story.comments.length} comments`;
  item.append(title, ` · ${story.points} points · `, comments);
  return item;
});

sub(route, (path) => {
  if (path === "" || path === "top" || path === "new") {
    storyList(
      path === "new"
        ? stories.toReversed()
        : stories.toSorted((left, right) => right.points - left.points),
    );
    if (feed.parentNode !== view) view.replaceChildren(feed);
    return;
  }

  const story = path.startsWith("item/")
    ? stories.find((item) => String(item.id) === path.slice(5))
    : undefined;
  const heading = document.createElement("h2");
  heading.textContent = story?.title ?? "Story not found";
  const comments = document.createElement("ul");
  if (story) {
    for (const text of story.comments) {
      const item = document.createElement("li");
      item.textContent = text;
      comments.append(item);
    }
  }
  view.replaceChildren(heading, comments);
});
window.addEventListener("hashchange", () => {
  set(route, window.location.hash.slice(1));
});
