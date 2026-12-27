// On stage1/semilite the counter derives one answer from two signals. The button's effect
// observes that answer, so it can skip updates even as the count changes. The effects read only
// this counter's private signals. If one followed a longer-lived signal, the unmount function
// would also need to dispose it.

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
  // `compile` records the paths to markers such as `@count`. `collect` follows them once.
  const refs = collect(root, meta.p);
  const out = refs[meta.ref.count];
  const down = refs[meta.ref.down];
  const up = refs[meta.ref.up];
  const select = refs[meta.ref.step];

  const count = signal(0);
  const step = signal(1);
  // The computed tracks both reads. Only a change in its answer makes the button effect run again.
  const canGoDown = computed(() => get(count) >= get(step));

  effect(() => {
    out.nodeValue = String(get(count));
  });
  effect(() => {
    // Keep keyboard focus on the button. Its click handler enforces the same limit.
    down.setAttribute("aria-disabled", String(!get(canGoDown)));
  });
  effect(() => {
    const by = get(step);
    down.textContent = `−${by}`;
    up.textContent = `+${by}`;
    select.value = String(by);
  });

  // The click handler only needs a snapshot. Read the current values with `.v` and
  // let `set` notify the code that displays the new count.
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
    // Both signals update now. Their effects run at the batch boundary after both writes.
    batch(() => {
      set(count, 0);
      set(step, 1);
    });
  };

  return () => {
    root.remove();
  };
};
