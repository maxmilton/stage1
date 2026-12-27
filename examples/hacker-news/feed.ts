// A feed page needs two loads. The first returns story ids for the selected feed. Stories then loads
// the data for those ids. Both loads belong to the page scope, so leaving the route ends them.

import { abortable, computed, get, reloadable, task } from "stage1";
import type { Api, Feed } from "./api.ts";
import { Refresh, Status } from "./parts.ts";
import { Stories } from "./stories.ts";

const TITLES: Readonly<Record<Feed, string>> = {
  top: "Top stories",
  new: "New stories",
  ask: "Ask HN",
  show: "Show HN",
};

export const FeedPage = (
  section: Element,
  heading: HTMLElement,
  api: Api,
  feed: Feed,
  asked: number,
): void => {
  heading.textContent = TITLES[feed];
  const load = reloadable(() => abortable((abort) => api.feed(feed, abort)));
  const feedIds = task(load);
  Refresh(section, feedIds, load.reload);
  Status(section, feedIds, load.reload);
  Stories(
    section,
    api,
    computed(() => get(feedIds).value),
    asked,
    (page) => `#/${feed}/${page}`,
  );
};
