// A counter with a step, on stage1. Two signals hold its state, a computed derives from both whether
// it can go down, and each effect shows what it reads, again whenever that changes. Disposing the
// counter's scope disposes them all. The same page is on the smaller tiers too: counter-semilite,
// counter-lite, and counter-ultralite.
//
//   const counter = Counter(document.body);
//   dispose(counter); // ends its effects and removes it

import { batch, collect, computed, effect, get, h, type Scope, scope, set, signal } from "stage1";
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

export const Counter = (parent: Element): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const out = refs[meta.ref.count];
    const down = refs[meta.ref.down];
    const up = refs[meta.ref.up];
    const select = refs[meta.ref.step];

    const count = signal(0);
    const step = signal(1);
    // The effect that reads this runs again only when the answer flips, not at every count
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
  });
