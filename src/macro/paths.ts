// Plans the cheapest ref walk for collect(), and encodes its steps as p.

// Estimated cost of each move (ns, Chrome 153). Visiting a node for the first
// time creates its JS wrapper, which costs more than the call itself; a
// parentNode step always lands on an ancestor the walk has already visited.
export const COST_NEW = 48;
export const COST_SEEN = 20;
export const COST_UP = 11;
export const COST_STEP = 2;
/** A sibling or child step to a visited node. */
const COST_MOVE = COST_STEP + COST_SEEN;
/** What a first visit adds, and so the most a visited node can save later. */
const COST_WRAP = COST_NEW - COST_SEEN;
const COST_CLIMB = COST_STEP + COST_UP;

/** Ref count offset, so the count is a printable character for up to 78 refs. */
const COUNT_BASE = 48;

/** Step kinds, by their code in `collect()`. */
export const STEPS = "RNFULP";
const ROOT = "0";
const NEXT = "1"; // nextSibling
const FIRST = "2"; // firstChild
const UP = "3"; // parentNode
const LAST = "4"; // lastChild
const PREVIOUS = "5"; // previousSibling

// How a visit to a sibling list reached its target child
const FROM_HEAD = 0;
const FROM_TAIL = 1;
const ACROSS = 2;

type Chain<T> = { value: T; rest: Chain<T> } | undefined;

/**
 * One way the walk can have visited a sibling list of `size` children, and
 * what it cost: the children up to `head` and from `tail` are visited. Refs
 * come in document order, so the walk only ever covers a list it comes back
 * to from its ends.
 */
interface ListOption {
  head: number;
  tail: number;
  size: number;
  cost: number;
  /** Characters the visits to the list add to the encoded steps. */
  length: number;
  /** How each visit to the list reached its target, latest first. */
  picks: Chain<number>;
}

/** A sibling list on the path to the latest ref, with the cheapest ways to have visited it. */
interface SiblingList {
  /** Stays the same as the list's options change. */
  id: object;
  /** Cheapest first, then shortest. */
  options: ListOption[];
  visits: number;
}

/** A visit to a sibling list, written out once the list's options are settled. */
interface Visit {
  list: object;
  /** Which visit to the list this is. */
  index: number;
  target: number;
  /** The child the walk steps across from, or -1 when it enters from an end. */
  from: number;
  size: number;
}

/** The moves to a ref, or how each visit to a list no later ref passes went. */
type Entry = { climb: string; visits: Visit[] } | { list: object; picks: Chain<number> };

/**
 * A walk to the latest ref, with how far each move climbs, or whether it goes
 * back to the root, settled in `cost`. Which end it enters each sibling list
 * from stays open as that list's options: an option only changes what its own
 * list costs later, so a few per list stand in for every combination of them.
 */
interface Walk {
  cost: number;
  length: number;
  lists: SiblingList[];
  log: Chain<Entry>;
}

const option = (base: ListOption, change: Partial<ListOption>): ListOption => {
  const next = { ...base, ...change };
  return next.head + 1 >= next.tail ? { ...next, head: next.size - 1, tail: next.size } : next;
};

/** Number of children from `from` to `to` not visited in `list`. */
const unvisited = (list: ListOption, from: number, to: number) =>
  Math.max(0, Math.min(to, list.tail - 1) - Math.max(from, list.head + 1) + 1);

/** Number of children `other` has visited that `list` has not. */
const behind = (list: ListOption, other: ListOption) =>
  unvisited(list, 0, other.head) + unvisited(list, other.tail, other.size - 1);

interface Score {
  cost: number;
  length: number;
}

const compare = (one: Score, two: Score) => one.cost - two.cost || one.length - two.length;

/** Upper bound on the score difference if both follow the same continuation. */
const difference = (own: ListOption, other: ListOption): Score => ({
  cost: own.cost - other.cost + COST_WRAP * behind(own, other),
  length: own.length - other.length,
});

const zero = { cost: 0, length: 0 };
const lowest = { cost: -Infinity, length: 0 };
const highest = { cost: Infinity, length: 0 };

/** Options, less any another beats even after paying for every node only it has visited. */
const pruneOptions = (options: readonly ListOption[]): ListOption[] => {
  const kept: ListOption[] = [];
  const sorted = options.toSorted(compare);
  for (const next of sorted) {
    if (!kept.some((other) => compare(difference(other, next), zero) <= 0)) {
      kept.push(next);
    }
  }
  return kept;
};

/** Cost and encoded length of `walk`, with each list's cheapest option. */
const measure = (walk: Walk) => {
  let { cost, length } = walk;
  for (const list of walk.lists) {
    const [best] = list.options;
    cost += best.cost;
    length += best.length;
  }
  return { cost, length };
};

