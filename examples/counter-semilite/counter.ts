// A counter with a step, on stage1/semilite: computeds and effects, without owners. An effect lives
// until it is disposed. These read only the counter's own signals, so they go with it, and
// unmounting only removes the DOM; one that read a longer-lived signal would need disposing here.

import { compile } from "stage1/macro" with { type: "macro" };
import { batch, collect, computed, effect, get, h, set, signal } from "stage1/semilite";

const meta = compile(`
  <section class=counter>
    <div class=tally>
      <button @down type=button></button>
      <output aria-live=polite>@count</output>
      <button @up type=button></button>
    </div>
    <label>
      Step <select @step><option>1</option><option>5</option><option>10</option></select>
    </label>
    <button @reset type=button>Reset</button>
  </section>
`);

/** Mounts a counter in `parent` and returns its unmount. */
export const Counter = (parent: Element): (() => void) => {
  const root = parent.appendChild(h(meta.html));
  const refs = collect(root, meta.p);
  const out = refs[meta.ref.count];
  const down = refs[meta.ref.down];
  const up = refs[meta.ref.up];
  const select = refs[meta.ref.step];

  const count = signal(0);
  const step = signal(1);
  // Read by one effect, which then repaints only when the answer flips, not on every count
  const canGoDown = computed(() => get(count) >= get(step));

  effect(() => {
    out.nodeValue = String(get(count));
  });
  effect(() => {
    // Not `disabled`: a browser moves the focus off a button disabled under it
    down.setAttribute("aria-disabled", String(!get(canGoDown)));
  });
  effect(() => {
    const by = get(step);
    down.textContent = `−${by}`;
    up.textContent = `+${by}`;
    select.value = String(by);
  });

  up.onclick = () => {
    set(count, count.v + step.v);
  };
  down.onclick = () => {
    if (get(canGoDown)) set(count, count.v - step.v);
  };
  select.onchange = () => {
    set(step, Number(select.value));
  };
  refs[meta.ref.reset].onclick = () => {
    // One delivery boundary: nothing repaints between the two writes
    batch(() => {
      set(count, 0);
      set(step, 1);
    });
  };

  return () => {
    root.remove();
  };
};
