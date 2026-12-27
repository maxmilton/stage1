// Start with `count` and `step` in Counter. An effect updates the displayed number. A second
// effect controls whether you can count down, and a third keeps the step selector and labels
// in sync. The scope owns this work and removes the counter when you dispose it.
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
    // `compile` records the paths to markers such as `@count`. `collect` follows them once.
    const refs = collect(root, meta.p);
    const out = refs[meta.ref.count];
    const down = refs[meta.ref.down];
    const up = refs[meta.ref.up];
    const select = refs[meta.ref.step];

    const count = signal(0);
    const step = signal(1);
    // `get` tracks both inputs. Going from 1 to 2 with a step of 1 keeps the answer true,
    // so the effect that sets aria-disabled can skip that update.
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
      // Writes take effect now, but effect delivery waits until both reset values are stored.
      batch(() => {
        set(count, 0);
        set(step, 1);
      });
    };

    return () => {
      root.remove();
    };
  });
