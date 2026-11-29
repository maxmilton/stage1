import { effect, get, list, set, signal } from "stage1";
import { stories, type Story, users } from "./stories.ts";

const route = signal(window.location.hash.slice(1));
const view = document.querySelector<HTMLElement>("#view")!;
const loading = document.querySelector<HTMLOutputElement>("#loading")!;
const feed = document.createElement("ol");

function link(label: string, href: string): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.textContent = label;
  return anchor;
}

const storyList = list(feed, "id", (story: Story) => {
  const item = document.createElement("li");
  const count = story.comments.length;
  item.append(
    link(story.title, story.url),
    ` · ${story.points} points · `,
    link(`${count} ${count === 1 ? "comment" : "comments"}`, `#item/${story.id}`),
  );
  return item;
});

function wait(delay: number, abort: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      // oxlint-disable-next-line eslint/no-use-before-define -- the handler is registered after the timer
      clearTimeout(timer);
      reject(new DOMException("Route changed", "AbortError"));
    };
    const timer = setTimeout(() => {
      abort.removeEventListener("abort", cancel);
      resolve();
    }, delay);
    abort.addEventListener("abort", cancel, { once: true });
  });
}

function heading(title: string): HTMLHeadingElement {
  const node = document.createElement("h2");
  node.textContent = title;
  return node;
}

const pageSize = 3;
function showFeed(kind: "" | "top" | "new", page: number): void {
  const end = page * pageSize;
  if (!Number.isInteger(page) || page < 1 || end - pageSize >= stories.length) {
    throw new Error("Feed page not found");
  }
  const order =
    kind === "new"
      ? stories.toReversed()
      : stories.toSorted((left, right) => right.points - left.points);
  storyList(order.slice(end - pageSize, end));
  const navigation = document.createElement("p");
  const base = kind || "top";
  if (page > 1) navigation.append(link("Previous page", `#${base}/${page - 1}`), " · ");
  navigation.append(`Page ${page}`);
  if (end < stories.length) navigation.append(" · ", link("Next page", `#${base}/${page + 1}`));
  if (feed.parentNode === view) view.lastElementChild?.remove();
  else view.replaceChildren(feed);
  view.append(navigation);
}

async function showPage(path: string, abort: AbortSignal): Promise<void> {
  const [kind, key] = path.split("/");
  await wait(140, abort);
  abort.throwIfAborted();

  if (kind === "" || kind === "top" || kind === "new") {
    showFeed(kind, Number(key || 1));
    return;
  }

  if (kind === "item") {
    const story = stories.find((item) => String(item.id) === key);
    if (!story) throw new Error("Story not found");
    const author = link(story.author, `#user/${story.author}`);
    view.replaceChildren(heading(story.title), "Submitted by ", author);
    loading.value = "Loading comments…";
    await wait(200, abort);
    abort.throwIfAborted();
    const replies = document.createElement("ul");
    for (const { author: name, text } of story.comments) {
      const item = document.createElement("li");
      item.append(link(name, `#user/${name}`), `: ${text}`);
      replies.append(item);
    }
    view.append(replies);
    return;
  }

  if (kind === "user" && Object.hasOwn(users, key)) {
    view.replaceChildren(heading(key), users[key as keyof typeof users]);
    return;
  }
  throw new Error("Page not found");
}

effect(() => {
  const path = get(route);
  const controller = new AbortController();
  const abort = controller.signal;
  loading.value = "Loading…";
  void showPage(path, abort).then(
    () => {
      if (!abort.aborted) loading.value = "";
    },
    (error: unknown) => {
      if (abort.aborted) return;
      view.replaceChildren();
      loading.value = error instanceof Error ? error.message : "Unable to load this page";
    },
  );
  return () => {
    controller.abort();
  };
});
window.addEventListener("hashchange", () => {
  set(route, window.location.hash.slice(1));
});