/** Whether `walk` costs no more than `other` whatever comes next. */
const beats = (walk: Walk, other: Walk) => {
  const total = { cost: walk.cost - other.cost, length: walk.length - other.length };
  for (const [level, list] of other.lists.entries()) {
    const own = walk.lists[level];
    // For each of the other walk's options we can choose our best match.
    let worst = lowest;
    for (const next of list.options) {
      let best = highest;
      for (const candidate of own.options) {
        const delta = difference(candidate, next);
        if (compare(delta, best) < 0) best = delta;
      }
      if (compare(best, worst) > 0) worst = best;
    }
    total.cost += worst.cost;
    total.length += worst.length;
  }
  return compare(total, zero) <= 0;
};

/** Settles the lists from `level` down, which no later ref passes. */
const close = (walk: Walk, level: number): Walk => {
  if (walk.lists.length <= level) return walk;
  let { cost, length, log } = walk;
  for (const list of walk.lists.slice(level)) {
    const [best] = list.options;
    cost += best.cost;
    length += best.length;
    log = { value: { list: list.id, picks: best.picks }, rest: log };
  }
  return { cost, length, lists: walk.lists.slice(0, level), log };
};

const commonLength = (one: readonly number[], two: readonly number[]) => {
  let common = 0;
  while (common < one.length && common < two.length && one[common] === two[common]) common++;
  return common;
};

/**
 * Extends each of `frontier`, at the ref at `prevPath`, to the ref at `path`, and
 * keeps those no other beats. `next` is the path of the ref after, if any.
 */
const advance = (
  frontier: readonly Walk[],
  prevPath: readonly number[],
  path: readonly number[],
  next: readonly number[] | undefined,
  kids: (key: string) => number,
): Walk[] => {
  const common = commonLength(prevPath, path);
  const across = common < prevPath.length && common < path.length;
  // Child count of each sibling list on the path, at least enough to hold its
  // child there; a template with several roots (an error) can have clashing paths
  const sizes = path.map((index, level) =>
    Math.max(kids(path.slice(0, level).join(",")), index + 1),
  );
  const found: Walk[] = [];

  /** Ways to enter `list` at its child on the path from either end, after climbing for `climb`. */
  const entries = (list: SiblingList, level: number, climb: number): ListOption[] => {
    const target = path[level];
    const size = sizes[level];
    const up = climb ? 1 : 0;
    return list.options.flatMap((base) => [
      option(base, {
        size,
        head: Math.max(base.head, target),
        cost: base.cost + climb + COST_MOVE * (target + 1) + COST_WRAP * unvisited(base, 0, target),
        length: base.length + up + target + 1,
        picks: { value: FROM_HEAD, rest: base.picks },
      }),
      option(base, {
        size,
        tail: Math.min(base.tail, target),
        cost:
          base.cost
          + climb
          + COST_MOVE * (size - target)
          + COST_WRAP * unvisited(base, target, size - 1),
        length: base.length + up + size - target,
        picks: { value: FROM_TAIL, rest: base.picks },
      }),
    ]);
  };

  /** Enters the list at `level`, or a new one, at its child on the path. */
  const enter = (list: SiblingList | undefined, level: number, visits: Visit[]): SiblingList => {
    const size = sizes[level];
    const own = list ?? {
      id: {},
      options: [{ head: -1, tail: size, size, cost: 0, length: 0, picks: undefined }],
      visits: 0,
    };
    visits.push({ list: own.id, index: own.visits, target: path[level], from: -1, size });
    return { id: own.id, options: pruneOptions(entries(own, level, 0)), visits: own.visits + 1 };
  };

  /**
   * Reaches the target's sibling list from the previous ref's ancestor in it:
   * across, or below the root by climbing once more and entering from an end.
   */
  const reach = (list: SiblingList, visits: Visit[]): SiblingList => {
    const from = prevPath[common];
    const target = path[common];
    const size = sizes[common];
    const options = common ? entries(list, common, COST_CLIMB) : [];
    if (from < target) {
      for (const base of list.options) {
        options.push(
          option(base, {
            size,
            head: from <= base.head ? Math.max(base.head, target) : base.head,
            cost:
              base.cost
              + COST_MOVE * (target - from)
              + COST_WRAP * unvisited(base, from + 1, target),
            length: base.length + target - from,
            picks: { value: ACROSS, rest: base.picks },
          }),
        );
      }
    }
    visits.push({ list: list.id, index: list.visits, target, from, size });
    return { id: list.id, options: pruneOptions(options), visits: list.visits + 1 };
  };

  /** Adds the walk which makes the `climb` moves, then enters each list from `level` down. */
  const add = (
    walk: Walk,
    climb: string,
    level: number,
    siblings: SiblingList[],
    visits: Visit[],
  ) => {
    for (let at = level; at < path.length; at++) siblings[at] = enter(siblings[at], at, visits);
    found.push({
      cost: walk.cost + (climb === ROOT ? COST_STEP : COST_CLIMB * climb.length),
      length: walk.length + climb.length,
      lists: siblings,
      log: { value: { climb, visits }, rest: walk.log },
    });
  };

  for (const before of frontier) {
    const walk = close(before, across ? common + 1 : common);
    if (common === path.length && common === prevPath.length) {
      // The root ref takes no steps, so go back to the root to save it
      add(walk, ROOT, common, walk.lists, []);
    } else if (common === prevPath.length) {
      add(walk, "", common, [...walk.lists], []);
    } else {
      if (across && (common || prevPath[common] < path[common])) {
        const reached = [...walk.lists];
        const visits: Visit[] = [];
        reached[common] = reach(walk.lists[common], visits);
        add(walk, UP.repeat(prevPath.length - common - 1), common + 1, reached, visits);
      }
      // Climbing above the common ancestor and returning visits it twice.
      // Removing that loop saves moves; each wrapper is still paid for at most once.
      // A root reset can bypass the climb entirely.
      add(walk, ROOT, 0, [...walk.lists], []);
    }
  }

  // Only lists the next ref's path passes can change what comes next
  const keep = next ? Math.min(commonLength(path, next) + 1, path.length) : 0;
  const candidates = found
    .map((walk) => {
      const closed = close(walk, keep);
      const { cost, length } = measure(closed);
      return { walk: closed, cost, length };
    })
    .toSorted(compare);
  const kept: Walk[] = [];
  for (const { walk } of candidates) if (!kept.some((other) => beats(other, walk))) kept.push(walk);
  return kept;
};

