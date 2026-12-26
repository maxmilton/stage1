// A conference schedule, enhanced with no build. The page works without JavaScript: the whole day,
// in UTC, each talk with an id to link to. This native module adds what needs a script: times in
// the reader's time zone, a star on each talk, and "My day", the starred talks in the day's order,
// kept in localStorage and in step across tabs.
//
// Plain JavaScript, typed in comments (the root's `checkJs` checks it): the browser runs this file
// as it is. `stage1/standalone` resolves through the page's import map; it has no signals, so the
// state is a Set, and every change goes through `paint`.
import {
  $,
  clone,
  collect,
  create,
  h,
  handleClick,
  listen,
  ONCLICK,
  scan,
} from "stage1/standalone";

/** @typedef {HTMLButtonElement & { [ONCLICK]?: () => void }} Button */
/** @typedef {{ star: Button; row: Element }} Talk */

// Prefixed: all the pages of an origin share localStorage (the gallery's other examples too)
const KEY = "standalone:starred";

const rowView = h('<li><a @link></a> <button @remove type="button">Remove</button></li>');

/**
 * The starred ids stored, of talks the page has: an earlier visit to an older schedule, another
 * tab, or a hand edit may have stored anything.
 *
 * @param {ReadonlyMap<string, Talk>} talks - The page's talks, by id.
 * @returns {Set<string>} The ids of the starred talks.
 */
const load = (talks) => {
  try {
    /** @type {unknown} */
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(
      Array.isArray(stored) ? [...talks.keys()].filter((id) => stored.includes(id)) : [],
    );
  } catch {
    return new Set(); // not JSON, or storage blocked
  }
};

/**
 * Enhances the schedule in `main`, as the server sent it. Returns the cleanup of its listeners;
 * what it added to the page stays.
 *
 * @param {HTMLElement} main - The page's main element.
 * @param {Intl.DateTimeFormat} [format] - How times show: by default, in the reader's locale and
 *   time zone, with the weekday (a talk may fall on another day there).
 * @returns {() => void} The cleanup.
 */
export const enhance = (
  main,
  format = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }),
) => {
  // The page's own markup, found by its markers: no ids or selectors needed for them
  /** @type {{ zone: Element; mine: HTMLElement; picks: Element; talks: Element }} */
  const marked = scan(main);
  const { zone, mine, picks, talks: list } = marked;
  zone.textContent = format.resolvedOptions().timeZone;

  /** @type {Map<string, Talk>} In the day's order. */
  const talks = new Map();
  /** @type {Set<string>} */
  let starred = new Set();
  const paint = () => {
    for (const [id, { star }] of talks) {
      const on = starred.has(id);
      star.setAttribute("aria-pressed", String(on));
      star.textContent = on ? "★" : "☆";
    }
    picks.replaceChildren(...[...talks].flatMap(([id, { row }]) => (starred.has(id) ? [row] : [])));
    mine.hidden = starred.size === 0;
  };
  /** @param {string} id - The talk's id. */
  const toggle = (id) => {
    if (!starred.delete(id)) starred.add(id);
    paint();
    try {
      localStorage.setItem(KEY, JSON.stringify([...starred]));
    } catch {
      // Full, or blocked: the stars still work until the page is left
    }
  };

  for (const item of list.children) {
    const { id } = item;
    const time = /** @type {HTMLTimeElement} */ ($("time", item));
    const title = /** @type {HTMLElement} */ ($("strong", item)).textContent;
    time.textContent = format.format(new Date(time.dateTime));

    const star = /** @type {Button} */ (item.appendChild(create("button")));
    star.type = "button";
    star.setAttribute("aria-label", `Star ${title}`);
    star[ONCLICK] = () => {
      toggle(id);
    };

    // Its row in My day, made once: shown and hidden as the talk is starred
    const row = clone(rowView);
    /** @type {{ link: HTMLAnchorElement; remove: Button }} */
    const refs = collect(row, rowView);
    refs.link.href = `#${id}`;
    refs.link.textContent = `${time.textContent} ${title}`;
    refs.remove.setAttribute("aria-label", `Remove ${title}`);
    refs.remove[ONCLICK] = () => {
      // Focus would go with the row: on to the next row's Remove, the one before, or the star
      const near = row.nextElementSibling ?? row.previousElementSibling;
      toggle(id);
      (near ? /** @type {HTMLElement} */ ($("button", near)) : star).focus();
    };
    talks.set(id, { star, row });
  }
  starred = load(talks);
  paint();

  // One listener for every star and Remove. The page's one script owns its onclick; on a page
  // where other code may set it, `listen(main, "click", handleClick)`
  main.onclick = handleClick;
  const storage = listen(window, "storage", (event) => {
    // Another tab starred or removed a talk, or cleared the storage
    if (event.key === KEY || event.key === null) {
      // The paint puts each row in again, which drops the focus in it: it goes back, or to the
      // talk's star once its row went
      const { activeElement } = document;
      const held = [...talks.values()].find(({ row }) => row.contains(activeElement));
      starred = load(talks);
      paint();
      if (held)
        (held.row.isConnected ? /** @type {HTMLElement} */ (activeElement) : held.star).focus();
    }
  });
  return () => {
    main.onclick = null;
    storage();
  };
};
