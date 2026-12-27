// On stage1/ultralite each signal can have one subscription. The callback runs immediately
// when you subscribe and whenever the value changes. Follow Reset below to see why the first
// callback sees the new count and the old step.

import { compile } from "stage1/macro" with { type: "macro" };
import { collect, h, set, signal, sub } from "stage1/ultralite";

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

  const paintDown = (): void => {
    // Keep keyboard focus on the button. Its click handler enforces the same limit.
    down.setAttribute("aria-disabled", String(count.v < step.v));
  };
  sub(count, (value) => {
    out.nodeValue = String(value);
    paintDown();
  });
  sub(step, (by) => {
    down.textContent = `−${by}`;
    up.textContent = `+${by}`;
    select.value = String(by);
    paintDown();
  });

  // The click handler only needs a snapshot. Read the current values with `.v` and
  // let `set` notify the code that displays the new count.
  up.onclick = () => {
    set(count, count.v + step.v);
  };
  down.onclick = () => {
    if (count.v >= step.v) set(count, count.v - step.v);
  };
  select.onchange = () => {
    set(step, Number(select.value));
  };
  refs[meta.ref.reset].onclick = () => {
    // Ultralite has no batch. Each signal that changes calls its subscriber immediately.
    set(count, 0);
    set(step, 1);
  };

  return () => {
    root.remove();
  };
};
