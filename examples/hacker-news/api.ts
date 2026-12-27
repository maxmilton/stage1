// The reader expects lists of story IDs for feeds and submissions, and nested comments for
// a story. The local service in fake.ts implements this interface. A network client could
// supply the same data without changing the pages.

export type Feed = "top" | "new" | "ask" | "show";

export interface Story {
  readonly id: number;
  readonly title: string;
  /** Where the story links to; none for a question (Ask HN), which is its own discussion. */
  readonly url: string | undefined;
  readonly domain: string | undefined;
  readonly points: number;
  readonly user: string;
  readonly timeAgo: string;
  readonly commentsCount: number;
}

export interface Comment {
  readonly id: number;
  readonly user: string;
  readonly timeAgo: string;
  /** Plain text. HN's own is HTML: sanitize it before it goes near `innerHTML`. */
  readonly text: string;
  readonly comments: readonly Comment[];
}

/** A story with its discussion. */
export interface Item extends Story {
  readonly text: string;
  readonly comments: readonly Comment[];
}

export interface User {
  readonly id: string;
  readonly created: string;
  readonly karma: number;
  readonly about: string;
  /** The ids of the user's stories, newest first. */
  readonly submitted: readonly number[];
}

/** The server. Each call rejects with `abort.reason` once `abort` aborts. */
export interface Api {
  /** The ids of a feed's stories, in the feed's order. */
  readonly feed: (name: Feed, abort: AbortSignal) => Promise<readonly number[]>;
  /** The stories with these ids, in that order. */
  readonly stories: (ids: readonly number[], abort: AbortSignal) => Promise<readonly Story[]>;
  /** A story and its comments, or null if there is no such story (as HN answers). */
  readonly item: (id: number, abort: AbortSignal) => Promise<Item | null>;
  /** A user, or null if there is no such user. */
  readonly user: (name: string, abort: AbortSignal) => Promise<User | null>;
}
