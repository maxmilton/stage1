// A counter with a step, on stage1/lite, which has subscriptions only. A subscription follows one
// signal, and "can it go down?" reads two, so both subscriptions call paintDown. Nothing here
// outlives the counter, so unmounting only removes the DOM.

import { batch, collect, h, set, signal, sub } from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };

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

  const paintDown = (): void => {
    // Not `disabled`: a browser moves the focus off a button disabled under it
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
    // When both change, paintDown runs twice. Both calls see the reset count and step.
    batch(() => {
      set(count, 0);
      set(step, 1);
    });
  };

  return () => {
    root.remove();
  };
};