/** The steps of a visit to a sibling list, by how it reached its target. */
const visitSteps = (visit: Visit, pick: number) => {
  if (pick === ACROSS) return NEXT.repeat(visit.target - visit.from);
  // Not across from the child it is at, so it climbed to their parent first
  const climb = visit.from < 0 ? "" : UP;
  return pick === FROM_TAIL
    ? `${climb}${LAST}${PREVIOUS.repeat(visit.size - 1 - visit.target)}`
    : `${climb}${FIRST}${NEXT.repeat(visit.target)}`;
};

/** Writes out the moves `log` records, after the ref count character. */
const write = (refCount: number, log: Chain<Entry>): string => {
  const entries: Entry[] = [];
  for (let at = log; at; at = at.rest) entries.push(at.value);
  const picks = new Map<object, number[]>();
  for (const entry of entries) {
    if ("list" in entry) {
      const all: number[] = [];
      for (let at = entry.picks; at; at = at.rest) all.push(at.value);
      picks.set(entry.list, all.toReversed());
    }
  }
  let encoded = String.fromCodePoint(refCount);
  for (const entry of entries.toReversed()) {
    if ("climb" in entry) {
      let steps = entry.climb;
      for (const visit of entry.visits) {
        const how = picks.get(visit.list)?.[visit.index];
        // Every list is settled by the end, so a missing pick is a bug
        if (how === undefined) throw new Error("Unsettled sibling list visit");
        steps += visitSteps(visit, how);
      }
      // oxlint-disable-next-line unicorn/prefer-code-point -- each step is one ASCII digit
      encoded += steps.slice(0, -1) + String.fromCharCode(steps.charCodeAt(steps.length - 1) + 8);
    }
  }
  return encoded;
};

/**
 * Encodes ref node paths as a string for `collect()`: the ref count plus 48
 * as a character, then one character per step, 48 plus:
 *
 * - 0 back to the root (R)
 * - 1 nextSibling (N), 2 firstChild (F)
 * - 3 parentNode (U), 4 lastChild (L)
 * - 5 previousSibling (P)
 *
 * plus 8 to also save the node the step reaches as the next ref; so "0" to
 * "5" and "8" to "=". The kind is `code & 7` and the save `code & 8`, which
 * keeps the runtime's constants to single digits.
 *
 * A string is a constant in the bundle where an array would be allocated at
 * each call site. The walk is the cheapest by the costs above: subtrees
 * without refs are skipped, refs near the end of a long sibling list are
 * reached from the end, and a route that costs more now can win by visiting
 * nodes later refs pass. Between equally cheap routes it prefers fewer steps.
 *
 * @param refPaths - Child index path from the root to each ref, in order.
 * @param kids - Number of children of the node at a path key.
 */
export const encodePaths = (
  refPaths: readonly number[][],
  kids: (key: string) => number,
  fail: (message: string) => void,
): string => {
  const refCount = COUNT_BASE + refPaths.length;
  // Keep clear of surrogates, which would make an invalid string
  if (refCount >= 55_296) fail("Too many refs");
  let walks: Walk[] = [{ cost: 0, length: 0, lists: [], log: undefined }];
  let prevPath: readonly number[] = [];
  for (const [index, path] of refPaths.entries()) {
    walks = advance(walks, prevPath, path, refPaths[index + 1], kids);
    prevPath = path;
  }
  // The first walk is the cheapest
  return write(refCount, close(walks[0], 0).log);
};
