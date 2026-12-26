// A fake Hacker News server: the same stories, comments, and users every time it is made (a
// seeded generator), answered after `latency` ms, or failed while `failing`. Each answer moves its
// clock on a minute, so a refresh finds points grown, stories reranked, and new stories and
// comments posted. `log` hears each request as it starts and, through what it returns, how it
// ended.

import type { Api, Comment, Feed, Item, Story, User } from "./api.ts";

export type Outcome = "ok" | "failed" | "aborted";

export interface Fake extends Api {
  /** Milliseconds before each answer. */
  latency: number;
  /** Whether requests fail. */
  failing: boolean;
}

interface Reply {
  readonly id: number;
  /** The index of the reply it answers, or -1 for the story. */
  readonly parent: number;
  readonly user: string;
  readonly posted: number;
  readonly text: string;
}

type Kind = "link" | "ask" | "show";

interface Post {
  readonly id: number;
  readonly kind: Kind;
  readonly title: string;
  readonly url: string | undefined;
  readonly domain: string | undefined;
  readonly text: string;
  readonly user: string;
  /** The minute it was posted, from the clock's start: those after it appear as the clock moves. */
  readonly posted: number;
  /** Points per minute. */
  readonly rate: number;
  readonly replies: readonly Reply[];
}

const USERS = ["ada", "alan", "barbara", "dennis", "edsger", "grace", "ken", "linus", "radia"];
const SITES = ["lwn.net", "github.com", "arxiv.org", "acm.org", "example.com"];
const THINGS = ["compiler", "database", "text editor", "garbage collector", "shell", "debugger"];
const WAYS = ["tiny", "fast", "forgotten", "durable", "lock-free", "boring"];
const SAYINGS = [
  "I built one of these once; the hard part was never the code.",
  "Has anyone measured this against the obvious approach?",
  "This matches what we saw in production.",
  "Counterpoint: most teams never need this.",
  "Great write-up. The diagrams alone are worth it.",
  "Source? I could not reproduce the numbers.",
];
const TITLES: Readonly<Record<Kind, (thing: string, way: string, id: number) => string>> = {
  link: (thing, way, id) => `A ${way} ${thing} in ${100 + ((id * 37) % 900)} lines`,
  ask: (thing, way) => `Ask HN: How do you keep a ${thing} ${way}?`,
  show: (thing, way) => `Show HN: A ${way} ${thing} for the browser`,
};
const POSTS = 150;
const FEED_SIZE = 90;

/** Park and Miller's minimal standard generator: every fake holds the same posts. */
const generator = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return (state - 1) / 2_147_483_646;
  };
};

const kindOf = (id: number): Kind => {
  if (id % 9 === 4) return "ask";
  if (id % 9 === 7) return "show";
  return "link";
};

const generate = (): readonly Post[] => {
  const random = generator(2026);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const archive: Post[] = [];
  for (let id = 1; id <= POSTS; id++) {
    const kind = kindOf(id);
    const thing = pick(THINGS);
    const way = pick(WAYS);
    const domain = kind === "ask" ? undefined : pick(SITES);
    // One every 11 minutes until the clock starts, then one every 3 minutes
    const posted = id <= 120 ? (id - 121) * 11 : (id - 120) * 3;
    const replies: Reply[] = [];
    const count = Math.floor(random() ** 2 * 24);
    for (let index = 0; index < count; index++) {
      const parent = index > 0 && random() < 0.6 ? Math.floor(random() * index) : -1;
      replies.push({
        id: id * 1000 + index + 1,
        parent,
        user: pick(USERS),
        posted: (parent === -1 ? posted : replies[parent].posted) + 1 + Math.floor(random() * 90),
        text: pick(SAYINGS),
      });
    }
    archive.push({
      id,
      kind,
      title: TITLES[kind](thing, way, id),
      url:
        domain === undefined ? undefined : `https://${domain}/${thing.replaceAll(" ", "-")}-${id}`,
      domain,
      text: kind === "ask" ? `I have looked after a ${thing} for years. What works for you?` : "",
      user: pick(USERS),
      posted,
      rate: random() ** 3 * 1.5,
      replies,
    });
  }
  return archive;
};

