// What the reader asks of a Hacker News server. Shapes after HN's own API (a feed is a list of
// ids, a user lists what they submitted) and HNPWA's (a story's discussion comes with it).
// `fake.ts` answers them here; a client of the real API would too.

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
