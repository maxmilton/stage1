// The draft belongs to this delivery's scope and changes no stock. Its preview recomputes from the
// draft and the room's current levels. Receive commits the lines. Cancel disposes the draft scope.
// Product lookup waits for typing to pause, and the task cancels an obsolete lookup when the code
// changes.
//
//   const delivery = Delivery(main, room, lookup, (verdicts) => {
//     dispose(delivery); // received, or undefined: cancelled
//   });

import {
  abortable,
  clone,
  collect,
  computed,
  effect,
  get,
  h,
  IDLE,
  list,
  type Scope,
  scope,
  set,
  signal,
  sub,
  task,
  type TaskState,
  TaskStatus,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Line, StockRoom, Verdict } from "./stock.ts";

/** The name of the product `code` names in the catalogue, or undefined for none. */
export type Lookup = (code: string, abort: AbortSignal) => Promise<string | undefined>;

/** How long typing must pause before a code is looked up, in milliseconds. */
export const PAUSE = 300;

// One draft per page: the field's description is found by its id. autocomplete=off on the code: a
// browser restoring it on Back sends no input event (the quantity is read at submit)
const meta = compile(`
  <div class=draft>
    <form @form aria-label="New line">
      <label>Code <input @code required pattern=".*\\S.*" autocomplete=off autocapitalize=characters spellcheck=false aria-describedby=found></label>
      <label>Quantity <input @quantity type=number min=1 required></label>
      <button>Add line</button>
    </form>
    <p id=found role=status>@found</p>
    <table @table aria-label=Lines hidden>
      <thead><tr><th scope=col>Code</th><th scope=col>Product</th><th scope=col>Quantity</th><th scope=col>Check</th><td></td></tr></thead>
      <tbody @lines></tbody>
    </table>
    <p role=status>@summary</p>
    <p><button @receive type=button>Receive</button><button @cancel type=button>Cancel</button></p>
  </div>
`);
const lineMeta = compile(`
  <tr>
    <th @code scope=row></th><td @name></td><td @quantity></td><td>@verdict</td>
    <td><button @remove type=button>Remove</button></td>
  </tr>
`);
const view = h(meta.html);
const lineView = h(lineMeta.html);

type Row = HTMLTableRowElement & { item: Verdict; verdict: Text };

const NONE: readonly never[] = [];

/** Writes `text` into `node` unless it holds it: a status would say it again. */
const write = (node: Text, text: string): void => {
  if (node.nodeValue !== text) node.nodeValue = text;
};

export const lines = (count: number): string => `${count} ${count === 1 ? "line" : "lines"}`;

/** What a lookup says of the code typed. */
const says = (state: TaskState<string | undefined>): string => {
  if (state.status === TaskStatus.Idle) return "";
  if (state.status === TaskStatus.Pending) return "Looking up…";
  if (state.status === TaskStatus.Ready) return state.value ?? "No product has this code.";
  const { error } = state;
  return `Could not look up this code: ${error instanceof Error ? error.message : String(error)}`;
};

/** Resolves once typing has paused; never, once `abort` aborts first: then nothing is asked. */
const pause = (abort: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, PAUSE);
    abort.addEventListener("abort", () => {
      clearTimeout(timer);
    });
  });

const paint = (tr: Row, item: Verdict): void => {
  tr.item = item;
  tr.className = item.refusal === "" ? "" : "refused";
  write(tr.verdict, item.refusal === "" ? "To receive" : `Refused: ${item.refusal}`);
};

/**
 * A delivery's draft in `parent`. Receive hands its lines to `room`, then calls `end` with the
 * verdicts; Cancel calls it with none.
 */
export const Delivery = (
  parent: Element,
  room: StockRoom,
  lookup: Lookup,
  end: (verdicts?: readonly Verdict[]) => void,
): Scope =>
  scope(() => {
    const root = parent.appendChild(clone(view));
    const refs = collect(root, meta.p);
    const form = refs[meta.ref.form];
    const codeField = refs[meta.ref.code];
    const found = refs[meta.ref.found];
    const table = refs[meta.ref.table];
    const summary = refs[meta.ref.summary];
    const receive = refs[meta.ref.receive];

    // The draft: the code being typed, and the lines added
    const code = signal("");
    const added = signal<readonly Line[]>(NONE);
    let ids = 0;
    // A preview follows the stock levels as well as this draft, so a stock change rechecks it
    const preview = computed(() => room.check(get(added)));

    // Each run reads the code. Changing it ends the previous run and cancels its delay or request.
    const named = task(() => {
      const typed = get(code);
      return typed === ""
        ? IDLE
        : abortable(async (abort) => {
            await pause(abort);
            return lookup(typed, abort);
          });
    });
    sub(named, (state) => {
      write(found, says(state));
    });

    sub(
      preview,
      list(
        refs[meta.ref.lines],
        "id",
        (item: Verdict): Row => {
          const tr = clone(lineView) as Row;
          const cells = collect(tr, lineMeta.p);
          cells[lineMeta.ref.code].textContent = item.code;
          cells[lineMeta.ref.name].textContent = room.product(item.code)?.name ?? "";
          cells[lineMeta.ref.quantity].textContent = String(item.quantity);
          cells[lineMeta.ref.remove].setAttribute(
            "aria-label",
            `Remove ${item.code} × ${item.quantity}`,
          );
          tr.verdict = cells[lineMeta.ref.verdict];
          paint(tr, item);
          return tr;
        },
        paint,
      ),
    );
    effect(() => {
      const verdicts = get(preview);
      let refused = 0;
      for (const { refusal } of verdicts) if (refusal !== "") refused++;
      table.hidden = verdicts.length === 0;
      receive.setAttribute("aria-disabled", String(verdicts.length === 0));
      write(
        summary,
        verdicts.length === 0
          ? "No lines yet."
          : `${lines(verdicts.length - refused)} to receive, ${refused} refused.`,
      );
    });

    const read = (): string => codeField.value.trim().toUpperCase();
    codeField.oninput = () => {
      set(code, read());
    };
    // The browser has judged both fields: a code, and a whole quantity above 0
    form.onsubmit = (event) => {
      event.preventDefault();
      set(added, [
        ...added.v,
        { id: ++ids, code: read(), quantity: refs[meta.ref.quantity].valueAsNumber },
      ]);
      form.reset();
      set(code, "");
      codeField.focus();
    };
    // The row that goes hands the focus to the next row's Remove, else the previous row's, else the
    // code field
    refs[meta.ref.lines].onclick = (event) => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const tr = button.closest("tr") as Row;
      const near = (tr.nextElementSibling ?? tr.previousElementSibling)?.querySelector("button");
      set(
        added,
        added.v.filter(({ id }) => id !== tr.item.id),
      );
      (near ?? codeField).focus();
    };
    receive.onclick = () => {
      if (added.v.length > 0) end(room.receive(added.v));
    };
    refs[meta.ref.cancel].onclick = () => {
      end();
    };

    return () => {
      root.remove();
    };
  });
