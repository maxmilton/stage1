// Routes and pages, without the DOM: which page a location hash names, and which page of a list
// is shown.

import type { Feed } from "./api.ts";

export type Route =
  | { readonly kind: "feed"; readonly feed: Feed; readonly page: number }
  | { readonly kind: "item"; readonly id: number }
  | { readonly kind: "user"; readonly name: string; readonly page: number }
  | { readonly kind: "missing" };

const FEED = /^#?\/?(?<feed>top|new|ask|show)?(?:\/(?<page>\d+))?$/u;
const ITEM = /^#\/item\/(?<id>\d+)$/u;
const USER = /^#\/user\/(?<name>[\w-]+)(?:\/(?<page>\d+))?$/u;
const MISSING: Route = { kind: "missing" };

/**
 * The page `hash` names: `#/top` (also `""` and `#/`), `#/new/2`, `#/item/8863`, `#/user/pg`,
 * `#/user/pg/2`. Pages count from 1; page 0 is the first.
 */
export const parseRoute = (hash: string): Route => {
  let groups = FEED.exec(hash)?.groups;
  if (groups) {
    const { feed = "top", page = "1" } = groups;
    return { kind: "feed", feed: feed as Feed, page: Number(page) || 1 };
  }
  groups = ITEM.exec(hash)?.groups;
  if (groups) {
    const { id = "" } = groups;
    return { kind: "item", id: Number(id) };
  }
  groups = USER.exec(hash)?.groups;
  if (groups) {
    const { name = "", page = "1" } = groups;
    return { kind: "user", name, page: Number(page) || 1 };
  }
  return MISSING;
};

/** Stories per page. */
export const PER_PAGE = 30;

/** How many pages `count` stories fill: an empty list still has one. */
export const pageCount = (count: number): number => Math.max(1, Math.ceil(count / PER_PAGE));

/**
 * The page shown when page `asked` of `count` stories is asked for: the last one past the end.
 * Clamped where it is read, never written back, so the route keeps what it asked for.
 */
export const clampPage = (asked: number, count: number): number =>
  Math.min(asked, pageCount(count));
