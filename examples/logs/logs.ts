// A live tail of a service's log, on stage1/lite. The connection writes the lines in place and
// ticks once per batch (tail.ts); one scheduled subscription paints at most once a frame, however
// many ticks came. The rows are a fixed pool, as many as the box has room for: as the window
// (window.ts) moves over the lines, the same rows show other ones.
//
// Read next: tail.ts, window.ts, and fake.ts (the fake service).
//
//   const unmount = Logs(main, createTail(2000, connect), requestAnimationFrame, signal(24));

import {
  clone,
  collect,
  create,
  dispose,
  h,
  list,
  type ReadonlySignal,
  scheduledSub,
  type Scheduler,
  set,
  signal,
  sub,
  text,
} from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };
import { type Level, LEVELS } from "./fake.ts";
import type { Instance, Tail } from "./tail.ts";
import { LogWindow, ROW } from "./window.ts";

// The focus goes to the log, never to a row, which shows another line as the window moves. Only the
// connection's status is a live region: lines read out would drown everything else
const meta = compile(`
  <div class=logs>
    <p role=status>@status</p>
    <form @form>
      <label><input name=live type=checkbox checked autocomplete=off> Live</label>
      <fieldset>
        <legend>Levels, with the lines held</legend>
        <span><label><input name=level value=debug type=checkbox checked autocomplete=off> Debug</label><span class=count>@debug</span></span>
        <span><label><input name=level value=info type=checkbox checked autocomplete=off> Info</label><span class=count>@info</span></span>
        <span><label><input name=level value=warn type=checkbox checked autocomplete=off> Warn</label><span class=count>@warn</span></span>
        <span><label><input name=level value=error type=checkbox checked autocomplete=off> Error</label><span class=count>@error</span></span>
      </fieldset>
      <fieldset>
        <legend>Instances</legend>
        <span @roster class=roster></span>
      </fieldset>
    </form>
    <p @empty hidden></p>
    <div @log class=log tabindex=0 role=region aria-label="Log lines">
      <div @track class=track><div @slice class=lines></div></div>
    </div>
    <button @more type=button hidden></button>
  </div>
`);
// autocomplete=off: going Back, a browser refills the controls a script made, with no event
const toggleView = h(
  compile(`<label><input name=instance type=checkbox checked autocomplete=off></label>`).html,
);

const number = new Intl.NumberFormat("en-US");

/** Writes `value` only if it differs: an equal write still costs a style and layout pass. */
const write = (node: Node, value: string): void => {
  if (node.textContent !== value) node.textContent = value;
};

/** Mounts the log of `tail` in `parent`, `rows` high and painted at `frame`s. Returns its unmount. */
export const Logs = (
  parent: Element,
  tail: Tail,
  frame: Scheduler,
  rows: ReadonlySignal<number>,
): (() => void) => {
  const root = parent.appendChild(h(meta.html));
  const refs = collect(root, meta.p);
  const status = refs[meta.ref.status];
  const empty = refs[meta.ref.empty];
  const log = refs[meta.ref.log];
  const track = refs[meta.ref.track];
  const slice = refs[meta.ref.slice];
  const more = refs[meta.ref.more];
  const counts: Record<Level, Text> = {
    debug: refs[meta.ref.debug],
    info: refs[meta.ref.info],
    warn: refs[meta.ref.warn],
    error: refs[meta.ref.error],
  };
  const pool: HTMLDivElement[] = [];
  const lines: Text[] = [];

  const view = new LogWindow(tail, rows.v);
  // The box's scrollTop, as last read or written
  let scrolled = 0;

  const paint = (): void => {
    view.update();
    const { first, following, fresh, scrollTop, shown } = view;
    for (let index = 0; index < pool.length; index++) {
      const slot = view.slot(index);
      write(lines[index], slot === -1 ? "" : tail.texts[slot]);
      const level = slot === -1 ? "" : tail.levels[slot];
      if (pool[index].className !== level) pool[index].className = level;
    }
    track.style.height = `${shown * ROW}px`;
    slice.style.transform = `translateY(${first * ROW}px)`;
    if (scrolled !== scrollTop) {
      scrolled = scrollTop;
      log.scrollTop = scrollTop;
    }
    for (const level of LEVELS) write(counts[level], number.format(tail.counts.get(level)!));
    empty.hidden = shown !== 0;
    if (shown === 0) {
      write(empty, tail.written === 0 ? "No lines yet." : "The filters hide every line.");
    }
    more.hidden = following;
    if (!following) write(more, `${number.format(fresh)} new line${fresh === 1 ? "" : "s"}`);
    else if (document.activeElement === more) log.focus();
  };

  // What this view shows changed. Followed before the paint is: this first call asks no frame
  const changed = signal(0);
  const ask = (): void => {
    // oxlint-disable-next-line no-bitwise
    set(changed, (changed.v + 1) & 0x3fffffff);
  };
  const sizing = sub(rows, (fitting) => {
    view.rows = fitting;
    log.style.height = `${fitting * ROW}px`;
    // One more than fit: scrolled to the middle of a row, the window shows parts of fitting + 1
    while (pool.length <= fitting) {
      const row = slice.appendChild(create("div"));
      lines.push(row.appendChild(text("")));
      pool.push(row);
    }
    while (pool.length > fitting + 1) {
      pool.pop()!.remove();
      lines.pop();
    }
    ask();
  });
  const forwarding = sub(tail.tick, ask);
  const painting = scheduledSub(changed, paint, frame);
  const showing = sub(tail.connected, (on) => {
    status.nodeValue = on ? "Connected" : "Disconnected";
  });
  const listing = sub(
    tail.roster,
    list(refs[meta.ref.roster], "name", (instance: Instance) => {
      const label = clone(toggleView);
      (label.firstChild as HTMLInputElement).value = instance.name;
      label.append(instance.name);
      return label;
    }),
  );
  let release: (() => void) | undefined = tail.follow();

  refs[meta.ref.form].onchange = (event) => {
    const box = event.target as HTMLInputElement;
    if (box.name === "live") {
      if (box.checked) release = tail.follow();
      else {
        release!();
        release = undefined;
      }
      return;
    }
    const hidden = box.name === "level" ? view.hiddenLevels : view.hiddenInstances;
    if (box.checked) hidden.delete(box.value);
    else hidden.add(box.value);
    ask();
  };
  log.onscroll = () => {
    // Safari's bounce past the top reports one below 0
    scrolled = Math.max(0, log.scrollTop);
    if (view.scroll(scrolled)) ask();
  };
  const follow = (): void => {
    view.following = true;
    ask();
  };
  log.onkeydown = (event) => {
    // At once: the paints that keep a scrolled-up window on its lines cut a smooth scroll short
    if (event.key === "End") {
      event.preventDefault();
      follow();
    }
  };
  more.onclick = () => {
    log.focus(); // before the paint hides this button
    follow();
  };

  return () => {
    dispose(sizing);
    dispose(forwarding);
    dispose(painting);
    dispose(showing);
    dispose(listing);
    release?.();
    root.remove();
  };
};