const ago = (minutes: number): string => {
  let count = Math.floor(minutes / 1440);
  let unit = "day";
  if (minutes < 60) [count, unit] = [minutes, "minute"];
  else if (minutes < 1440) [count, unit] = [Math.floor(minutes / 60), "hour"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
};

/** Resolves after `ms`, or rejects with the abort's reason if it aborts first. */
const delay = (ms: number, abort: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    abort.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what fetch rejects with
        reject(abort.reason);
      },
      { once: true },
    );
  });

export const createFake = (log: (path: string) => (outcome: Outcome) => void): Fake => {
  const archive = generate();
  const settings = { latency: 0, failing: false };
  let minute = 0;

  const isShown = (post: Post | undefined): post is Post =>
    post !== undefined && post.posted <= minute;
  const points = (post: Post): number => 1 + Math.floor(post.rate * (minute - post.posted));
  // HN's ranking: points, against gravity that grows with age
  const rank = (post: Post): number =>
    (points(post) - 1) / ((minute - post.posted) / 60 + 2) ** 1.8;
  const toStory = (post: Post): Story => ({
    id: post.id,
    title: post.title,
    url: post.url,
    domain: post.domain,
    points: points(post),
    user: post.user,
    timeAgo: ago(minute - post.posted),
    commentsCount: post.replies.filter((reply) => reply.posted <= minute).length,
  });
  const toItem = (post: Post): Item => {
    // A reply comes after what it answers, so one pass builds the tree
    const comments: Comment[] = [];
    const made: (Comment & { readonly comments: Comment[] })[] = [];
    for (const [index, reply] of post.replies.entries()) {
      if (reply.posted <= minute) {
        const node = {
          id: reply.id,
          user: reply.user,
          timeAgo: ago(minute - reply.posted),
          text: reply.text,
          comments: [],
        };
        made[index] = node;
        (reply.parent === -1 ? comments : made[reply.parent].comments).push(node);
      }
    }
    return { ...toStory(post), text: post.text, comments };
  };

  const answer = async <T>(path: string, abort: AbortSignal, respond: () => T): Promise<T> => {
    const end = log(path);
    try {
      await delay(settings.latency, abort);
      // Aborted after the timer fired, before this ran: not answered either
      abort.throwIfAborted();
      if (settings.failing) throw new Error("503 Service Unavailable");
    } catch (error) {
      end(abort.aborted ? "aborted" : "failed");
      throw error;
    }
    const value = respond();
    minute++;
    end("ok");
    return value;
  };

  return Object.assign(settings, {
    feed: (name: Feed, abort: AbortSignal) =>
      answer(`GET /${name}`, abort, () =>
        archive
          .filter(
            (post) => isShown(post) && (name === "top" || name === "new" || post.kind === name),
          )
          .toSorted(
            name === "new"
              ? (older, newer) => newer.posted - older.posted
              : (lower, higher) => rank(higher) - rank(lower),
          )
          .slice(0, FEED_SIZE)
          .map((post) => post.id),
      ),
    stories: (ids: readonly number[], abort: AbortSignal) =>
      answer(`GET /items (${ids.length})`, abort, () =>
        ids
          .map((id) => archive[id - 1])
          .filter((post) => isShown(post))
          .map((post) => toStory(post)),
      ),
    item: (id: number, abort: AbortSignal) =>
      answer(`GET /item/${id}`, abort, () => {
        const post = archive[id - 1];
        return isShown(post) ? toItem(post) : null;
      }),
    user: (name: string, abort: AbortSignal) =>
      answer(`GET /user/${name}`, abort, (): User | null => {
        const index = USERS.indexOf(name);
        if (index === -1) return null;
        const theirs = archive.filter((post) => post.user === name && isShown(post)).toReversed();
        return {
          id: name,
          created: `${2007 + index}-0${index + 1}-14`,
          karma: theirs.reduce((sum, post) => sum + points(post), 0),
          about: `Looks after a ${THINGS[index % THINGS.length]}.`,
          submitted: theirs.map((post) => post.id),
        };
      }),
  });
};
