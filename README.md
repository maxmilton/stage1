[![CI status](https://badgen.net/github/checks/maxmilton/stage1?label=ci)](https://github.com/maxmilton/stage1/actions)
[![Coverage %](https://qlty.sh/badges/71ce5b0f-6642-4ea1-9e5a-e558bc1f6169/test_coverage.svg)](https://qlty.sh/gh/maxmilton/projects/stage1)
[![NPM version](https://badgen.net/npm/v/stage1)](https://www.npmjs.com/package/stage1)
[![Licence](https://badgen.net/github/license/maxmilton/stage1)](LICENSE)

[![Minified size](https://badgen.net/bundlephobia/minzip/stage1)](https://bundlephobia.com/package/stage1)
![Dependency count](https://badgen.net/bundlephobia/dependency-count/stage1)

![Status](https://badgen.net/badge/status/alpha/blue)

# stage1

Tiny, fast, composable primitives. Build your own web framework.

- zero runtime dependencies

## Signals and lists

An app imports its signals from one of four tiers, each with its own core:

<!-- prettier-ignore -->
| import | available functions | for |
| --- | --- | --- |
| `stage1` | `signal`, `computed`, `get`, `set`, `effect`, `scope`, `sub`, `defer`, `dispose`, `batch`, `untracked`, `trigger`, `owner`, `ownerOf`, `within`, `context`, `provide`, `inject`, `scheduledEffect`, `scheduledSub`, `when`, `transaction`, `transact`, `task`, `abortable`, `reloadable`, `leaseScope` | apps with computeds, effects and owners |
| `stage1/semilite` | `signal`, `computed`, `get`, `set`, `effect`, `sub`, `dispose`, `batch`, `untracked`, `trigger`, `scheduledEffect`, `scheduledSub`, `transaction` | apps with computeds and effects, no owners (as in preact signals or alien-signals) |
| `stage1/lite` | `signal`, `get`, `set`, `sub`, `dispose`, `batch`, `trigger`, `scheduledSub`, `transaction` | small apps: subscriptions, no owners |
| `stage1/ultralite` | `signal`, `get`, `set`, `sub`, `dispose` | the smallest apps: one subscription per signal, no owners, no batch |

All four export `list`, `lease`, and `listen`. Wire `list` with the tier's `sub()` (see "Shared resources" for `lease` and "Events" for `listen`). Below, "the lite tiers" are `stage1/semilite`, `stage1/lite`, and `stage1/ultralite` (see "The lite tiers").

The [signal semantics](docs/signal-semantics.md) define the public guarantees, supported-use boundaries and tier differences. The [signal design notes](docs/signal-design.md) separate implementation invariants, known limitations, proposed changes and testing policy. This README keeps the usage guidance and recipes; source comments explain the current implementation. See the [glossary](docs/GLOSSARY.md) for shared terminology and [code conventions](docs/conventions.md) for contributing.

The [examples](examples/README.md) show how to apply stage1 to tasks such as rendering a list, cancelling a search and sharing a connection. Each runs on its own.

```ts
import { list, set, signal, sub } from "stage1"; // or a lite tier: the same code

interface Item {
  readonly id: number;
  readonly label: string;
}

const items = signal<readonly Item[]>([]);
const tbody = document.createElement("tbody");

const rows = list(
  tbody,
  "id",
  (item: Item) => {
    const tr = document.createElement("tr");
    tr.textContent = item.label;
    return tr;
  },
  (tr, item) => {
    tr.textContent = item.label;
  },
);
sub(items, rows);

set(items, [
  { id: 1, label: "one" },
  { id: 2, label: "two" },
]);
```

- `list(parent, key, create, update?, drop?)` returns the rows function, `(items) => void`. Called with items, it keeps one row per item in `parent`, matched by `item[key]`, and preserves the row for each surviving item key. Keys must be unique: with a duplicate, the lite tiers' list leaves a row in the page that it never drops. The full tier minimizes DOM moves. All three lite tiers use a smaller forward pass that can move more rows when keys change order. `create` gets only the item. `update` runs on a kept row whose item is a new object; `drop` runs on each row the list removes, clears or replaces, while the row is still in the DOM. Selecting a row is the app's (see "Selecting a row").
- Use a parent dedicated to the list: building the rows can clear its children. On `stage1` a connected parent also leaves the document while its rows are first built or all replaced, so it loses its own focus and scroll position: put `tabindex` and `overflow` on an element around it.
- Pass the handle returned by `sub`, or its owner, to `dispose` to stop following the signal. The rows stay in the DOM.
- `batch(fn)` (`stage1`, `stage1/semilite` and `stage1/lite`) returns what `fn` returns: `const sum = batch(() => { set(a, 1); set(b, 2); return get(a) + get(b); })`. When its end delivers its writes and a callback throws there, that error reaches the caller instead (if `fn` threw too, which error wins is unspecified). Only an outermost batch's end delivers, and only outside every callback and effect: elsewhere `batch` returns first, and the error reaches what delivers the writes later.
- An endless write loop (effects or subscriptions that write each other's sources with no end condition) hangs a `stage1` production build, and a development build throws once one flush made a million runs (so a legitimate flush that large throws too). The lite tiers' loops are in "The lite tiers".
- A list callback must not throw. Development builds diagnose the error and restore a connected parent detached for rebuilding; production may leave it detached. The list itself is not recoverable.
- The lite tiers have no owners: a subscription lives until it is disposed. Writing a list's items while it reconciles (from `create`, `update` or `drop`) reconciles again after it when a `stage1`, `stage1/semilite` or `stage1/lite` subscription runs the rows function. When the write is delivered at once, on `stage1/ultralite` or when the rows function was called outside every callback and batch, it is unsupported: a development build throws (see "The lite tiers").
- Development builds throw when an operation is given something that is not its tier's: a plain value, `undefined`, or another tier's signal or handle; on `stage1` and `stage1/semilite` also a computed to `set` or `trigger` and a signal to `dispose`, and on `stage1/lite` any signal to `dispose`. `stage1` tells its nodes by class, so it also rejects those of another copy of the module (a second install, another realm); the lite tiers tell their signals by shape, so another copy's pass. Production builds drop the checks.
- A development build is one whose `process.env.NODE_ENV` isn't `"production"`. Since Bun 1.5, `bun build` and `Bun.build` make production builds whatever your `NODE_ENV` says: pass `--development` (or `development: true`) to get the checks. HTML imports served by `Bun.serve` need `bun --hot` or `development: true`. With other bundlers, the value they give `process.env.NODE_ENV` decides.

### Selecting a row

The list does not track selection: the app already holds what it needs, so a list that never selects pays nothing for it. Two compositions cover most apps, and neither registers anything per row.

**By node.** A click hands its handler the row, so marking it takes two writes and one reference (js-framework-benchmark's "select row"):

```ts
let lit: HTMLTableRowElement | undefined;
tbody.addEventListener("click", (event) => {
  const tr = (event.target as Element).closest("tr");
  if (!tr || tr === lit) return;
  if (lit) lit.className = "";
  (lit = tr).className = "danger";
});
```

A removed row stays referenced until the next selection unmarks it, out of the DOM. The selection is a row, not a key: a row the list makes later is never marked.

**By key.** When the selection is state (written by a click, the keyboard, the URL), a subscription follows it. A row made for the key shown starts marked; otherwise the key's row is found by scanning the items the rows show, row `i` being child `i` of a parent that holds only the rows:

```ts
let id: number | undefined; // the key shown: not selected.v, see below
let lit: HTMLTableRowElement | undefined;
let shown: readonly Item[] = []; // the items the rows show: not items.v
const paint = (tr: HTMLTableRowElement, on: boolean): void => {
  tr.className = on ? "danger" : "";
};
const rows = list(
  tbody,
  "id",
  (item: Item) => {
    const tr = createRow(item);
    if (item.id === id) paint((lit = tr), true);
    return tr;
  },
  updateRow,
);
sub(items, (next) => {
  rows(next);
  shown = next;
  if (lit && !lit.parentNode) lit = undefined; // removed: let it go
});
sub(selected, (next) => {
  id = next;
  const shownItems = shown; // locals: cheaper per item in interpreters and baseline JITs
  const { length } = shownItems;
  let i = 0;
  while (i < length && shownItems[i].id !== next) i++;
  const tr = tbody.children[i] as HTMLTableRowElement | undefined; // undefined past the last row
  if (tr === lit) return;
  if (lit) paint(lit, false);
  lit = tr;
  if (tr) paint(tr, true);
});
```

- It keeps its own copies of the key and the items because a batch that writes both signals may run either subscription first: `lit` stays the row for `id`, and the scan matches the rows in the DOM.
- A selection change scans the items: O(n), about 1 µs per thousand rows in Chromium's optimising tiers and 12 µs without a JIT, against nothing per row created or removed. To select often in a large list, keep a `Map` from key to row instead (`set` in `create`, `delete` in `drop`): every row created and removed then pays for it.
- Use stable keys other than `NaN`: the selection recipe compares keys with `===`, while reconciliation also uses `Map`. Several selections over one list (selected, focused) are independent subscriptions.
- On `stage1/ultralite`, a write to the selection from a list callback runs its subscription inside the reconcile, against rows that are half done: unsupported.

Examples: [`examples/typeahead`](examples/typeahead/typeahead.ts) selects by node (the active option), [`examples/inbox`](examples/inbox/inbox.ts) by key, and [`examples/market`](examples/market/watchlist.ts) by key with such a `Map`.

### Signal types

In `stage1` and `stage1/semilite`, use `Source<T>` for a value you only read with `get` or observe
with `sub` or `scheduledSub`. It accepts a signal or a computed. For example, the
[market chart](examples/market/chart.ts) follows a `Source<Quote>` regardless of how the page
selects the quote. Use `ReadonlySignal<T>` when you also need an untracked read through `.v`.

`Signal<T>` is writable through `set` and invariant in `T`: create a signal with the full value
type you intend to write, such as `signal<"idle" | "ready">("idle")`. A narrower signal cannot be
widened to a writable alias. `ReadonlySignal<T>` is a covariant, type-only view of the same signal;
read it with `.v`, `get`, `sub` or `scheduledSub` where available, but not `set` or `trigger`.

```ts
import { get, type ReadonlySignal, set, signal } from "stage1";

const status = signal<"idle" | "ready">("idle");
const view: ReadonlySignal<string> = status;
set(status, "ready");
get(view);
```

Use `ReadonlySignal<unknown>` for heterogeneous read-only collections and `AnySignal<T, W>` for
heterogeneous collections of writable signals. `T` bounds the values that can be read (default
`unknown`); `W` specifies the values that every signal in the collection accepts (default
`never`). Both `set` and a transaction's `set` accept any writable signal whose write type
permits the replacement value. With the default `W`, there is no known safe replacement value,
but `trigger` is still available in `stage1`, `stage1/semilite`, and `stage1/lite`.

```ts
import { type AnySignal, set, signal } from "stage1";

const a = signal<"a" | "b">("a");
const b = signal<"b" | "c">("c");
const signals: AnySignal<string, "b">[] = [a, b];

for (const s of signals) set(s, "b");
```

When writing a union of differently typed signals directly, specify a common write type explicitly
(e.g. `set<"b">(source, "b")`), or narrow the union. These views do not freeze objects or restrict
access at runtime.

The [pixel editor](examples/pixels/editor.ts) exposes its image as `AnySignal<Uint8Array>`. A tool
can edit the pixels in place and call `trigger`, but it cannot replace the buffer with `set`.
The [name check](examples/sign-up/check.ts) takes an `AnySignal<unknown, Answer>` so it can publish
an answer even when the caller's signal also holds `undefined`.

In `stage1` and `stage1/semilite`, a union mixing signals and computeds of different value types
may need an explicit value type for `get`, `sub` or `scheduledSub`, e.g.
`get<number | string>(source)`.
The APIs keep a single value type parameter rather than separate inference overloads.

### Computed values (`stage1`, `stage1/semilite`)

A `Computed<T>` is an opaque handle, covariant in its outcome type.

`computed(fn)` evaluates on first demand and caches the outcome, including object identity and thrown errors. A subscriber whose observations still match skips delivery. Compare the computed's result with what each subscriber read. Even when two consecutive results are equal, a subscriber can have an [older observation](docs/signal-design.md#equality-at-a-computed-boundary). Keep getters free of side effects. Writes, lifetime changes, ambient owner or context access and creating owned reactive nodes inside a getter are unsupported. Full and semilite share [these rules](docs/signal-semantics.md#comp-01).

An untracked input (`signal.v`, or a read inside `untracked`) is a snapshot taken when the getter evaluates. Changing it alone does not refresh the memo. An invalid computed may also evaluate while a subscriber validates its previously read dependencies, before that subscriber's body runs. Permitted validation orders can therefore take different snapshots; see the [hide/change/show example](docs/signal-design.md#validation-demand-decisions). Use a plain function when each call should take a fresh snapshot, or track the input when its changes should invalidate the computed. Neither tracking nor ownership propagates across an `await`.

The first read of a long chain nests one getter per link and can exhaust the stack. Read a very deep chain from its start first. Full validates established chains iteratively. Semilite can recurse during validation. Reading a disposed computed is unsupported in both tiers.

### Owners (`stage1`)

An effect, subscription or scope owns the effects, subscriptions, computeds, scopes and `defer` cleanups its run creates; disposing it disposes them, newest first. An effect also disposes them before each re-run; a subscription keeps them across calls. `scope(fn)` runs `fn` once, untracked, as an owner, and does not batch: at top level a write in `fn` runs the effects it reaches before `set` returns (`scope(() => batch(() => …))` runs them once, after the body). A scope made where nothing owns it is a root: keep it and dispose it.

Cleanup reads are untracked. A cleanup runs under the rerunning effect during that effect's teardown, or under the caller's owner during explicit disposal. A thrown error does not interrupt teardown. Development logs it. Production queues a microtask to call `reportError` where available, so global error handlers run after teardown. `dispose` can still throw when cleanup writes cause a notification that throws during delivery. Disposing a runner does not interrupt its JavaScript body already in progress. See [LIFE-01](docs/signal-semantics.md#life-01) for the lifecycle boundary and the [known limitations](docs/signal-design.md#known-limitations-and-proposed-changes) for creation after an owner dies during `within`.

To dispose a root with `using` (`using app = scope(() => …)`: disposed when the block ends), run the init code in [`examples/disposable/disposable.ts`](examples/disposable/disposable.ts) (tested, not exported; copy it) once at startup. It sets `Symbol.dispose` once on the prototype every node shares, so it costs nothing per node; a property on each node would change its shape and slow the core. Its `declare module "stage1"` augmentation makes `Effect`, `Scope` and `Computed` extend `Disposable`, in the whole TypeScript program that includes it.

Code that runs later (an event handler, a timer, a promise callback) runs with no owner, so a scope made there is a root. To make it the component's, keep `const parent = owner()` while the component's body runs and create inside `within(parent, fn)` later:

```ts
import { defer, listen, owner, scope, within } from "stage1";

scope(() => {
  const parent = owner()!;
  const onClick = () => {
    within(parent, () => {
      scope(() => mountDialog());
    });
  };
  defer(listen(button, "click", onClick));
});
```

`within(handle, fn)` runs `fn` untracked as the code of the owner identified by `handle`, and returns what it returns: what `fn` creates belongs to that owner and goes when it is disposed (an effect disposes it before its next run). Like a scope's body, it does not batch. On a disposed owner it does not call `fn` and returns `undefined`, so a callback that arrives after its component was disposed does nothing. Only `fn`'s synchronous part runs as the owner: after an `await`, nothing owns. Keep `owner()` rather than the component's own handle (`const root = scope(() => … within(root, …))`): a handler that runs during the body (a synchronous `click()` or `focus()`) would find `root` not yet assigned.

Rows own nothing: what `create` makes belongs to the subscription that calls the rows function and lives until that subscription is disposed (a development build warns once when the `create` of a list without `drop` calls `effect`, `sub` (or their scheduled variants), `computed` or `defer` outside a scope). A row opts in through `drop`:

```ts
import { dispose, type Effect, effect, get, list, signal, sub } from "stage1";

type Row = HTMLTableRowElement & { fx: Effect };

const theme = signal("light");
const items = signal<readonly { readonly id: number; readonly label: string }[]>([]);

const rows = list(
  document.createElement("tbody"),
  "id",
  (item: { readonly id: number; readonly label: string }): Row => {
    const tr = document.createElement("tr") as Row;
    tr.textContent = item.label;
    tr.fx = effect(() => {
      tr.className = get(theme);
    });
    return tr;
  },
  undefined,
  (tr) => {
    dispose(tr.fx);
  },
);
sub(items, rows);
```

A row that owns several things makes them in a scope of its own, `tr.s = scope(() => { … })`, and `drop` disposes `tr.s` (without that `drop` the scope lives until the subscription is disposed, and nothing warns). Make row effects in `create`: what `update` makes belongs to the subscription. Wire the rows with `sub(items, rows)`, never `effect(() => rows(get(items)))`: an effect disposes what it owns before it runs again, so each change of the items would dispose the scope of every row it keeps. On clear and replace the list calls `rows.forEach(drop)`, so write `drop` to use only its first parameter.

### Context (`stage1`)

`provide(key, value)` registers a value on the current owner; `inject(key)` returns the value of the nearest owner, from the current one up, that registered one for that key, or `undefined`. Use it when the value depends on where code sits in the owner tree, not on who calls it: separate app roots with their own services, nested theme or locale overrides, form-local state, a component library whose parts find a common ancestor without every caller in between passing it on. Otherwise pass an argument or import a module-level value: both are simpler and cost nothing.

```ts
import { context, effect, get, inject, provide, scope, set, type Signal, signal } from "stage1";

const Theme = context<Signal<string>>();

scope(() => {
  const theme = signal("dark");
  provide(Theme, theme);
  scope(() => {
    const t = inject(Theme)!; // resolve once, while the owner is built
    effect(() => {
      document.body.className = get(t);
    });
  });
  set(theme, "light"); // the effect re-runs: a provided signal is an ordinary signal
});
```

- `context<T>()` makes a key: two keys never share values, whatever their `T`. A `Context<T>` is invariant in `T`: the same key is used in `provide` and `inject`. `provide` makes no owner of its own: the value applies to the current owner, what it owns, and code run `within` it; not to its siblings or above it.
- `provide` again on the same owner replaces the value for later `inject` calls (a subscription's later calls do this without adding cleanups). An explicit `undefined` shadows an ancestor's value. The registration goes with the owner: at disposal, and for an effect before each re-run, so a re-run that calls `provide` again gives what it makes the new value. Outside an owner `provide` throws (development builds say so; production builds throw the `WeakMap`'s `TypeError`).
- Not reactive: `inject` reads and subscribes nothing, and a later `provide` does not update earlier `inject` results. To share a value that changes, pass a signal to `provide`, as above, rather than calling `provide` again. Each effect re-run that calls `provide` also costs a cleanup and a `WeakMap` write.
- Resolve once and keep the result: `const s = inject(Service)!; effect(() => use(s));`, not `effect(() => use(inject(Service)!))`.
- Lookup follows owners, never the DOM: a portal sees its owner's values wherever its nodes go. A list's rows see what the subscription running the list sees; a row that calls `provide` for its own values makes a scope for them (as `tr.s` above).
- Code that runs later (an event, a timer, after an `await`) has no owner, so `inject` there returns `undefined`: call `inject` while the component's body runs and keep the value, or keep `owner()` and call `within(parent, () => inject(key))`. A cleanup runs under the owner that disposes it (none, for a `dispose` at top level), not its own: resolve before.
- Call `provide` before making children: a value provided first is still registered while those children's cleanups run (newest first), one provided after them is already gone.
- `inject` and `provide` inside a computed's getter are errors (development builds throw): a computed has no owner of its own, so resolve outside it and read the result inside.
- Cost: nothing when unused (an app that does not import them ships none of it). The first `provide` on an owner adds a cleanup and a small entry; a replace is a lookup and a field write. `inject` does one `WeakMap` lookup per owner it climbs, and owners keep their children newest first with no parent pointer, so climbing from an owner also steps over every sibling made after it. While a tree is built each owner is its owner's newest child, so `inject` during building is cheap. Later, from an old owner with many newer siblings, it is not: `within` the first of 10,000 rows steps over the other 9,999 (tens of microseconds even in optimized code).
- `ownerOf(handle)` returns the owner of a handle from `effect`, `sub`, `scope`, `computed`, `scheduledEffect` or `scheduledSub`, or `undefined` for a root or a disposed node: the same walk, for your own lookups or tooling.
- Context needs `WeakMap` (Chrome 36, Edge 12, Firefox 6, Safari 8).

### Refs

In a `compile` template, `@name` in a tag is a ref to the element, `@name` in place of text is a ref to a `Text` node, and `<!-- @name -->` is a ref to a `Comment` node:

```ts
import { collect, effect, get, h, signal } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };

const count = signal(0);
const meta = compile("<p><output>@count</output><button @up>+1</button></p>");
const root = h(meta.html);
const refs = collect(root, meta.p);

effect(() => {
  refs[meta.ref.count].nodeValue = String(get(count));
});
```

- The types come from the template. Each ref has its node's, here `Text` and `HTMLButtonElement`, and `h(meta.html)` the root's. A duplicate or invalid ref key is an error in your editor.
- Give the refs' types yourself, `compile<{ count: Text }>(…)`, for a ref inside an interpolation typed `string`, and in a template over about 500 elements. The root's then goes to `h`: `h<HTMLParagraphElement>(meta.html)`. An interpolation must be whole: a value, text, or elements with their end tags.
- Bun must know a macro's argument as it builds, so in the template an interpolation can only be a `const` from the same file, with syntax minification on. For any other, call `compile` in a macro of your own: `export const row = (name: string) => compile(…)`.
- If a generic wrapper forwards a template to `compile`, use its checked parameter type to preserve ref validation and inference, e.g. `function row<S extends string>(template: Parameters<typeof compile<object, S>>[0]) { return compile(template) }`.
- Templates collapse all Unicode whitespace in text, not only the ASCII whitespace HTML does. `compile` keeps it in `<pre>`, `<code>`, `<textarea>`, `<script>` and `<style>`. A literal no-break space is collapsed or trimmed like any other, even with `keepSpaces`, so write `&nbsp;` to keep one. `h` in `stage1/standalone` collapses whitespace everywhere, those elements included.
- `RefsOf<typeof meta>` is the type `collect` returns, for an element that keeps its refs: `type Row = HTMLLIElement & { refs: RefsOf<typeof meta> }`.
- Text that changes, in an element you need for nothing else: use a text ref and write its `nodeValue`. The node stays, where `textContent` on the element replaces it at each write.
- Text written once, or in an element you hold a ref to anyway (for a handler, focus, or an attribute): write the element's `textContent`.
- A text ref starts as a single space (empty in `stage1/standalone`), so `:empty` does not match its element until you write `""`.
- Content that comes and goes between siblings: mark its place with a comment ref and put the node after it, `insert(node, refs[meta.ref.slot])`. The comment shows nothing and stays where it is.
- `compile` drops spaces beside tags: `Free from <b>£5</b> on orders` shows as "Free from£5on orders". Write a space that matters as `&#32;`, or pass `{ keepSpaces: true }`, which keeps spaces beside text but not one between two tags.
- Close an element before a tag that would end it: `compile` rejects `<li>a<li>b` and `<p>a<p>b`, which HTML allows. Write `<li>a</li><li>b`: the output drops the end tags it can (see `keepEndTags`).

### Events

A listener on an element the component makes needs no cleanup, as it goes with the element: use `el.onclick = fn`, or `el[ONCLICK] = fn` for [delegated clicks](#delegated-clicks). For a target that outlives the code listening to it (a window, document, media query, or socket), `listen(target, type, handler, options?)` adds the listener and returns its cleanup, for an owner, an effect, or a lease:

```ts
import { defer, effect, get, lease, listen, scope, set, signal } from "stage1";

const open = signal(false);
const width = signal(innerWidth);

scope(() => {
  defer(listen(window, "online", sync)); // until the scope is disposed
  effect(() =>
    get(open) // only while open
      ? listen(document, "keydown", (event) => {
          if (event.key === "Escape") set(open, false);
        })
      : undefined,
  );
});

const acquire = lease(() => listen(window, "resize", () => set(width, innerWidth))); // shared
```

- Write `defer(listen(…))`, not `defer(() => listen(…))`, which adds the listener on disposal.
- It is `addEventListener` and `removeEventListener`, so the same target, type, handler, and capture is one registration, and the first cleanup removes it for every caller: two components that pass the same function go deaf together. Pass each its own closure, or share one listener with `lease`. Call a cleanup once, and do not change `options.capture` after the call.
- The event's type comes from the target and the name; a union of event names gives a union of event types. An explicit event-name type argument must match the name passed to `listen`. For a custom event (or an `EventSource`'s named one), declare it on the handler, `(event: CustomEvent<number>) => …`, or augment the target's map, such as `HTMLElementEventMap`.
- `focus()`, `click()`, and `reportValidity()` call their listeners before they return. Called in an effect, they make it follow every signal those listeners `get`: call them inside `untracked`.

### Delegated clicks

`el[ONCLICK] = fn` is a property, not a listener: one `handleClick` listener on an ancestor calls it. `handleClick` walks up from `event.target` and calls the first `[ONCLICK]` it finds, and only that one (native listeners on the way up still run).

An app normally has one such listener, for the whole page, set once at startup:

```ts
import { handleClick, ONCLICK, scope, set, signal } from "stage1";

declare global {
  interface HTMLElement {
    [ONCLICK]?: (event: Event) => false | void | Promise<void>;
  }
}

document.onclick = handleClick;

const Counter = (container: Element) =>
  scope(() => {
    const count = signal(0);
    const button = document.createElement("button");
    button[ONCLICK] = () => set(count, count.v + 1);
    container.append(button);
    return () => button.remove();
  });
```

**When.** A click costs about the same either way (2–4 µs, nearly all of it the browser's dispatch), so this is about setup. On a desktop Chrome a handler set as `el.onclick` takes 0.1–0.2 µs and about 150 bytes more than one set as `el[ONCLICK]`, and to replace it about 70 ns against 1–2; `handleClick` adds about 45 bytes to the bundle.

- One or two handlers in a component: `el.onclick = fn`. It costs about the same there, needs no `handleClick`, and has native semantics.
- Many handlers, or handlers replaced on elements that stay: `el[ONCLICK] = fn`.
- Many elements with the same handler: one listener on their parent and `closest`, nothing per element (see "Selecting a row").

**Where.** The document, unless the code cannot count on the page's listener: a widget on a page you do not control, a web component, an island. Any ancestor's listener will do, and where a page has none, a component can listen on a root of its own:

| the click root is                                                             | listen with                                                                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| the whole page (the usual case)                                               | `document.onclick = handleClick` (or `listen`, where other code may set its `onclick`)              |
| an element the component makes                                                | `root.onclick = handleClick` (goes with it: no cleanup)                                             |
| an element that outlives the component (server HTML, a host page's container) | `defer(listen(container, "click", handleClick))`                                                    |
| roots that may nest, or share a container                                     | `const clicks = lease(() => listen(document, "click", handleClick))`, and `defer(clicks())` in each |
| a shadow root                                                                 | a listener that checks `shadow.contains(event.target)`, then calls `handleClick(event)`             |

- The lite tiers have no `defer`: keep what `listen` returns and call it when the component goes.
- **A click must meet one `handleClick` in its tree.** Every listener walks from the same `event.target`, so a second one on the way up (a root inside a root, a root in a page that listens on the document, a shadow root around slotted content) calls the same handler again. A development build warns. Two copies of stage1 have two `ONCLICK`s and never meet.
- A shadow tree is a tree of its own: a click in it runs the handler its root's listener finds inside, then the one a listener on the page finds from the host up.
- **`return false`** cancels the default action only where `handleClick` is an `onclick`. Through `listen` or `addEventListener` call `event.preventDefault()`.
- A handler runs with no owner, unbatched. A component's own root is the place to change that for all of its handlers: with `const self = owner()!`, `root.onclick = (event) => within(self, () => handleClick(event))` makes what they create the component's, lets them `inject`, and does nothing once it is disposed. Add `batch` or `try` the same way.
- The walk ends at the element listened on (its own `[ONCLICK]` included): a root never runs a handler above it. Call `handleClick` while the event is being dispatched (a wrapper may, `async` code after an `await` may not): later it has no root, and the walk goes on to the top. A development build warns, and also when the walk left the root (slotted content, without the check above). It follows `parentNode`, so it leaves neither a shadow tree nor an iframe's document, and a dialog appended outside that element needs a listener of its own (pass it the same function).

### Scheduled effects and subscriptions (`stage1`, `stage1/semilite`; `scheduledSub` on `stage1/lite` too)

`scheduledEffect(fn, schedule?)` and `scheduledSub(source, fn, schedule?)` start synchronously. Later invalidations can request delivery through `queueMicrotask` (the default) or a custom scheduler such as `requestAnimationFrame`. Changes coalesce while a request is pending. The callback checks the last live observations again. Restoring all of them skips delivery unless a force remains. A scheduled subscription that writes its own source during creation can settle before returning at rest. Inside a batch, that follow-up waits for batch exit and can request scheduled delivery. See [SCHED-01](docs/signal-semantics.md#sched-01).

```ts
import { get, list, scheduledEffect, scheduledSub, signal } from "stage1";

const x = signal(0);
const box = document.createElement("div");
scheduledEffect(() => {
  box.style.transform = `translateX(${get(x)}px)`;
}, requestAnimationFrame); // coalesce pending changes into the next frame

interface Item {
  readonly id: number;
  readonly label: string;
}
const items = signal<readonly Item[]>([]);
const rows = list(document.createElement("ul"), "id", (item: Item) => {
  const li = document.createElement("li");
  li.textContent = item.label;
  return li;
});
scheduledSub(items, rows, requestAnimationFrame); // reconcile the latest pending items at the frame
```

- Until it runs, a scheduled effect keeps what its last run made and its cleanup, and its children keep running. They go just before that run, in an effect's order (children newest first, then the cleanup), or when it is disposed. A scheduled subscription keeps what `fn` makes until it is disposed, as an ordinary subscription does. Disposing either drops its pending run.
- In the flush its callback starts (and at its first run) it is an effect or a subscription: a write that reaches it there, from an effect its run wrote to, runs it again in that flush, so it settles before the callback returns. Its own writes follow the rules for effects (no run again) and subscriptions (`fn` again after it returns, until the value is stable), and writes in a scheduled subscription's `fn` are batched. `owner()` in `fn` is its handle.
- A pending request covers later writes to that runner's dependencies. Other readers can still demand current computed values. If the value changes far more often than it is shown, buffering it and publishing once per frame can also reduce work for those readers.
- Each accepted scheduler request must call back at most once, later, from a microtask, frame or timer: outside every batch, run and computed (development checks catch a call before the scheduler returns, or inside a batch). Submission must perform no reactive work. Callback identity can be reused: repeating an old request's callback after another request is unsupported. Values passed to the callback and the scheduler's return value are ignored.
- Scheduler submission must not throw. Development builds diagnose a thrown submission with its cause; production does not recover, and subsequent delivery is unsupported. A custom scheduler may fall back to another asynchronous queue only if its failed attempt did not retain the callback. Do not confuse submission errors with later live callback errors. See [SCHED-01](docs/signal-semantics.md#sched-01).
- To run many in one microtask or frame, pass a scheduler of your own that queues callbacks and drains them there: each scheduled effect asks once per pending run, so a plain array will do. Run each callback in its own `try`: if one throws and ends the drain, the callbacks after it are lost, and their effects never run again. `task` stays as it is: read it in a scheduled effect.
- `stage1/semilite`'s keep these timings and own nothing: until its run, a scheduled effect keeps its cleanup (it has no children). A `scheduledSub` of a computed passes the computed's error to the callback's caller.
- `stage1/lite`'s `scheduledSub` keeps these timings, with the lite subscription rules: its call runs in a pass (writes `fn` makes are delivered after it returns), and it owns nothing. A trigger forces delivery even when ordinary writes replace and restore the value. Inside a callback or batch, a development build throws for the scheduler's call.
- `stage1/ultralite` does not export `scheduledSub`, as it holds no module state: coalesce in its one subscription, and cancel the frame when you dispose it.

```ts
import { dispose, list, signal, sub } from "stage1/ultralite";

const items = signal<readonly { readonly id: number }[]>([]);
const rows = list(document.createElement("ul"), "id", (item: { readonly id: number }) => {
  const li = document.createElement("li");
  li.textContent = String(item.id);
  return li;
});
let frame = -1; // -1 until the first call, which renders at once
sub(items, (value) => {
  if (frame === -1) {
    frame = 0;
    rows(value);
  } else if (frame === 0) {
    frame = requestAnimationFrame(() => {
      frame = 0;
      rows(items.v);
    });
  }
});
// To stop: dispose(items); cancelAnimationFrame(frame);
```

### The lite tiers

The lite tiers have no owners: what an app makes lives until it is disposed. `stage1/semilite` keeps `stage1`'s computeds and effects; `stage1/lite` and `stage1/ultralite` keep only subscriptions.

#### `stage1/semilite`

`stage1/semilite` is `stage1`'s graph without owners, the feature set of preact's or alien-signals' signals: lazy computeds, effects that track their reads, and subscriptions, with `batch`, `untracked`, `trigger`, the scheduled variants and `transaction`. Its core (`signal`, `computed`, `get`, `set`, `effect`, `sub`, `dispose`, `batch`, `untracked`, `trigger`) is about 1.0 KB (Bun minify, brotli; Bun 1.5.0) against `stage1`'s 1.3 KB and `stage1/lite`'s 0.4 KB for its subset; the scheduled variants add about 0.1 KB each, only when imported.

```ts
import { computed, dispose, effect, get, set, signal } from "stage1/semilite";

const count = signal(1);
const double = computed(() => get(count) * 2);
const fx = effect(() => {
  const el = document.createElement("p");
  el.textContent = String(get(double));
  document.body.append(el);
  return () => el.remove(); // before the next run, and on disposal
});
set(count, 2); // removes the old paragraph, appends "4"
dispose(fx);
```

- **No owners.** An effect or subscription lives until it is disposed, wherever it was made: one made in another effect's run outlives that run, and each run makes another. Keep its handle and dispose it, from the outer effect's cleanup for instance. There is no `scope`, `defer`, `owner`, `within` or context, nor what needs them (`when`, `task`, `abortable`, `reloadable`, `leaseScope`).
- **Cleanup** is what the effect's function returns, called untracked before its next run and when it is disposed. Development logs cleanup errors. Production reports them in a microtask where `reportError` is available. The next run still proceeds. During disposal, cleanup writes update storage immediately and subscribers wait until cleanup finishes.
- **Effects** run as `stage1`'s do: changes coalesce while delivery is held, and the effect skips immediate redelivery for its own writes. If the first run throws, the effect is disposed and `effect` rethrows. Every effect a pass reaches runs even when some throw; then one of their errors reaches the writer.
- **Computeds** follow the full cache rules. A dependency-free failure stays cached. `dispose(c)` unlinks the computed from its sources. Reading it afterward is unsupported.
- **Subscriptions** keep `stage1/lite`'s timing (see "`stage1/lite` and `stage1/ultralite`"), and their source may be a computed: an error the computed throws reaches the write that changed it.
- An endless write loop (effects or subscriptions that write each other's sources with no end condition, or a subscription writing NaN to its own signal) hangs a production build, and a development build throws once one pass ran a million effects and subscription calls (so a legitimate pass that large throws too).
- Values compare with `===` (NaN counts as changed, and a development build warns once per signal when NaN is written over NaN); sibling order is unspecified.

#### `stage1/lite` and `stage1/ultralite`

`stage1/lite`'s `sub()` keeps the timing of `stage1`'s: a write made while a callback runs is delivered after that callback returns (a callback that writes its own signal is called again then), and the first call is held the same way, so at rest the writes it makes are delivered before `sub()` returns (inside a callback or batch, when that callback returns or the batch ends). No write calls a subscription back inside a callback, so a chain of subscriptions that each write the next signal runs in one loop at any length. If the first call throws, the subscription is disposed and the error rethrown; at rest, the same happens when the delivery of the first call's writes throws (inside a callback or batch, that error reaches the write or batch delivering them, and the subscription stays). Every callback a write reaches runs even when some throw; then one of their errors reaches the writer (which one is unspecified). `batch` defers delivery to the end of the outermost batch, or, inside a callback, until that callback returns.

`stage1/ultralite` is a callback beside a value: it holds at most one subscription per signal (in development `sub` throws if one is already live; in production it replaces the first), and has no `batch`, queue or other module state. `sub` returns the signal as its handle, so a signal is two fields and its subscription allocates nothing; fan-out goes inside the one subscription. Every write that changes the value calls the subscription at once, before `set` returns, inside a callback too, and the subscription's error reaches the writer as thrown. So a callback that writes another signal nests that signal's subscription inside it, one that writes its own signal is called again inside itself (`stage1/lite` calls it again after it returns), and a chain of such writes recurses once per link (a stack overflow after several thousand links on V8, tens of thousands on JSC). Where a subscription reads other signals, write those first and the one it watches last. When a list's `create`, `update` or `drop` writes the list's items, the rows function runs again inside the reconcile: a development build throws. Re-entry is unsupported in production.

On both:

- On `stage1/lite`, each subscription has an independent lifetime. Dispose the handle returned by `sub` or `scheduledSub`, not the signal.
- An endless write loop (a subscription writing NaN to its own signal included: NaN never equals the value it was last called with) hangs a `stage1/lite` production build, and a development build throws once one pass made a million calls (so a legitimate pass that large throws too). On `stage1/ultralite` it overflows the stack.
- Values compare with `===` (NaN counts as changed, and a development build warns once per signal when NaN is written over NaN); sibling order is unspecified.

### Mutable data

`set` compares with `===`. Writing NaN over NaN counts as a change, and a development build warns once per signal. An object, array, `Map` or typed array changed in place keeps its identity, so nothing is notified (`set(s, s.v)` does nothing). Change mutable data one of these ways:

- **A new value** (copy, then change the copy): `set(items, [...items.v, item])`. Pass a fresh array on every tier. The full reconciler keeps the array it last rendered and diffs the next one against it by identity, so changing that array in place, even before passing a copy, corrupts the next reconcile (rows go missing; a later removal can throw). A development build throws at the list's next call if the array it rendered was changed in place. An item changed in place keeps its row as rendered: `update` runs only for an item that is a new object.
- **A tick** (recommended for data changed in place): keep the data in a plain variable with a counter signal beside it. Readers read the counter, writers change the data in place and then count up. Use a counter, not a boolean: two flips in one batch end where they started and notify nothing.

  ```ts
  const points = new Float32Array(4096); // changed in place
  const tick = signal(0);
  effect(() => {
    get(tick);
    draw(points);
  }); // stage1/lite and stage1/ultralite: sub(tick, () => draw(points))

  points[0] = 1;
  set(tick, (tick.v + 1) & 0x3fffffff); // wraps: stays a small integer (no allocation per write)
  ```

  A `Map` of counters, one per key, notifies only that key's subscribers.

- **A new handle on the same data**: `set(buf, buf.v.subarray(0))` (a new view of the same buffer), or a box, `set(s, { d: s.v.d })`.
- **`trigger(s)`** (`stage1`, `stage1/semilite`, and `stage1/lite`), for data that must stay in its signal: `s.v.push(x); trigger(s)` notifies the signal's subscribers as a `set` of a value they have not seen would, passing the same object. Force is shallow. A computed returning the same object still satisfies a reader that observed that object. Never use it for a list's items. A subscription that triggers its own signal on every call never settles (an endless write loop).

Setting a placeholder first (`set(s, undefined); set(s, x)`) is not a notification: in a batch the subscribers find `x` again and do not run; outside one they run twice, once with the placeholder.

### State patterns

State lives in signals; what differs is how code reaches them:

- **Signals, alone or in records** (every tier): module-level signals, or a record of them per object, `const pager = { offset: signal(0), limit: signal(10) }`, read with `get(pager.offset)` and written with `set(pager.offset, 20)`. The fastest and smallest form at every V8 tier and on JSC.
- **A class with accessors** (every tier): a `$key` signal field and a native `get`/`set` pair per key, so that `pager.offset` is `get(pager.$offset)` and `pager.offset = 20` is `set(pager.$offset, 20)`. A class of four keys costs about 70–80 B (brotli, after terser or swc) more than a record of signals.

```ts
import { batch, computed, effect, get, set, type Signal, signal, sub } from "stage1";

class Pager {
  readonly $offset = signal(0);
  readonly $limit: Signal<number>;
  readonly $total = signal(0);
  readonly $pages = computed(() => Math.max(1, Math.ceil(this.total / this.limit)));

  constructor(limit: number) {
    this.$limit = signal(limit);
  }

  get offset(): number {
    return get(this.$offset);
  }
  set offset(value: number) {
    set(this.$offset, Math.max(0, value)); // a setter can clamp, check, or batch
  }

  get limit(): number {
    return get(this.$limit);
  }
  set limit(value: number) {
    batch(() => {
      set(this.$limit, value);
      set(this.$offset, 0);
    });
  }

  get total(): number {
    return get(this.$total);
  }
  set total(value: number) {
    set(this.$total, value);
  }

  get page(): number {
    return Math.floor(this.offset / this.limit); // derived on each read
  }
  get pages(): number {
    return get(this.$pages); // derived once per change, by a computed
  }

  next(): void {
    this.offset += this.limit;
  }
}

const pager = new Pager(20);
effect(() => {
  show(pager.page, pager.pages); // tracked: get(pager.$offset), get(pager.$limit), get(pager.$pages)
});
pager.next(); // set(pager.$offset, Math.max(0, get(pager.$offset) + 20))
sub(pager.$limit, (limit) => {
  save("limit", limit);
});
```

- **`pager.$key` is the key's exact signal** (or computed), for `sub`, `trigger`, `.v` (a signal's untracked read), and `get` and `set` on hot paths; `sub(pager.$items, rows)` wires a list.
- **Derived keys**: a getter over other keys (`page`) costs nothing to keep and runs on each read; in an effect its reads subscribe the effect, which then runs again when an input changes even if the result is the same. A computed (`pages`) runs once per change and stops there when its value is the same; like any computed, it belongs to the owner the instance is made under.
- **Read only**: a key with no setter is `readonly` in the class's type, and writing it throws a `TypeError` (class and module code is strict).
- **The constructor is yours**: required parameters, `#private` members, subclasses (`super` and overrides work as for any accessor) and other fields and methods need nothing more.
- **Development builds throw** when a `$key` field holds what its accessor's `get` or `set` does not take: a plain value or another tier's signal, or (`stage1`, `stage1/semilite`) a computed behind a setter.
- **The accessors are on the prototype and not enumerable**: `Object.keys`, spread, `for…in`, `JSON.stringify` and `structuredClone` see only the `$` fields (on `stage1`, `stage1/semilite,` and `stage1/lite`, the last two throw once a signal has a subscriber, and `structuredClone` at once for a computed).
- **Shallow**: `pager.items.push(item)` notifies nothing (see "Mutable data").
- **Several keys: batch.** Outside a batch each write runs what it reaches before the next one.
- **A read is the value now**: `const { offset } = pager` is a snapshot that later writes do not change; pass `pager` or `pager.$offset` to code that should follow it. In an effect, `pager.offset++` is a tracked read and a write: its own write does not run the effect again, but every later write does, and it counts up again. `pager.offset = pager.$offset.v + 1` writes without following.
- **Never `return set(…)` from a setter**: on JSC that tail call makes optimized writes recompile (writes 2–4× slower).
- **`stage1/semilite`**: the same class with its imports. A computed key belongs to no owner: once read, it stays linked to its sources, so dispose it when the instance goes if those sources outlive it.
- **`stage1/lite`**: the same class with its `signal`, `get`, `set` and `batch`, and no computed. Nothing tracks a getter's reads there: follow a key with `sub(pager.$key, fn)`.

The cost, against a record of signals with `get` and `set` (bench's store suite, `klass` against `signals`: record `cloud-20261128-1011`, a 2-vCPU cloud VM, Bun 1.4.5, Node 26, Chrome 159): TurboFan runs accessors about as fast over the suite (geomeans: node 1.02, chrome 1.00), JSC 1.10× (2× where one read site sees four classes), and V8's Maglev tier, where much real-world code stays, 1.34× (reads 1.7–2.3×, writes about 1.4×). On hot paths, use `get` and `set` on `pager.$key`.

stage1 does not write the accessors for you. A helper that installs them at run time from field names (the removed `reactive()`, or a binder given the names) shares one getter and one setter among every key, so each access site in them sees every key. Against written-out accessors (record `research-bind-20261128-1037`, the same machine) both forms ran 1.18–1.21× on JSC and 1.09–1.11× on node over the suite, reading up to 2.2× slower, and tied over the suite on Chrome's TurboFan (its read16 1.35×) and Maglev, to save only the accessors' text per key for about 90–110 B (brotli, after terser or swc) of their own. A build step, such as a compiler, can write the accessors.

Example: [`examples/api-shapes`](examples/api-shapes) writes one stopwatch in six shapes, this class ([`accessor.ts`](examples/api-shapes/accessor.ts), its signals private) among them.

### Transactions (`stage1`, `stage1/semilite`, `stage1/lite`)

`transaction(fn)` stages writes instead of making them: `tx.set(s, v)` records the value `s` will get, `tx.get(s)` reads it back, and when `fn` returns every staged signal is `set` once, together (in one `batch`). If `fn` throws, nothing is written: no subscriber ran, so nothing needs undoing.

```ts
import { get, transaction } from "stage1"; // or "stage1/semilite", "stage1/lite"

const total = transaction((tx) => {
  tx.set(qty, tx.get(qty) + 1);
  tx.set(cost, tx.get(qty) * get(price));
  if (tx.get(cost) > budget.v) throw new RangeError("over budget"); // qty and cost stay as they were
  return tx.get(cost);
});
```

<!-- prettier-ignore -->
| | `batch(fn)` | `transaction(fn)` |
| --- | --- | --- |
| a write | made at once: `.v`, `get` and computeds see it | staged: only `tx.get` sees it until `fn` returns |
| when `fn` throws | the writes stay and their subscribers run | nothing is written and no subscriber runs |
| several writes to one signal | each one is written | one `set`, of the last value |
| nesting | joins the outer batch | `tx.transaction((inner) => …)` |

- **Nested transactions**: `tx.transaction(fn)` establishes a savepoint on the same handle (`inner === tx`). A successful call leaves its writes staged until the outermost transaction publishes; a throw restores the staged writes from before that call, even if they were made through the outer handle. A standalone `transaction(fn)` called within another transaction is independent and publishes on return.
- **Reads**: `tx.get` is untracked. All transaction handle methods can be detached. `get`, `.v` and computeds see committed values only, so derive from a reader: `const amount = (r: { get: Transaction["get"] }) => r.get(qty) * r.get(price);` gives `amount(tx)` inside a transaction and, with `const committed = { get };` made once, `computed(() => amount(committed))` outside.
- **What it does not undo**: a plain `set` inside `fn` (written at once, and kept on a throw), a value changed in place (stage a new one: `tx.set(items, [...tx.get(items), item])`), resources created in `fn` through `effect`, `sub`, their scheduled variants or `scope`, the DOM, requests. A subscriber that throws once the writes are published throws out of `transaction`, and the writes stay.
- **Synchronous only**: the types reject results with a statically known callable `then` property, and development builds throw before publishing any thenable result. Erasing a callback's return type to `void` or `unknown` can bypass the type check; the synchronous contract still applies. A handle used after its transaction ends throws.
- **Not isolated from other writers**: an unstaged `tx.get` reads the signal's current value.
- **When not to use it**: values that can be computed and checked before any write need only `batch(() => { set(a, nextA); set(b, nextB); })`, which is faster. A transaction earns its place with a dynamic set of writes, staging code split across functions, read-your-writes, or savepoints. It also turns repeated writes to one signal into one `set`: with many subscribers this avoids repeated notification work during publication.

The cost: nothing outside a transaction (it uses `.v`, `set` and `batch` only, and an app that does not import it bundles none of it). Per transaction, one handle with three closures, two small arrays and a publication callback on success. Each savepoint copies the staged values array; staged lookups are linear, so staging many distinct signals grows quadratically. For large write sets, prefer computing the values first and publishing them in one batch. See [`src/composables/transaction.ts`](src/composables/transaction.ts) and [`bench/suites/transaction`](bench/suites/transaction).

### Compensation (`stage1`)

`transact(fn)` is a `transaction` whose handle also takes `tx.errdefer(fn)`: work to undo if the transaction fails. Staged writes need no undoing, but a resource the callback acquired, a scope it made, or a map it changed in place does. Registered fns run newest first, with the error, when the callback throws; a callback that returns drops them before its writes are published.

```ts
import { transact } from "stage1";

transact((tx) => {
  const connection = connect();
  tx.errdefer(() => connection.close()); // closed if anything below throws
  authenticate(connection);
  tx.set(active, connection);
});
```

- **`defer` and `errdefer`**: an owner's `defer` fn runs when the owner is disposed, however it ended. An `errdefer` fn runs only when its transaction, or the savepoint it was registered in, throws: a throw the callback catches runs nothing.
- **Savepoints**: `tx.transaction(fn)` is a savepoint for the fns too. If it throws, its staged writes are restored, then the fns registered in it run; the parent may catch that and go on. If it returns, its fns stay registered and run if an enclosing level throws later, since a savepoint is not a commit.

  ```ts
  transact((tx) => {
    const shared = acquireShared();
    tx.errdefer(() => shared.close());
    try {
      tx.transaction((inner) => {
        const primary = acquirePrimary();
        inner.errdefer(() => primary.close()); // closed if validate throws
        validate(primary);
        inner.set(active, primary);
      });
    } catch {
      const fallback = acquireFallback();
      tx.errdefer(() => fallback.close());
      tx.set(active, fallback);
    }
  });
  ```

- **Commit**: the callback's return. A subscriber that throws once the writes are published runs no fn; the writes stay, as with `transaction`. To release what the transaction replaces, do it after the call, in a `batch` so the release comes before the subscribers run:

  ```ts
  batch(() => {
    const previous = get(activeResource);
    transact((tx) => {
      const next = acquireResource();
      tx.errdefer(() => next.close());
      validate(next);
      tx.set(activeResource, next);
    });
    previous.close(); // only if the transaction returned
  });
  ```

- **How fns run**: untracked, under the owner of the code that called `transact` (as cleanups do), and unbatched, so each write is delivered as one in a `catch` block would be (call `transact` inside a `batch` to deliver them together). If a fn throws, the others still run and the original transaction error propagates. Development logs each compensation failure. Production reports each in a microtask where `reportError` is available.
- **Ownership**: compensation undoes only what you register. To discard work made in the callback, make it in a scope and register its disposal: `const provisional = scope(init); tx.errdefer(() => dispose(provisional));`. A scope whose body throws has disposed itself before that line runs.
- **The handle**: a fn must not use it. Development builds throw for any use there; once the transaction ends, `errdefer` and `transaction` throw like `get` and `set`. `fn` and savepoints are synchronous, as `transaction`'s; a fn's returned promise is not awaited.
- **When not to use it**: one resource and no savepoints need only `try { … } catch (error) { resource.close(); throw error; }`. `transact` earns its place when several resources, or savepoints a parent may catch, need their undo kept in order. It is not transactional ownership: effects and subscriptions made in the callback live on unless a fn disposes them.

The cost: an app that does not import it bundles none of it, and `transaction` is unchanged. It is a transaction of its own (the same staging, with compensation in its savepoint and abort paths), so it runs within a few percent of `transaction`, and an app that uses both bundles both. Per call, a transaction's handle with a fourth closure, and an array on the first `errdefer`. See [`src/composables/transact.ts`](src/composables/transact.ts) and [`bench/suites/transaction`](bench/suites/transaction).

### One-shot conditions (`stage1`)

`when(predicate, fn)` calls `fn` once, the first time `predicate` returns true, and then stops observing: a terminal condition (ready, connected, closed, done), not a stream.

```ts
import { get, scope, signal, when } from "stage1";

const authenticated = signal(false);
const configLoaded = signal(false);

const app = scope(() => {
  when(() => get(authenticated) && get(configLoaded), startApplication);
});
```

- **Now or later**: `predicate` runs before `when` returns, so a condition that already holds calls `fn` then. Otherwise `predicate` runs as an effect's body: its reads are tracked, short circuits included, and each write that changes one runs it again. It sees what each flush sees, not each write: `set(ready, true); set(ready, false)` in a batch calls nothing.
- **Once**: the effect is disposed before `fn` runs, so nothing `fn` writes runs `predicate` again, and later writes cost nothing. `fn` is untracked; its writes reach their subscribers after it returns. An effect that tests the condition instead (`effect(() => { if (get(ready)) init(); })`) keeps observing, and calls `init` again whenever a read changes while the condition holds.
- **Owner**: `fn` runs as the code that called `when`: what it creates (e.g. through `effect`, `scope`, `task` or `defer`) belongs to that code's owner, as if created there. An owner is required: call `when` under an owner from `effect`, `sub` (or their scheduled variants), or `scope`, including through `within`. Development builds throw at registration without one; production does not check.
- **Cancel**: `when` returns the handle of its predicate effect. Dispose it, or the owner `when` was called under, before the condition holds and `fn` is never called. Disposing it after `fn` ran does nothing.
- **Errors** reach the caller as an effect body's do: from `when` itself, or from the write that ran `predicate`. A throwing `predicate` keeps waiting on what it read before the throw; a throwing `fn` is not called again.
- **`predicate` is pure**: it reads, and writes, disposes and creates nothing (nothing checks this); it returns a boolean, not a promise.

To await a condition, wrap it: the promise settles once, and a cleanup registered with `defer` rejects it if the caller's owner is disposed first. Call it under an owner. Code after the `await` runs with no owner, and the condition is waited for once: an identity that changes later (a logout, another login) is not followed, so use it for terminal conditions (ready, closed). Inside a `task`, read the condition in `fn` instead, and return `IDLE` until it holds (see `task` below).

```ts
import { defer, when } from "stage1";

const waitUntil = (predicate: () => boolean): Promise<void> =>
  new Promise((resolve, reject) => {
    when(predicate, resolve);
    defer(() => {
      reject(new Error("disposed"));
    });
  });
```

An app that does not import `when` ships none of it. Measurements: [`bench/suites/when`](bench/suites/when/README.md).

The lite tiers have no `when` (it needs an owner). For one signal's condition, use a subscription that disposes itself; the same code runs on each lite tier, imported from it:

```ts
import { dispose, type Effect, type ReadonlySignal, sub } from "stage1/lite";

const whenSource = <T>(
  source: ReadonlySignal<T>,
  predicate: (value: T) => boolean,
  fn: (value: T) => void,
): Effect | undefined => {
  if (predicate(source.v)) {
    fn(source.v);
    return undefined; // it held already: there is nothing to cancel
  }
  const handle = sub(source, (value) => {
    if (predicate(value)) {
      dispose(handle); // first: `fn` may write the source
      fn(value);
    }
  });
  return handle; // dispose it to cancel
};
```

- **Only `source` is followed**: another signal that `predicate` reads does not run it again when written.
- **`predicate` is pure**: the subscription's first call sees the value checked just before, so it never holds there, where `handle` has no value yet.
- **On `stage1/ultralite`** `source` must have no other subscription.

### Async data (`stage1`)

An effect's or scope's cleanup already gives async work what it needs, and writing it out as below is the recommended way: it gives the most control and clarity. A promise callback runs after the run that started it has ended, so it tracks nothing (a read after an `await` subscribes nothing: read the inputs first) and nothing owns what it creates. So write the outcome into signals or the DOM there; a `set` runs what it reaches before it returns, and the effects that read the signal create under their own owners. Guard the callbacks with a flag the run's cleanup clears:

```ts
import { effect, get, signal, untracked } from "stage1";

declare function loadData(key: number, abort: AbortSignal): Promise<string>; // your async code, e.g. fetch

const id = signal(1);
const out = document.createElement("p");
effect(() => {
  const key = get(id);
  const controller = new AbortController();
  let live = true; // this run's load is current and has not settled
  const show = (text: string): void => {
    // Check live in case DOM was removed by the time we got here e.g. parent scope was disposed
    if (live) {
      live = false;
      out.textContent = text;
    }
  };
  try {
    untracked(() => loadData(key, controller.signal)).then(
      show, // loadData ok
      (error: unknown) => {
        show(`error: ${String(error)}`); // loadData error
      },
    );
  } catch (error) {
    show(`error: ${String(error)}`); // error from somewhere other than loadData
  }
  // Before the next run and on disposal: drop the load and abort if still in flight
  return () => {
    if (live) {
      live = false;
      controller.abort();
    }
  };
});
```

- **The flag** drops a superseded load's outcome (latest wins) and a disposed component's, rejections included. (`within` skips a disposed owner too, but an effect's re-run is not a disposal: it does not drop a superseded load.) Keep it in an effect's or scope's cleanup, never directly in a `sub` or `scheduledSub` callback: a subscription keeps its cleanups until it is disposed, so its next call would not drop this one. Abort only while the flag is set: aborting a settled request still costs an event and a `DOMException`.
- **`then(ok, err)`**, not `.catch` or `try { await … }`: with those, an error a subscriber throws during `ok`'s `set` reaches the error handler, which shows it as the load's error or, the flag being cleared, drops it. Here it is reported as an unhandled rejection.
- **`try` around the call**: a synchronous throw from the loader otherwise disposes a new effect or scope (the creating call throws) or reaches whoever wrote the input.
- **`untracked`**: what the loader reads synchronously would otherwise subscribe the effect.
- Never `effect(async () => …)`: the `effect` callback returns a cleanup or nothing (development builds throw for a promise result). Read a signal the effect itself writes with `.v`, not `get`, or a landing that writes a value other than the one the effect read runs it again. Refresh with a tick the effect reads (see "Mutable data").
- **A loader that may return a plain value or throw at once** (a cache): call it as `untracked(async () => loadData(key, controller.signal))`, a promise either way, which leaves no `try` to write (a plain value then shows a microtask later).
- **After an `await`**, a load's code runs even if its run is over: check `abort.aborted` before it writes or sends anything more.
- **Another key's value**: what the effect wrote stays until the next load lands, and a target subscribed to both the key and that signal can run before the effect does (one made before it, say), with the new key and the old value. Where that matters, compare a key the value carries (in a computed), or give each key a scope using `sub` on the key: `let pane: Scope | undefined; sub(id, (key) => { if (pane) dispose(pane); pane = scope(() => { /* the key's load, its state, its nodes */ }); })`. A reload of the same key stays inside it, and a key that the pane itself writes as it is made is followed (an effect in the subscription's place would not run again).
- **Its own key**: a loader that writes the key it was called with, before its first `await` (trims it, say), does not run its effect again, so nothing loads the new key. Use `sub` on the key: its callback is called again. Keep the last load's cleanup in a variable; call it in the next callback and use `defer` to call it on disposal.
- **What a load opens** (a connection, a lock, a stream): a dropped outcome is told to nobody, so nobody closes it. Give it to the run's owner where it arrives: call `defer` before the first `await` with a cleanup that closes it, or marks it to be closed when it comes.
- **What a load changes**: do it where the outcome is shown, under the flag. Code after an `await` in the loader (data changed in place, a transaction, the next request) runs for a superseded load too, unless it asks `abort.aborted`. Around a transaction, catch a refusal in a `tx.transaction`: a `catch` around the whole takes what a subscriber throws for one, with the values written.
- **A save is not a load**: started in a run it is dropped, and aborted, by the next run and by the disposal. Start it where the user asks for it.
- **Subscribe first, then load the snapshot**, register its cleanup with `defer` before the first `await`: after it, `defer` has no owner and its cleanup never runs, and a late subscription loses what came meanwhile.
- **Schedule the runners, or the key**, not the load: in a `scheduledEffect` the last key's load goes on, and is shown, under the new key until the effect's turn.
- **The `AbortSignal` is for what is in flight**: it is not aborted once the load has settled, so a listener added under it outlives the owner (`defer(listen(…))` does not). A promise shared by several callers must not run under the first one's signal: give it to a `leaseScope` generation.
- **Create first, publish last**, in a continuation's `within(parent, …)` (or `batch` the two): if a subscriber to what it writes disposes `parent`, what it creates after that lives on (development builds throw).

On `stage1/semilite` the recipe works as written: an effect's cleanup is the same. Its bullets that use `scope`, `within` or `defer`, and `task`, `abortable`, and `reloadable` below, are `stage1`'s.

Which to use:

<!-- prettier-ignore -->
| a load that | is best written with |
| --- | --- |
| follows signals, and whose outcome something reads as state | `task(() => load(get(key)))` (below) |
| follows signals and paints | the recipe |
| an event starts (a submit, a button, a row's refresh) | the recipe, the last load's cleanup in a variable, called on the next start and on disposal via `defer`; or [`examples/sign-up/latest.ts`](examples/sign-up/latest.ts) (copy it), whose `stop` is that cleanup |
| runs once, when a component is made | the recipe in a scope |
| begins something (a subscription, a mounted view), or delivers many times | an effect or scope that owns it, with the flag |
| depends on another load | a `task` whose `fn` returns `IDLE` until the other's value carries the current key, or a scope per key (above) |

Examples: [`examples/typeahead`](examples/typeahead/searches.ts) is the recipe as you type, with a pause, an abort, and a retry, and [`examples/sign-up`](examples/sign-up/check.ts) the same on `stage1/semilite`, beside a submit that is one load at a time. With `task` (below): [`examples/inbox`](examples/inbox/mail.ts) is a list with optimistic sends, [`examples/hacker-news`](examples/hacker-news/hacker-news.ts) one task waiting for another, and [`examples/inventory`](examples/inventory/delivery.ts) a debounced lookup.

**`task(fn)`** runs `fn` in an effect and holds its outcome in a signal: `const user = task(() => fetchUser(get(id)))` gives `{ status, value, error }` records, `status` being `TaskStatus.Pending`, `TaskStatus.Ready`, `TaskStatus.Error`, or `TaskStatus.Idle` (a const enum), and keeps the last value while pending and after an error. `task(fn, fallback)` holds `fallback` as the value until the first one lands (an empty list, say), and while there is nothing to load (another task's value is not there yet) `fn` returns `IDLE`, which drops the load in flight and the last value: the task is idle, with the fallback as its value, as before its first load (so a view that shows only the value, such as a list, needs no branch for it). A `set` of it is an ordinary write: the load in flight lands over it. It applies the flag, `then(ok, err)` and the `try` for you, and development builds check for the loops it can see; calling the loader `untracked` stays with you, and `abortable` (below) aborts. What stays with you (inputs, reading it, keys, lifetime, lists, writes) and its recipes are in the header of [`src/composables/task.ts`](src/composables/task.ts).

Use `TaskState<T, Fallback>` for a single record, `ReadonlyTask<T, Fallback>` for a signal you
only read, and `Task<T, Fallback>` for the writable signal returned by `task`. The fallback
defaults to `undefined`. If you only need the status or error, omit both type arguments on
`TaskState` or `ReadonlyTask`. In the [Hacker News reader](examples/hacker-news/parts.ts),
`Status` subscribes to a `Source<TaskState>` and `Refresh` reads a `ReadonlyTask` through `.v`
when clicked.

**`abortable(fn)`** ties a load to the run that starts it, and gives `fn` an `AbortSignal`: `task(() => abortable((abort) => fetchUser(get(id), abort)))`. Before the next run and on disposal, a load that has not landed is aborted and its outcome dropped. Without a `task`, give it both handlers: it is then the recipe above in one call (wrap a loader that reads signals in `untracked`):

```ts
effect(() => {
  abortable((abort) => loadData(get(id), abort), show, showError);
});
```

Call it once per run, around all the steps of a load (`abortable(async (abort) => { … }, show, showError)`). In a `sub` or `scheduledSub` callback or a list's `create`, use `scope` per call and dispose the last one. It needs `AbortController` (Chrome 66, Firefox 57, Safari 12.1); `task` does not. The rest is in the header of [`src/composables/abortable.ts`](src/composables/abortable.ts).

**`reloadable(fn)`** is `fn` with a `reload`, which invalidates its tracked callers (tasks, effects and computeds):

```ts
const load = reloadable(() => fetchUser(get(id)));
const user = task(load);
button.onclick = load.reload;
```

The task keeps its value while a reload is pending, and the latest run wins. It needs no owner, so it can be made outside the task's scope; what it does in full is in the header of [`src/composables/reloadable.ts`](src/composables/reloadable.ts).

### Shared resources (`lease`, `leaseScope`)

`Lease` is the acquisition function returned by `lease` and `leaseScope`. For example, the
[market](examples/market/market.ts) exposes `watch: Lease` on each quote. Each call to
`quote.watch()` returns a release function to call once when that consumer stops watching.

`lease(start)` counts the holders of one resource: the returned `acquire` calls `start` when the count goes from 0 to 1, and `start` returns the cleanup that the release bringing it back to 0 calls. Every acquisition returns the same `release` and neither allocates; release each one exactly once (a development build throws on an extra release). The next acquisition after the last release starts a fresh generation. It needs no signals, so every tier exports it.

```ts
import { defer, effect, get, lease, listen, scope, set, signal } from "stage1";

const dark = signal(false); // stable: it outlives the generations
const acquire = lease(() => {
  const query = matchMedia("(prefers-color-scheme: dark)");
  set(dark, query.matches);
  return listen(query, "change", (event) => set(dark, event.matches));
});

const panel = scope(() => {
  defer(acquire()); // first, so the effects below are disposed before it releases
  effect(() => show(get(dark)));
});
const sidebar = scope(acquire); // holds a lease until disposed: acquire has a scope's shape
```

An owner makes the release idempotent: `defer(acquire())` in an owner that already exists, or `scope(acquire)` (a scope of its own; it costs a little more to create, and the same memory). Acquire in a stable owner, not in an effect that re-runs: each re-run releases before its body acquires again, so a sole holder would stop and restart the resource.

What `start` creates with stage1 (e.g. through `effect`, `computed` or `sub`) belongs to the owner it runs under, the first acquirer's, so disposing that consumer would dispose it for everyone. **`leaseScope(provider, init)`** gives each generation a scope of its own under a provider you choose: the first acquisition runs `init` in a new scope under `provider` (untracked, as `scope(init)`), the last release disposes it, and consumers hold a count, never an ownership edge:

```ts
import { defer, dispose, effect, get, leaseScope, owner, scope, set, signal, within } from "stage1";

const provider = scope(() => {}); // made before the consumers, so disposed after them
const latest = signal<string | undefined>(undefined); // stable: consumers keep it across generations

const acquire = leaseScope(provider, () => {
  const generation = owner()!; // for later callbacks: within() skips it once it is disposed
  const ws = new WebSocket(url);
  ws.onmessage = (event) => {
    set(latest, String(event.data));
  };
  ws.onopen = () => {
    within(generation, () => {
      // Producer work, made later: the generation owns it, not whichever consumer came first
      effect(() => {
        ws.send(JSON.stringify({ subscribe: get(topic) }));
      });
    });
  };
  return () => ws.close();
});

const a = scope(() => {
  defer(acquire());
  effect(() => render(get(latest)));
});
const b = scope(() => {
  defer(acquire());
  effect(() => log(get(latest)));
});
dispose(a); // the socket and its effect keep running for b
dispose(b); // the last release: the generation's effect, then ws.close()
// The next acquisition opens a new socket; `latest` keeps its subscribers throughout
```

- **The provider** bounds the resource: disposing it disposes the running generation with leases still held, after which every release and later acquisition does nothing. Use `scope` to create a provider before the consumers, not `owner()` at the call: that could be a consumer or an effect that re-runs. One provider may hold many resources.
- **Teardown** is a scope's: the generation's work newest first, then the cleanup `init` returned, untracked and under the owner of the code that made the last release (create nothing there). A generation that uses another resource holds it with `defer(other())`; its own teardown that needs that resource goes in a cleanup registered with `defer` after it, not in the returned cleanup.
- **Errors**: a `start` or `init` that throws leaves the lease stopped (what `init` made is disposed) and the acquisition throws; a cleanup that throws reaches the last release, which an owner handles like any other cleanup failure.
- **Reentrancy**: a scope's body and `within` do not batch, so a write in `start` at rest may run a subscriber that acquires the same lease before `start` returns: it joins the generation being started. A `start` that then throws while that acquisition is held is unsupported (development builds throw). An acquisition during the last release's cleanup starts the next generation before the old cleanup returns. Two resources that hold each other are never released.
- **Async**: acquiring and releasing are synchronous. A later callback creates under the generation with `within(owner-kept-in-init, fn)`, which does nothing once that generation is disposed; writes to stable signals from such callbacks need their own guard (a flag the cleanup clears). Compose async startup and stale results with `task` or the "Async data" pattern; neither closes what a dropped load opened (a connection, a lock): whoever opens it owns its end.

**Demand as a signal.** A handover (one consumer leaves, then the next arrives: routes, keyed panels) ends a `leaseScope` generation and starts another. A signal that is written twice in one `batch`, or in one run of an effect or subscription (one that disposes the last panel and makes the next), is not seen to move, so what follows it goes on. (Two effects, one that leaves and one that arrives, are two runs: what follows it may run between them.)

```ts
import { defer, effect, get, lease, scope, set, signal } from "stage1";

const held = signal(false);
const hold = lease(() => {
  set(held, true);
  return () => set(held, false);
});

// An owner of its own, not a consumer's: the socket while something holds it
const service = scope(() => {
  effect(() => {
    if (get(held)) defer(connect()); // connect() returns its cleanup
  });
});
const panel = scope(() => {
  defer(hold());
});
```

**Cold computeds, explicitly.** stage1's computeds never go cold on their own: an evaluated one nobody reads stays linked to its sources until it is disposed or becomes unreachable. To make a shared derivation exist only while something needs it, build it in a `leaseScope` generation: the first lease makes it, consumers share one instance and its cached evaluations, and the last release disposes it, unlinking it from its sources. Release application references to that generation too. Readers still linked at disposal can keep the cached outcome alive (see [known limitations](docs/signal-design.md#known-limitations-and-proposed-changes)).

```ts
import { type Computed, computed, defer, effect, get, leaseScope, scope } from "stage1";

const provider = scope(() => {});
let filtered: Computed<readonly Item[]> | undefined; // the running generation's

const acquire = leaseScope(provider, () => {
  const c = computed(() => filterItems(get(items), get(query)));
  filtered = c;
  return () => {
    if (filtered === c) filtered = undefined; // only its own: a reacquisition during teardown may have replaced it
  };
});

scope(() => {
  defer(acquire()); // the demand boundary is this scope, not the effect's reads
  effect(() => render(get(filtered!)));
});
```

- One lease can cover a whole subgraph (computeds, effects, subscriptions and the resources they use): one count at a boundary you choose, instead of liveness kept on every node.
- Demand is the lease, never the reads: a consumer whose effect stops reading the computed keeps it until its scope releases, and no `get`, tracked or not, acquires. Hold the lease in the smallest stable owner that matches real demand.
- Each generation is built and evaluated afresh; nothing dormant is kept. That suits subgraphs whose sources keep changing while unused, or that hold costly resources; a computed that is toggled on and off quickly with no change in between is cheaper kept (persistent).

The full contracts are in the headers of [`src/composables/lease.ts`](src/composables/lease.ts) and [`src/composables/lease-scope.ts`](src/composables/lease-scope.ts). `lease` adds about 150 B minified (140 B gzip) and `leaseScope` about 60 B more (plus `within`, if the app does not use it already); an app that imports neither ships none of either.

### Migrating from the previous API

<!-- prettier-ignore -->
| before | now |
| --- | --- |
| `list(parent, items, key, create, update?)` | `const rows = list(parent, key, create, update?, drop?)`, then `sub(items, rows)` |
| `mark(selected, list, fn)`, `mark(selected, map, fn)` | removed: compose the selection beside the list (see "Selecting a row"); with a map, `sub(selected, fn)` over its `get` |
| `dispose(list)`, `dispose(mark)` | pass the handle returned by `sub`, or its owner, to `dispose` |
| type `List` | none: the rows function is `(items: readonly T[]) => void` |
| `stage1`: rows own what `create` makes | rows own nothing unless `drop` disposes it (see "Owners") |
| `stage1`: `effect(() => { const v = get(s); untracked(() => fn(v)); })` | `sub(s, fn)`: batched, run after its owners; keeps what `fn` makes; a write to `s` in `fn` calls it again after `fn` |
| `scope(fn)` batched its body | not batched: `scope(() => batch(() => …))` keeps the old timing |
| `within(owner, fn, a?, b?)` (e.g. in an async callback) | `within(parent, fn)`, with `parent = owner()` kept from the component's body: `fn` takes no arguments, the owner is required (no `undefined`), and on a disposed owner `fn` is not called (see "Owners") |
| `holder`, `own`, `owns`, type `Holder` | removed: create in place with `scope` and keep the handle (`Scope`, `Effect`) |
| `release(h)` | `batch(() => { for (let i = hs.length; i--; ) dispose(hs[i]); })` over the kept handles |
| sibling effects ran newest first | creation order (unspecified: do not rely on either) |
| `stage1/lite`: a write in a subscription's callback called the subscriptions it reached at once (nested) | delivered after the callback returns, as `stage1`'s `sub()` (see "The lite tiers"); `stage1/ultralite` keeps the nested timing for signals with one subscription |
| `stage1/lite`: type `Sub` (what `sub` returns) | `Effect`, as `stage1`'s `sub` names it |
| `setupSyntheticClick()`, `removeSyntheticClick()` | `const off = listen(document, "click", handleClick)`, `off()`: the same listener. Or `document.onclick = handleClick` and `= null`: smaller, and a handler may return `false`, but a single slot that other code can overwrite (see "Delegated clicks"). `stage1/legacy` keeps both |
| `stage1/browser`, `dist/browser.js`, `dist/browser.mjs` | `stage1/standalone`, `dist/standalone.js`, `dist/standalone.mjs`: renamed for what it does (templates compile at runtime); exports `handleClick` and `listen` |
| `reactive(C)`, with `declare key: V` per `$key` field | a `get`/`set` pair per key in the class (see "State patterns"); a computed's key: a getter alone. The constructor runs only when the app calls it, so it may take required arguments and make effects; the accessors are no longer enumerable |

## TODO

- Decide whether to keep multiple implementations
  - `stage1/standalone` mode: templates compile at runtime, in the browser
  - Bun default precompiled mode
  - ~~Bun "fast" precompiled mode (use this as the default implementation and remove "normal" precompiled mode?)~~ — NOW THE DEFAULT
    - ~~Downside is the API is different to the other modes (`collect` function return type)~~
  - `stage1/legacy` which is the old default precompiled mode
- ~~Keep only the most used functionality in `stage1` and move less used but still useful functionality to `stage2`~~ — stage1 will keep utils, but unuseful ones will be removed altogether
  - ~~Should the reactive store be in `stage1` or `stage2`?~~
  - ~~Should less used DOM utilities be moved to `stage2`?~~
    - ~~`prepend`~~
    - ~~`insert`~~
    - ~~`replace`~~
    - ~~`text`?~~
  - ~~How much focus should be given to `stage1` used as a prebuilt/CDN standalone package vs a build-time library?~~
    - ~~Maybe we can actually include more functionality when used as a lib but intentionally reduce what's included in the prebuilt standalone package.~~
- Add documentation about:
  - Security:
    - Internal use of `innerHTML` — potential risk of XSS etc.; never use `h` and `html` functions with untrusted input
      - In future we may have `Sanitizer.sanitizeFor(...)` which could be used to sanitize untrusted input
        - It's unlikely we'll use it internally due to performance overhead but developers should definitely sanitize input when untrusted before passing it in... although we could create light wrapper functions
        - <https://developer.mozilla.org/en-US/docs/Web/API/Sanitizer/sanitizeFor>
        - <https://developer.mozilla.org/en-US/docs/Web/API/HTML_Sanitizer_API>
  - New DOM utility functions
    - `fragment`
    - `text`
    - `create`
    - `clone`
    - `append`
    - `prepend`
    - `insert`
    - `replace`
    - `onRemove`
  - ~~New reactive store feature~~ — REPLACED BY SIGNALS (old implementation available via `stage1/legacy`)
  - Differences from the original `stage0` project:
    - There are now 3 runtime modes:
      - New precompiled runtime mode and a fast variant for ultimate performance. Compiles templates at build-time via a bun macro that minifies templates, generates metadata, and then includes minimal runtime code in your JS bundle. Currently only works with [Bun.build](https://bun.sh/docs/bundler).
        - The fast mode is a variant of the precompiled mode that uses a different API and is further optimized for performance.
      - The standalone mode (`stage1/standalone`) is still available which generates metadata when your JS is run in the browser. Standalone mode can be used with or without a build process.
    - Ref nodes are now marked with `@` rather than `#`
    - `h` is now `function h(template: string): S1Node` e.g., `h('<p>@key<p>')`
    - `html` is available to use as a string template literal tag function e.g., `` html`<p>@key<p>` `` (standalone mode only)
    - `view.collect` is now a `collect` function that needs to be imported separately
    - Extra DOM utils
    - New reactive `store` factory can be imported from `stage1/store`
    - Improved TypeScript support
    - Reduced size and improved load and runtime performance
    - Import paths:
      - Other than reconcilers and the store, everything is a named export from `stage1`
      - Reconcilers all export a `reconcile` function
      - `/keyed` --> `/reconcile/keyed`
      - `/reconcile` --> `/reconcile/non-keyed`
      - `/reuse-nodes` --> `/reconcile/reuse-nodes`
  - Ref names must be lowercase because some browsers normalize element attribute names when rendering HTML
    - Note: No longer the case in "fast" mode (different API).
  - Comments may be used as refs
- Add API and usage documentation
  - The standalone mode `h()` function does not support skipping minification in whitespace sensitive HTML blocks like `<pre>` and `<code>` because it would be too slow. The precompiled mode `compile()` macro does however. Same for the other compile options.
- Add more tests
- Set up benchmarking + compare to `stage0` and other JS frameworks
- Submit to <https://github.com/krausest/js-framework-benchmark>

## Browser support

> Note: Internet Explorer is not supported.

Minimum browser version required:

<!-- Note: The limiting factor is use of <template> element. -->

- Chrome 26
- Edge 13
- Firefox 22
- Safari 8
- Opera 15

If using the standalone mode, synthetic click events, or `list`:

<!-- Note: The limiting factor is use of Symbol (and Map, for list). -->

- Chrome 38
- Edge 13
- Firefox 36
- Safari 9
- Opera 25

`task` also needs `Promise` (Chrome 32, Firefox 29, Opera 19), native or polyfilled, for what it loads (a plain value and `IDLE` need none).

In production, full and semilite cleanup failures and `transact` compensation failures use [`queueMicrotask`](https://developer.mozilla.org/en-US/docs/Web/API/Window/queueMicrotask#browser_compatibility) and `globalThis` to call [`reportError`](https://developer.mozilla.org/en-US/docs/Web/API/Window/reportError#browser_compatibility) (Chrome 95, Firefox 93, Safari 15.4). If only `reportError` is missing, the failure goes unreported. Without `globalThis`, the microtask throws. Without `queueMicrotask`, reporting can interrupt teardown or compensation.

If your target browsers lack these APIs and reporting these failures is optional, drop the `reportLater` calls from Stage1's source before bundling (e.g. replace each call with `void 0`). Keep the `catch` blocks so the remaining callbacks still run.

Some syntax require higher browser versions but can be transpiled e.g., arrow function expressions; [requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Functions/Arrow_functions#browser_compatibility)

Some optional features require a higher browser version:

- `html` tagged template literal function uses `String.raw`; [requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/raw#browser_compatibility)
- ~~`onRemove` utility function uses `for...of` and `MutationObserver`; [requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/for...of#browser_compatibility), [requirements](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver/)~~
  - NOTE: Moved to `stage2` package
- `using` with `examples/disposable` needs `Symbol.dispose`; [requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Symbol/dispose#browser_compatibility)
  - Where it is missing, a bundler's `using` falls back to `Symbol.for("Symbol.dispose")`: run `Symbol.dispose ??= Symbol.for("Symbol.dispose")` before that init code
- `context`, `provide` and `inject` use `WeakMap`; [requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/WeakMap#browser_compatibility)
- `scheduledEffect` and `scheduledSub` default to `queueMicrotask` (Chrome 71, Firefox 69, Safari 12.1); [requirements](https://developer.mozilla.org/en-US/docs/Web/API/Window/queueMicrotask#browser_compatibility)
  - On older engines, pass a scheduler, e.g. `(run) => Promise.resolve().then(run)` (an error it throws then surfaces as an unhandled rejection)
- `listen`'s options object needs Chrome 49, Firefox 49, Safari 10; older engines read any object as `capture: true` (its cleanup still matches); [requirements](https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener#browser_compatibility)
- `store` uses `Proxy`; [requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Proxy/Proxy#browser_compatibility)
  - Also uses [logical nullish assignment](<(https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Logical_nullish_assignment#browser_compatibility)>) and [optional chaining operator](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Optional_chaining#browser_compatibility), however, build tools can transform these for old browser targets

SSR (server-side rendering) is not supported and is not the intended use of this library.

## Build environment JS runtime support

The default precompiled mode runtime requires [Bun](https://bun.sh/) version 1.0.20 or above because [Bun macros](https://bun.com/docs/bundler/macros) are needed.

Bun makes a development build by default, with stage1's checks left in: about twice the size in a small app. For production set `NODE_ENV`, which overrides `--production` when the two disagree:

```sh
NODE_ENV=production bun build ./index.html --outdir=dist --production
```

With `Bun.build`, pass `define: { "process.env.NODE_ENV": '"production"' }`.

The compiler produces `html`, the encoded ref walk `p`, and `ref`, a mapping from ref keys (from `@key` markers) to their indices in the array returned by `collect(root, p)`. It also produces `k` (ref keys) and `d` (walk distances) for the legacy runtime.

The standalone mode (`stage1/standalone`) compiles templates at runtime and collects refs as an object mapping ref keys to nodes. It has no specific build requirements and can be used without any build step: the prebuilt `dist/standalone.js` exposes `window.stage1`.

The types of its refs and root come from the template too, for a literal given to `h`:

- `html` can't give them, as TypeScript does not tell a tag's type what its template says. Use `h`, or name them: `collect<{ count: Text }>(root, view)`.
- Give `h` the root's type, `h<HTMLDivElement>(…)`, to turn this off: in a template over about 500 elements, or for a key the types reject.
- In a generic wrapper with `S extends string`, use `Parameters<typeof h<Element, S>>[0]` for the template parameter to keep inference and validation.
- They don't know three differences from `compile`: a comment ref takes no spaces, `<!--@key-->`; a comment before the root is itself the root; and refs inside a `<template>` are not collected.

## Bugs

Report any bugs you encounter on the [GitHub issue tracker](https://github.com/maxmilton/stage1/issues).

## Changelog

See [releases on GitHub](https://github.com/maxmilton/stage1/releases).

## Credits

Originally started as a fork of <https://github.com/Freak613/stage0>.

## License

[MIT License](LICENSE) · © [Max Milton](https://maxmilton.com)
