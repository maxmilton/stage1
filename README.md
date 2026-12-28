[![CI status](https://badgen.net/github/checks/maxmilton/stage1?label=ci)](https://github.com/maxmilton/stage1/actions)
[![Coverage %](https://qlty.sh/badges/71ce5b0f-6642-4ea1-9e5a-e558bc1f6169/test_coverage.svg)](https://qlty.sh/gh/maxmilton/projects/stage1)
[![NPM version](https://badgen.net/npm/v/stage1)](https://www.npmjs.com/package/stage1)
[![Licence](https://badgen.net/github/license/maxmilton/stage1)](LICENSE)

[![Minified size](https://badgen.net/bundlephobia/minzip/stage1)](https://bundlephobia.com/package/stage1)
![Dependency count](https://badgen.net/bundlephobia/dependency-count/stage1)

![Status](https://badgen.net/badge/status/alpha/blue)

# stage1

Stage1 is a browser library for updating the DOM from JavaScript or TypeScript.
Keep state in signals and update just the nodes that depend on it. Stage1 includes
[keyed lists](#rendering-a-list), [templates](#refs), and [event delegation](#delegated-clicks)
with no runtime dependencies.

<!-- prettier-ignore -->
| Section | Topics |
| --- | --- |
| [Getting started](#getting-started) | [Quick start](#signals-and-lists) · [Examples](#examples) · [Choosing a tier](#choosing-a-tier) |
| [Reactivity](#reactivity) | [Subscriptions and effects](#subscriptions-effects-and-computed-values) · [Computed values](#computed-values-stage1-stage1semilite) · [Batching](#batching-and-development-checks) · [Mutable data](#mutable-data) |
| [Ownership](#ownership) | [Owners and cleanup](#owners-stage1) · [Attaching work later](#attaching-work-to-an-owner-later) · [Context](#context-stage1) |
| [DOM](#dom) | [Templates and refs](#refs) · [Events](#events) · [Lists](#rendering-a-list) · [Selection](#selecting-a-row) |
| [Advanced reactivity](#advanced-reactivity) | [Scheduling](#scheduled-effects-and-subscriptions-stage1-stage1semilite-scheduledsub-on-stage1lite-too) · [One-shot conditions](#one-shot-conditions-stage1) · [Transactions](#transactions-stage1-stage1semilite-stage1lite) · [Compensation](#compensation-stage1) |
| [Async and shared resources](#async-and-shared-resources) | [Async data](#async-data-stage1) · [Tasks](#task-state) · [Cancellation](#cancelling-a-load) · [Shared resources](#shared-resources-lease-leasescope) |
| [API and usage reference](#api-and-usage-reference) | [Signal types](#signal-types) · [State patterns](#state-patterns) · [The lite tiers](#the-lite-tiers) |
| [Compatibility and migration](#compatibility-and-migration) | [Build settings](#build-environment-js-runtime-support) · [Browser support](#browser-support) · [Migration](#migrating-from-the-previous-api) |
| [Project](#project) | [Contributing and internals](#contributing-and-internals) · [Bugs](#bugs) · [Changelog](#changelog) · [License](#license) |

## Getting started

To use this checkout in your app, run `bun install` and `bun run build` at
the repository root. Then run `bun add ../stage1` in your app, adjusting the
path to the checkout. Use a bundler that loads TypeScript from dependencies,
such as [Bun](#build-environment-js-runtime-support).

### Signals and lists

`signal` holds a value, `get` reads it, and `set` replaces it. `sub` calls your
function immediately and on later changes. Pass its handle to `dispose` to stop it.
For an array of items, `sub` can [keep a list of DOM nodes in sync](#rendering-a-list).

Try this in a browser entry point with `stage1` installed, or
[run an example](examples/README.md#run-one-example).

```ts
import { dispose, get, set, signal, sub } from "stage1";

const count = signal(0);
const output = document.body.appendChild(document.createElement("output"));
const handle = sub(count, (value) => {
  output.value = String(value);
});

set(count, get(count) + 1); // shows 1
dispose(handle);
set(count, 2); // count is 2, the page still shows 1
```

### Examples

The [examples](examples/README.md)
show how to apply stage1 to tasks such as rendering a list, cancelling a search,
and sharing a connection. Each runs on its own.

### Choosing a tier

Stage1 offers four signal tiers with different features and
performance characteristics.
Use one tier and module instance for signals and handles that work together.
All four export `signal`, `get`, `set`, `sub`, `dispose`, `list`, [`listen`](#events),
and [`lease`](#shared-resources-lease-leasescope).

<!-- prettier-ignore -->
| Import | Choose it when you need… |
| --- | --- |
| `stage1` (full) | [Owners](#owners-stage1) to dispose related work together, context, or [async tasks](#task-state) |
| `stage1/semilite` | Computed values and effects, with manual disposal |
| `stage1/lite` | Multiple subscriptions per signal, batching, or scheduled delivery |
| `stage1/ultralite` | One subscription per signal with immediate, recursive delivery |

See [the lite tiers](#the-lite-tiers) for differences in delivery and disposal.

## Reactivity

Suppose a receipt can show or hide its total. While the total is hidden,
changing a price should leave the display alone. An effect can follow just
the inputs it needs for the current view.

### Subscriptions, effects, and computed values

A subscription observes only the source you pass to `sub`. In full and semilite,
`effect(fn)` runs immediately and tracks whatever `fn` reads with `get`.
`computed(fn)` tracks reads the same way but waits for demand and caches its result.

```ts
import { computed, dispose, effect, get, set, signal } from "stage1";

const price = signal(5);
const quantity = signal(2);
const showTotal = signal(true);
const total = computed(() => get(price) * get(quantity));

const receipt = effect(() => {
  console.log(get(showTotal) ? get(total) : "hidden");
}); // 10

set(showTotal, false); // "hidden"
set(price, 6); // the effect no longer reads total
set(showTotal, true); // 12
dispose(receipt);
dispose(total);
```

Each run replaces its dependencies with the reads it made, even if it throws.
Read `s.v` for an untracked snapshot of signal `s` or use `untracked(fn)` to
exclude a group of reads. Nested effects still track. Tracking ends at `await`.

Effects and subscriptions are **runners**. Both `effect` and `sub` return an `Effect` handle.
An effect body returns `undefined` or a cleanup function. Each returned cleanup
runs once, before the next execution or on disposal, whichever comes first.
A subscription ignores its callback's return value.

### Computed values (`stage1`, `stage1/semilite`)

A computed caches a value or thrown error until its tracked inputs require
reevaluation. A getter with no dependencies keeps its first outcome.
If a computed's output still matches what a subscriber observed, that dependency
alone won't cause an update. See the [counter](examples/counter-full/counter.ts)
and [computed equality](docs/internals/signal-design.md#equality-at-a-computed-boundary).

A getter may run while Stage1 checks whether a subscriber needs to run.
Untracked reads [sample at that point](docs/internals/signal-design.md#validation-demand-decisions).
Keep getters free of side effects. Even inside `untracked`, getters must not write
or trigger signals, manage resources, or access the current owner or context.
Reading a disposed computed is unsupported. See [the caching rules](docs/internals/signal-semantics.md#comp-01).

### Batching and development checks

`set` compares with `===`. Equal writes do nothing. `NaN` differs from itself.
See [mutable data](#mutable-data) for objects changed in place.

In full, semilite, and lite, `batch(fn)` returns the result of `fn`. Writes change
storage immediately. Delivery waits for the outermost batch or runner callback
to finish. Initial calls still run immediately.

```ts
import { batch, set, signal, sub } from "stage1";

const count = signal(0);
sub(count, (value) => console.log("A", value)); // A 0
batch(() => {
  set(count, 1);
  sub(count, (value) => console.log("B", value)); // B 1
  set(count, 0);
}); // B 0
```

Only B saw `1`. A already saw `0`, so it skips the update. Stage1 compares against
each subscriber's own observations. Sibling delivery order is unspecified.

Only writes or triggers after subscription can cause another call or a scheduler
request. Lite has a [known issue with pending `NaN` values](docs/internals/signal-design.md#known-limitations-and-proposed-changes).

A subscription that changes its source can run again after it returns. An effect
suppresses immediate reruns caused by [its own writes](docs/internals/signal-semantics.md#run-02).

A throw leaves writes in place. Other eligible callbacks still run before an error
reaches the caller that released delivery. If the batch body and delivery both
throw, either error can reach the caller. To discard staged writes on failure,
use a [transaction](#transactions-stage1-stage1semilite-stage1lite).

If creating a runner throws, Stage1 disposes it. A [later failure](docs/internals/signal-semantics.md#err-01)
alone leaves it live.

[Development builds](#build-environment-js-runtime-support) catch many invalid handles
and stop runaway delivery after a million attempts in full. Large finite updates
can also hit this limit. Production drops the guard, so an endless loop can hang
the page.

### Mutable data

Mutating an object keeps its identity, so `set(s, s.v)` does nothing.

- **Lists.** Use a new array and replace changed items, e.g. `set(items, [...items.v, item])`.
  Full retains the previous array for comparison. Mutating it before copying can
  corrupt reconciliation. Development checks the retained array on the next call.
- **Buffers.** Increment a counter signal after each edit and have readers follow
  that counter. Two flips of a boolean in a batch could restore the original value.
  Alternatively publish a fresh view with `set(buf, buf.v.subarray(0))`.
- **Other in-place edits.** In full, semilite, and lite, `trigger(s)` invalidates
  existing direct observations of `s` without changing its value. A computed
  returning the same object can still satisfy its readers. An effect that
  [triggers its own input](docs/internals/signal-semantics.md#run-02) doesn't
  immediately rerun for that reason alone. Never use `trigger` to repair a mutated list.

## Ownership

In full, you can give a component's effects and subscriptions a common
lifetime. Disposing one owner stops them together. On the [lite tiers](#the-lite-tiers),
keep and dispose each handle yourself.

### Owners (`stage1`)

An effect, subscription, or scope owns the effects, subscriptions, computeds, and
scopes created while it runs. Signals have independent lifetimes. Register
additional cleanups with `defer(fn)`.

- An effect disposes its work before each rerun and on disposal.
- A subscription keeps its work across calls until disposal.
- `scope(fn)` runs once, untracked, and keeps its work until disposal. Keep
  the returned handle to dispose a root scope. For `using`, see the
  [disposable example](examples/disposable/disposable.ts).

Teardown runs newest first, with the effect or scope's returned cleanup last.
Cleanup runs untracked. During replacement the effect is current. Explicit
disposal keeps the caller's current owner. If a body outlives its handle,
[late cleanup](docs/internals/signal-semantics.md#life-01) runs under the
enclosing owner restored when the body exits.
Cleanup errors are [reported separately](#browser-support). Writes during cleanup
wait for teardown to finish before delivery, which can still throw from `dispose`.

### Attaching work to an owner later

Timers, later browser events, and code after `await` normally have no owner.
Capture `owner()` during setup. Here `listen` returns the function that removes
the listener. Each click creates a dialog scope under the component.

```ts
import { defer, listen, owner, scope, within } from "stage1";

const component = scope(() => {
  const parent = owner()!;
  const onClick = () => {
    within(parent, () => {
      scope(() => mountDialog());
    });
  };
  defer(listen(button, "click", onClick));
});
```

`within(parent, fn)` runs `fn` untracked and returns its result. If the owner
is disposed, it skips `fn` and returns `undefined`. Neither `within` nor `scope`
batches writes. Disposal doesn't interrupt running JavaScript. See
[late cleanup during `within`](docs/internals/signal-semantics.md#life-01).

### Context (`stage1`)

`context<T>()` creates a unique key. `provide(key, value)` registers a value on
the current owner. `inject(key)` searches the owner tree outwards and returns
the nearest value or `undefined`. To share a changing value, provide a signal.

```ts
import { context, effect, get, inject, provide, scope, set, type Signal, signal } from "stage1";

const Theme = context<Signal<string>>();

const page = scope(() => {
  const theme = signal("dark");
  provide(Theme, theme);
  scope(() => {
    const currentTheme = inject(Theme)!;
    effect(() => {
      document.body.className = get(currentTheme);
    });
  });
  set(theme, "light"); // the effect updates the class
});
```

Lookup follows ownership regardless of DOM placement. It tracks nothing.
An explicit `undefined` shadows ancestors. `provide` without an owner throws.
Replacing a value affects future lookups only and keeps the registration's
place in cleanup order.

If cleanup needs a value, capture it with `inject` during setup. Providing the
value before creating a child puts the child's teardown ahead of removal.
A fresh lookup still starts from the owner current during cleanup. When you
call `dispose` at the top level, there's no current owner and `inject` returns
`undefined`.

`ownerOf(handle)` returns the immediate owner or `undefined` for a root or
detached handle. Ownership stays visible until detachment, which can happen
during cleanup. See [CTX-01](docs/internals/signal-semantics.md#ctx-01).

## DOM

Stage1 works with ordinary DOM nodes. You can find them in a template or
create them directly, as in the [table example](#rendering-a-list). All four
tiers support refs, event listeners, and keyed lists.

### Refs

Mark the DOM nodes you need in a trusted HTML template. `@up` in a tag marks
the element, `@count` in place of text marks a text node, and `<!--@slot-->`
marks a comment. These markers work in both precompiled and
[standalone templates](#standalone-templates). Use unique lowercase keys starting
with a letter, then letters, digits, `_`, or `-`. Both versions of `h` parse HTML
with `innerHTML`. Write user input through `nodeValue` or `textContent`.

```ts
import { collect, effect, get, h, set, signal } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };

const count = signal(0);
const meta = compile("<p><output>@count</output><button @up>+1</button></p>");
const root = h(meta.html);
const refs = collect(root, meta.p);

refs[meta.ref.up].onclick = () => set(count, count.v + 1);
effect(() => {
  refs[meta.ref.count].nodeValue = String(get(count));
});
document.body.append(root);
```

The [Bun macro](#build-environment-js-runtime-support) records the paths to the
marked nodes. `collect` returns them in template order. Here `meta.ref.count`
is 0 and `meta.ref.up` is 1. In [standalone mode](#standalone-templates), keep
the original view when cloning and pass it to `collect` to get refs by name.

```mermaid
flowchart TD
    subgraph Standalone
        direction TB
        V["view = h(template)"] --> R["root = clone(view)"]
        R --> S["refs = collect(root, view)"]
        S --> K["refs.count"]
    end
    subgraph Precompiled
        direction TB
        C["meta = compile(template)"] --> H["root = h(meta.html)"]
        H --> P["refs = collect(root, meta.p)"]
        P --> I["refs[meta.ref.count]"]
    end
```

#### Compiling templates

- Use one root, explicit closing tags, and no nested `<template>`. The compiler
  can omit optional end tags unless you set `keepEndTags`. Check `meta.success`
  when calling `compile` directly. Non-string input or a NUL character throws
  a `TypeError`.
- Bun must know the template at build time. For interpolation, use a same-file
  constant with syntax minification enabled or wrap `compile` in your own macro.
- `compile` collapses whitespace and drops spaces beside tags. Use `&#32;` for
  a significant space or `&nbsp;` for a no-break space. `keepSpaces` retains
  spaces beside text but still drops spaces between tags. Unlike standalone
  `h`, `compile` preserves text whitespace in `pre`, `code`, `textarea`, `script`,
  and `style`.
- TypeScript infers root and ref types from a literal. Use `RefsOf<typeof meta>`
  for the collected array. For dynamic fragments or very large templates, supply
  types explicitly, e.g. `compile<{ count: Text }>(…)` and `h<HTMLParagraphElement>(meta.html)`.

#### Standalone templates

`stage1/standalone` compiles templates in the browser. Load `dist/standalone.mjs`
as a module or `dist/standalone.js` as a script for `window.stage1`. Neither
requires a build step. See the [standalone example](examples/standalone).

Use a literal with `h` for type inference. With the `html` tag, name the ref
types yourself, e.g. `collect<{ count: Text }>(root, view)`. Inference follows
the rules for `compile` and misses three differences in standalone mode.

- Write comment refs without spaces. TypeScript can infer a `slot` ref from
  `<!-- @slot -->` even though standalone `h` skips it. Use `<!--@slot-->`.
- A leading comment becomes the root.
- The ref walk skips the contents of `<template>`.

For existing trusted markup, `scan(root)` removes ref attributes and clears
comment markers. It checks the root directly, even a text root, but skips
descendant text nodes. See the [conference schedule](examples/standalone/schedule.js).

#### Updating refs

Setting a text ref's `nodeValue` keeps the node in place. A compiled text ref
starts as a space, so `:empty` won't match until you clear it. Standalone text
refs start empty. Setting an element's `textContent` replaces its children.
For optional content, keep a comment marker and call `insert(node, refs[meta.ref.slot])`.

### Events

Use `el.onclick = fn` for a handler that goes away with the element.
`listen(target, type, handler, options?)` returns a cleanup. In full,
`defer(listen(window, "resize", layout))` removes it with the owner.
On the lite tiers, keep and call the cleanup yourself.

Identical target, type, handler, and capture flag mean one native registration.
The first cleanup removes it for everyone. Use separate closures or share a
[lease](#shared-resources-lease-leasescope). Call cleanup once and leave
`options.capture` unchanged. TypeScript infers event types from the target
and name. For custom events, annotate the handler parameter or extend the
target's event map.

Synchronous dispatch inherits tracking, ownership, and batching. An effect
calling `focus()` or `click()` can track reads in listeners. Wrap the call
in `untracked` to exclude them.

#### Delegated clicks

For many distinct handlers, install one listener on a common ancestor. During
dispatch, `handleClick` follows `parentNode` from the target. It calls the first
`[ONCLICK]` handler it finds, with its node as `this`. The search stops after
checking the listener's root or reaching the end of the parent chain.

```ts
import { handleClick, ONCLICK, set, signal, sub } from "stage1";

declare global {
  interface HTMLElement {
    [ONCLICK]?: (event: Event) => false | void | Promise<void>;
  }
}

document.onclick = handleClick;

const count = signal(0);
const button = document.body.appendChild(document.createElement("button"));
button[ONCLICK] = () => set(count, count.v + 1);
sub(count, (value) => {
  button.textContent = String(value);
});
```

##### Choosing a click root

Use one listener per click path. Nested roots can invoke the same handler twice.
Share one copy of Stage1 so the `ONCLICK` symbol matches. A component can use its
own `root.onclick` or `listen(root, "click", handleClick)`. Returning `false`
can cancel the default action through `onclick`. With `listen`, call `preventDefault()`.

Call `handleClick` during dispatch, while `event.currentTarget` identifies the
listener's root. A dialog outside that root needs a listener on its own click
path. Shadow roots and iframes have separate parent chains.

A slotted node's parent chain can bypass the shadow root. If both the page
and the shadow root delegate clicks, let the page handle slotted content.
This listener handles only targets inside the shadow root.

```ts
import { handleClick, listen } from "stage1";

function listenInShadow(shadow: ShadowRoot) {
  return listen(shadow, "click", (event) => {
    if (event.target instanceof Node && shadow.contains(event.target)) handleClick(event);
  });
}
```

### Rendering a list

All four [tiers](#choosing-a-tier) export `list(parent, key, create, update?, drop?)`.
It returns a function that renders an array. Pass it to `sub` to follow a signal
of items. Each unique, stable key identifies a DOM node (row).

```ts
import { list, set, signal, sub } from "stage1";

interface Item {
  readonly id: number;
  readonly label: string;
}

const items = signal<readonly Item[]>([]);
const table = document.body.appendChild(document.createElement("table"));
const tbody = table.createTBody();

function createRow(item: Item) {
  const tr = document.createElement("tr");
  tr.insertCell().textContent = item.label;
  return tr;
}

function updateRow(tr: HTMLTableRowElement, item: Item) {
  tr.cells[0].textContent = item.label;
}

const rows = list(tbody, "id", createRow, updateRow);
sub(items, rows);

const one = { id: 1, label: "one" };
set(items, [one, { id: 2, label: "two" }]);
set(items, [{ id: 2, label: "TWO" }, one]);
```

The second write reuses both rows and changes only the label for `2`.

- `create(item)` returns a row for a new key.
- `update(row, item)` runs when a retained key gets a different item object.
- `drop(row)` runs before removal, including on clear or replacement.
  Use it to [dispose row resources](#row-lifetimes). Only its first argument is specified.

Pass a fresh array and replace changed items. Duplicate keys can leave rows behind
or skip cleanup. Disposing the subscription stops updates and leaves the DOM intact.

Give the list its own parent. Building rows can clear its children. Full temporarily
detaches a connected parent when building or replacing all rows. Put focus and
scroll state on a wrapper.

Callbacks must neither throw nor re-enter reconciliation. A failed rebuild can leave
the parent detached in production. Treat the list as unusable after failure.
With `sub(items, rows)`, writes during reconciliation change storage immediately.
Full, semilite, and lite defer delivery until the callback and any enclosing batch
finish. Ultralite can re-enter immediately. So can a direct call to `rows` when
nothing else is holding delivery.

#### Row lifetimes

In full, the subscription created by `sub(items, rows)` [owns](#owners-stage1)
the work created in `create` or `update`. Removing a row leaves that work alive.
Give each row a `scope` in `create`, store the handle on the row, and dispose it
in `drop`. Pass changes through signals in `update`. The
[Market watchlist](examples/market/watchlist.ts#L74) uses this pattern to
release a row's subscription to price changes when the row disappears.

Using `effect(() => rows(get(items)))` in full would dispose every row's
resources before each rerun, including rows the list keeps.

On the [lite tiers](#the-lite-tiers), keep the individual handles and dispose
them in `drop`. When you stop the list, dispose the remaining rows' handles too.

#### Selecting a row

##### Select by node

If a click alone determines selection, keep the selected row. For the
[table example](#rendering-a-list), one listener on `tbody` handles all rows.
[Typeahead](examples/typeahead/typeahead.ts) keeps its active option by node too.

```ts
let highlighted: HTMLTableRowElement | undefined;
tbody.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const tr = event.target.closest("tr");
  if (!tr || tr === highlighted) return;
  if (highlighted) highlighted.className = "";
  highlighted = tr;
  tr.className = "danger";
});
```

A removed row stays referenced until the next selection. A replacement with the
same key starts unselected.

##### Select by key

For keyboard or URL selection, store the key in a signal as in
[Inbox](examples/inbox/inbox.ts). Mark matching rows in `create`. On selection
changes, scan the last rendered items for the key and highlight the corresponding
row. Keep the displayed key and items separately. When a batch changes both,
either subscription can run first and `items.v` may be ahead of the DOM.

Use keys other than `NaN` for a `===` scan. On ultralite, change selection after
reconciliation. For frequent lookups in large lists, maintain a key-to-row `Map`
in `create` and `drop` as in [Market](examples/market/watchlist.ts).

## Advanced reactivity

Use scheduled runners to coalesce changes, `when` to act once on a condition,
and transactions to stage writes you may need to discard.

### Scheduled effects and subscriptions (`stage1`, `stage1/semilite`; `scheduledSub` on `stage1/lite` too)

`scheduledEffect(fn, schedule?)` and `scheduledSub(source, fn, schedule?)` run
immediately. Later changes share a pending request per runner. The default
scheduler is `queueMicrotask`. To [render a list](#rendering-a-list) on the next
frame after a change, use `scheduledSub(items, rows, requestAnimationFrame)`.

#### What happens before the callback

A pending effect keeps its cleanup until the next live run or disposal. In full,
it keeps its [children](#owners-stage1) too. In semilite, nested runners have
independent lifetimes. Other readers can still demand current computed values.

When the callback runs, Stage1 rechecks the runner's observations. Restoring
them all skips the run unless a [`trigger`](#mutable-data) still requires it.
Disposal makes the callback inert. See the [scheduling sequence](docs/internals/signal-design.md#what-a-pending-request-covers).

One callback can run a subscription several times as its writes settle.
Even the first call can trigger another before `scheduledSub` returns.
Inside a batch that follow-up waits for batch exit and can request a callback.

#### Writing a scheduler

Accept the callback without throwing or doing reactive work. Invoke it at most
once per request, later, outside batches, reactive callbacks, and computed getters.
A live runner needs the callback to make progress. You can drop the request
after disposal.

Stage1 ignores return values and can reuse callback identities. Calling an old
callback twice can consume a newer request. If you drain several requests
together, catch errors per callback so later requests still run.
See [scheduler obligations](docs/internals/signal-semantics.md#sched-01).

#### Coalescing updates on ultralite

Ultralite has no scheduler. In the signal's one subscription, render immediately
on the initial call. For later changes, request a frame only if none is pending.
Read `items.v` in the frame callback. On disposal, cancel the frame too.

### One-shot conditions (`stage1`)

Call `when(predicate, fn)` under an owner. The predicate runs immediately,
then tracks reads like an effect. Keep it pure and synchronous. A condition
that becomes true and false in one batch can go unseen.

```ts
import { get, scope, signal, when } from "stage1";

const authenticated = signal(false);
const configLoaded = signal(false);

const app = scope(() => {
  when(() => get(authenticated) && get(configLoaded), startApplication);
});
```

The watcher stops before `fn` runs untracked under the original owner. Dispose
the returned handle or the owner to cancel. An initial predicate error stops
the watcher. A later error retains reads made before the throw. An error in
`fn` is terminal.

On the lite tiers, check `source.v` first. If the predicate is false, subscribe
and dispose the subscription before acting when it becomes true. The initial
call happens before `sub` returns its handle, so the predicate must give the
same answer for the same input. See [`when` measurements](bench/suites/when/README.md).

### Transactions (`stage1`, `stage1/semilite`, `stage1/lite`)

Use `batch` for values you can validate up front. Use `transaction(fn)` when
one change depends on another and you may need to discard them together.
`tx.set` stages writes. `tx.get` reads the latest staged value or the current
committed value, untracked. Ordinary reads see only committed values.

```ts
import { get, signal, transaction } from "stage1"; // also semilite and lite

const qty = signal(1);
const price = signal(5);
const cost = signal(5);
const budget = signal(12);

const total = transaction((tx) => {
  tx.set(qty, tx.get(qty) + 1);
  tx.set(cost, tx.get(qty) * get(price));
  if (tx.get(cost) > budget.v) throw new RangeError("over budget");
  return tx.get(cost);
});
```

The call returns `10`. Repeating it would take the cost to `15`, so the throw
would leave `qty` at `2` and `cost` at `10`.

#### What a transaction can undo

On success, Stage1 publishes each signal's final value with one `set` in a
shared batch. A throw from `fn` discards only staged writes. Ordinary writes,
in-place edits, DOM changes, and external work survive. A failure during publication
can leave some writes applied. Subscriber errors leave published values committed
and may arrive after `transaction` returns if delivery is deferred.

Callbacks must finish synchronously. All handle methods throw after the outer
callback ends. Staging _n_ distinct signals takes O(n²) time in the
[current implementation](src/composables/transaction.ts). See the
[transaction suite](bench/suites/transaction).

#### Savepoints

In full, semilite, and lite, `tx.transaction(fn)` opens a savepoint on the same
handle. A successful call leaves its writes staged for the outer transaction.
If `fn` throws, the savepoint restores the staged values from before the call
and rethrows. The parent can catch the error and continue.

Calling `transaction` (or [`transact`](#compensation-stage1) in full) directly
inside another transaction starts an independent transaction that commits on
its own return.

#### Compensation (`stage1`)

Use `transact` to undo external work. Register each undo action with `tx.errdefer`
as you go. If authentication throws, this closes the connection.

```ts
import { transact } from "stage1";

transact((tx) => {
  const connection = connect();
  tx.errdefer(() => connection.close()); // close if the transaction callback throws
  authenticate(connection);
  tx.set(active, connection);
});
```

In `transact`, a [savepoint](#savepoints) also covers compensation. If the
savepoint fails, Stage1 restores the staged values, then runs only the actions
registered since entry. On success, the actions stay registered in case an
enclosing savepoint or the outer transaction fails.

```mermaid
flowchart TD
    S{Savepoint} -->|Returns| Keep[Keep staged writes and registrations]
    S -->|Throws| Undo[Restore staged values, run new compensation, and rethrow]
    Keep --> Outer{Outer callback}
    Undo -->|Parent can catch| Outer
    Outer -->|Returns| Commit[Discard registrations, then publish in one batch]
    Outer -->|Throws| Abort[Discard staged writes, run remaining compensation, and rethrow]
```

##### Commit and delivery

Compensation runs synchronously, newest first, with the error. It is untracked
and adds no batch. Never reuse the handle during compensation. Stage1 reports
compensation failures separately and propagates the original error.

The outer callback's return discards compensation before publication. Publication
and subscriber failures cannot trigger it. To close a replaced resource before
delivery, wrap the transaction and the release in a batch. See [`transact.ts`](src/composables/transact.ts).

## Async and shared resources

A search request can belong to one effect run. A connection may need to
stay open while several components use it. In both cases, decide who is
responsible for stopping the work.

### Async data (`stage1`)

A new search usually replaces the previous one. A save may need to finish
even if the user closes the view. Start saves explicitly and give them a
lifetime independent of any loads they must outlive.

<!-- prettier-ignore -->
| When a load… | Use |
| --- | --- |
| follows signals and supplies state to readers | [`task(() => load(get(key)))`](#task-state) |
| follows signals and updates the DOM | [An effect with cleanup](#loading-in-an-effect) |
| starts on a click or form submission | [`latest`](examples/sign-up/latest.ts) to replace an earlier load, with `stop` on disposal |
| runs once during setup | Return the load's cleanup from a [scope](#owners-stage1) |
| opens a stream or subscription | An effect or scope that owns the resource and closes it on cleanup |
| depends on another load | A task that returns `IDLE` until the upstream value matches the current key |

#### Loading in an effect

In full and semilite, read inputs before `await`. Keep the effect synchronous
so it can return cleanup. Give each run its own flag so an old request can't
overwrite a newer result, even if the loader ignores cancellation.

```ts
import { effect, get, signal, untracked } from "stage1";

declare function loadData(key: number, abort: AbortSignal): Promise<string>; // your async code, e.g. fetch

const id = signal(1);
const out = document.body.appendChild(document.createElement("p"));
const handle = effect(() => {
  const key = get(id);
  const controller = new AbortController();
  let live = true;

  const show = (text: string): void => {
    if (!live) return;
    live = false;
    out.textContent = text;
  };
  const showError = (error: unknown): void => show(`error: ${String(error)}`);

  try {
    untracked(() => loadData(key, controller.signal)).then(show, showError);
  } catch (error) {
    showError(error);
  }

  return () => {
    if (live) {
      live = false;
      controller.abort();
    }
  };
});
```

The `try` catches synchronous startup errors. `then(show, showError)` keeps
errors thrown by `show` separate from load failures. Either handler can reject
the returned promise. See [Typeahead](examples/typeahead/searches.ts) and
[Sign-up](examples/sign-up/check.ts).

##### Changing keys and late results

A new key can appear alongside an old value. Check the result's key before
showing it. A [scheduled effect](#what-happens-before-the-callback) keeps its
load until the next live run or disposal.

In full, you can give each key its own [scope](#owners-stage1). A subscription
keeps resources across calls, so dispose the previous request's scope yourself.
`within` alone cannot distinguish runs of one effect.

##### Resources opened by a load

Register cleanup before awaiting. Close any resource that arrives after its
run ends. Check `abort.aborted` before further writes or requests. For a live
feed, subscribe before requesting the snapshot so you don't miss updates
while waiting for it.

A listener tied to the load's `AbortSignal` can outlive the effect after
delivery. In full, use `defer(listen(…))` to end it with the owner. In semilite,
call the [listener's cleanup](#events) from the effect's returned cleanup.
Inside `within`, create resources before publishing or batch both steps.
A subscriber can dispose the owner during a write.

#### Task state

`task(() => fetchUser(get(id)))` follows `id` and returns a signal holding the
current state. Each accepted outcome replaces the record. Every record has
`status` and `value`. Read `error` only when `status === TaskStatus.Error`.

The diagram shows one run. A synchronous value or throw updates the record
immediately. A thenable puts the task in `Pending`, reusing the record if it's
already pending. Its outcome updates the task only while the run is current.

```mermaid
stateDiagram
    direction LR
    state result <<choice>>
    [*] --> result
    result --> Pending: Thenable
    result --> Ready: Value
    result --> Idle: IDLE
    result --> Error: Throw
    Pending --> Ready: Resolves to a value
    Pending --> Idle: Resolves to IDLE
    Pending --> Error: Rejects
```

`Pending` and `Error` retain the current value, even across keys. Returning
or resolving to `IDLE` restores the fallback passed to `task(fn, fallback)`
and clears errors. The fallback defaults to `undefined`. Returning `undefined`
itself produces a ready value. Subscriber failures are delivery errors, separate
from load failures.

##### Tracking and lifetime

Each task runs its loader in an effect that tracks synchronous reads. If the
loader writes one of its inputs before the first `await`, that write
[won't restart the load on its own](docs/internals/signal-semantics.md#run-02).
Normalise the key before loading. For explicit refreshes, use [`reloadable`](#reloading).

Create the task under an [owner](#owners-stage1) and dispose that owner to stop
it. Read the task in a separate effect to avoid recreating it on each result.
A rerun or disposal drops a pending load's outcome but can leave the work
running. Writing a record with `set` leaves the load in flight, so it can
overwrite local edits.

Use `TaskState<T, Fallback>` for a record, `ReadonlyTask<T, Fallback>` for a
read-only view, and `Task<T, Fallback>` for the writable signal. See
[`task.ts`](src/composables/task.ts), [optimistic sends](examples/inbox/mail.ts),
[dependent loads](examples/hacker-news/hacker-news.ts), and
[debouncing](examples/inventory/delivery.ts).

#### Cancelling a load

Return `abortable` directly from a [task](#task-state), e.g.
`task(() => abortable((abort) => fetchUser(get(id), abort)))`. If the run ends
before `abortable` delivers the result, it aborts the signal and drops the
outcome. The loader must honour the signal to stop its work. A dropped promise
stays pending, so avoid awaiting it inside another load.

Outside a task, pass both handlers. Even a synchronous result or throw reaches
its handler in a promise job, unless teardown happens first. Read the key with
`get` so the effect tracks it. Wrap the loader in `untracked` to exclude any
other signals it reads.

```ts
import { abortable, effect, get, signal, untracked } from "stage1";

declare function loadData(key: number, abort: AbortSignal): Promise<string>;

const id = signal(1);
const handle = effect(() => {
  const key = get(id);
  abortable((abort) => untracked(() => loadData(key, abort)), console.log, console.error);
});
```

See [`abortable.ts`](src/composables/abortable.ts) for the delivery rules.

#### Reloading

`reloadable` gives a loader a `reload` method. It changes a private counter
observed by every tracked caller. Normal batching applies. Use separate loaders
for independent refreshes. Here a button refreshes the user record. Disposing
the panel's [scope](#owners-stage1) stops the task and removes the listener.

```ts
import { defer, get, listen, reloadable, scope, sub, task } from "stage1";

const panel = scope(() => {
  const load = reloadable(() => fetchUser(get(id)));
  const user = task(load);
  sub(user, renderUser);
  defer(listen(button, "click", load.reload));
});
```

See [`reloadable.ts`](src/composables/reloadable.ts).

### Shared resources (`lease`, `leaseScope`)

All tiers export `lease(start)`. The returned acquisition function (`Lease`)
starts the resource on the first call. Every acquisition returns the same
release function. Call it **once per acquisition**. The last release calls
the cleanup returned by `start`. The next acquisition starts a new generation.

Here a panel and sidebar share one listener. In full, use `defer(acquire())`
on an existing owner or `scope(acquire)` for a separate handle.

```ts
import { defer, effect, get, lease, listen, scope, set, signal } from "stage1";

const dark = signal(false);
const acquire = lease(() => {
  const query = matchMedia("(prefers-color-scheme: dark)");
  set(dark, query.matches);
  return listen(query, "change", (event) => set(dark, event.matches));
});

const panel = scope(() => {
  defer(acquire()); // dispose the effect below before releasing
  effect(() => {
    show(get(dark));
  });
});
const sidebar = scope(acquire); // the scope uses the release as its cleanup
```

Choose an owner that lives as long as the consumer. A sole holder that releases
and reacquires on every effect run restarts the resource each time. See the
[market example](examples/market/market.ts).

#### Sharing owned work

An effect created by `lease` in `start` inherits the first caller's owner.
Disposing that consumer can stop the effect for everyone. In full, use
`leaseScope(provider, init)` to run `init` untracked in a new child scope
of a longer-lived provider. The numbers show the remaining acquisitions.

```mermaid
sequenceDiagram
    participant A as Panel
    participant B as Sidebar
    participant L as Lease
    participant P as Provider
    A->>L: Acquire (1)
    L->>P: Create generation 1
    B->>L: Acquire (2)
    A->>L: Release (1)
    alt Provider stays live
        B->>L: Release (0)
        L->>P: Dispose generation 1
        A->>L: Acquire (1)
        L->>P: Create generation 2
        A->>L: Release (0)
        L->>P: Dispose generation 2
    else Provider disposed first
        P->>P: Dispose generation 1
        B->>L: Release (0)
    end
```

The last release or provider disposal ends the generation. A disposed provider
prevents future starts, but every acquisition still needs a release. Keep shared
state outside `init`. For later callbacks, capture `owner()` inside `init` and
use `within` to skip work after the generation ends.

#### Teardown and errors

If startup throws, acquisition fails and can be retried. A failed `init` disposes
its owned work. A nested acquisition during startup joins the generation.
Throwing while that acquisition remains held is unsupported.

With [`lease`](src/composables/lease.ts), a cleanup error reaches the last releaser.
With [`leaseScope`](src/composables/lease-scope.ts), scope teardown handles cleanup
failures. Delivery of cleanup writes can still throw. The generation disposes its
work newest first, then calls the cleanup returned by `init`. A new generation can
start during teardown. Clear shared references only if they still point to yours.

#### Demand as a signal

To keep a connection open across a handover, let a separate effect follow a
`held` signal. Set it to `true` on first acquisition and `false` on last release.
If one batch releases and reacquires, `held` returns to `true` and the effect
skips the update. Separate callbacks can let the effect run between them.

#### Cold computeds

An evaluated computed stays linked to its sources after the last reader leaves.
Create it in `leaseScope` to unlink it at the last release. Each generation
starts with an empty cache. Reading with `get` doesn't acquire a lease.
Drop references too, since existing readers can [retain cached results](docs/internals/signal-design.md#known-limitations-and-proposed-changes).

## API and usage reference

In TypeScript, the type you expose determines which operations callers can
use on a signal. The [tier you import](#choosing-a-tier) determines which
operations are available at runtime.

### Signal types

Give callers only the operations they need.
Every signal has a read-only `.v` property. Use `set` to replace the value.

<!-- prettier-ignore -->
| Type | What the caller can do |
| --- | --- |
| `Source<T>` | Read with `get` or subscribe to a signal or computed. Available in full and semilite. |
| `Computed<T>` | Read, subscribe, or dispose. Full also supports [`ownerOf`](#context-stage1). A computed has no public `.v`. |
| `ReadonlySignal<T>` | Read with `get` or `.v` and subscribe. |
| `Signal<T>` | Read, subscribe, write `T`, and call `trigger` where available. |
| `AnySignal<T, W>` | Read `T`, subscribe, write `W`, and call `trigger` where available. |

`Signal<T>` is invariant. Declare the full write type up front, e.g.
`signal<"idle" | "ready">("idle")`. A read-only view can widen the type.
These views neither freeze values nor add runtime checks.

`AnySignal<T, W>` lets a collection share a write type. Here both signals accept `"b"`.

```ts
import { type AnySignal, set, signal } from "stage1";

const a = signal<"a" | "b">("a");
const b = signal<"b" | "c">("c");
const signals: AnySignal<string, "b">[] = [a, b];

for (const s of signals) set(s, "b");
```

`T` defaults to `unknown` and `W` to `never`. With no safe replacement, you can
still [trigger](#mutable-data) a signal where supported. See the
[pixel editor](examples/pixels/editor.ts) and [name check](examples/sign-up/check.ts).

To write to a union of signals, narrow it or give the common write type
explicitly, e.g. `set<"b">(source, "b")`. The same limits apply to transaction writes.
In full and semilite, a union such as `ReadonlySignal<number> | Computed<string>`
can also require an explicit type for `get`, `sub`, or `scheduledSub`, e.g.
`get<number | string>(source)`.

### State patterns

Group related signals in a record, e.g. `const page = { offset: signal(0), limit: signal(10) }`.
Use native accessors when a property needs validation or a batched update.

```ts
import { get, set, signal } from "stage1";

class Pager {
  readonly $offset = signal(0);

  get offset() {
    return get(this.$offset);
  }

  set offset(value: number) {
    set(this.$offset, Math.max(0, value));
  }
}

const pager = new Pager();
pager.offset = -1; // the setter clamps the value to 0
```

In full and semilite, an effect tracks reads of `pager.offset`. On every tier,
`pager.$offset.v` gives a snapshot and `sub(pager.$offset, fn)` follows changes.
Writing the signal directly bypasses the setter. Prototype accessors are
non-enumerable, so serialise values explicitly. Compare the six
[stopwatch implementations](examples/api-shapes),
including [private signals with accessors](examples/api-shapes/accessor.ts).

#### Accessor costs

A four-property class added about 70–80 B over a record of signals after Terser
or SWC minification and Brotli compression. In the [`store` benchmark](bench/README.md)
run `cloud-20261128-1011` (two-vCPU VM, Bun 1.4.5, Node 26, Chrome 159),
geometric mean access time relative to direct `get` and `set` was 1.00–1.02×
on TurboFan, 1.10× on JavaScriptCore, and 1.34× on Maglev. Keep `set` as a
statement in setters. In the JSC measurements,
`return set(…)` caused recompilation and slowed writes 2–4×.

### The lite tiers

The lite tiers have no owners. Dispose each handle yourself. A subscription
created inside an effect outlives that run unless its cleanup disposes it.

#### `stage1/semilite`

Semilite keeps full's effects, computeds, subscriptions, scheduling, `batch`,
`untracked`, `trigger`, and `transaction`. It omits scopes, context, and the
owner-based helpers. Dispose a computed to unlink it from its sources.

#### `stage1/lite` and `stage1/ultralite`

<!-- prettier-ignore -->
| Operation | Lite | Ultralite |
| --- | --- | --- |
| First call to `sub` | Runs immediately | Runs immediately |
| Write inside a callback | Delivery waits for the callback and enclosing batches to finish | Calls the next subscriber before `set` returns |
| Chain of writes | Runs in a loop | Uses stack space for each nested call |
| Subscriptions per signal | Multiple independent handles | One live subscription |
| Other operations | `batch`, `trigger`, `scheduledSub`, and `transaction` | None of these |

On ultralite, dispose the handle returned by `sub` before replacing a subscription.
Development rejects a second live subscription. Production replaces the first.
An old handle can stop its replacement because ultralite reuses the signal as the
handle. When a callback reads other signals, write those first and its source last.

Both tiers remove a subscription if its initial callback throws. In lite this
also covers errors delivering writes before `sub` returns. Later failures leave
the subscription live. Ultralite propagates errors directly. See [ERR-01](docs/internals/signal-semantics.md#err-01).

In development, semilite stops a pass after checking a million runner candidates,
lite after a million callback attempts. In production, endless loops can hang
both tiers. Recursive ultralite writes can overflow the stack.

## Compatibility and migration

Build settings control which development checks reach the browser. The
browser must provide the APIs each feature uses. If you're upgrading, see
the [migration tables](#migrating-from-the-previous-api).

### Build environment JS runtime support

[Bun macros](https://bun.com/docs/bundler/macros) precompile [templates](#refs)
at build time. Since Bun 1.5, both build interfaces default to production even
with `NODE_ENV=development`. Use `--development` to keep Stage1's checks.

```sh
bun build ./index.html --outdir=dist --development
bun build ./index.html --outdir=dist --production
```

With `Bun.build`, pass `development: true` to keep checks. For HTML imports
served by `Bun.serve`, use `bun --hot` or `development: true`. With other bundlers
the checks are enabled when `process.env.NODE_ENV !== "production"`.

To use templates without a build step, see [standalone templates](#standalone-templates).

### Browser support

Stage1 targets browser apps. Internet Explorer and server-side rendering are
unsupported. The prebuilt `dist/standalone.js` targets ES2015. Transpiling syntax
doesn't supply missing APIs. These version numbers cover individual features.

<!-- prettier-ignore -->
| Required feature | Chrome | Edge | Firefox | Safari | Opera |
| --- | --- | --- | --- | --- | --- |
| `<template>` for creating DOM nodes from HTML | 26 | 13 | 22 | 8 | 15 |
| `Symbol` for standalone templates and delegated clicks, `Map` for lists | 38 | 13 | 36 | 9 | 25 |

<!-- prettier-ignore -->
| If you use… | Check for… |
| --- | --- |
| `task` | `Promise` for async loads. Plain values and `IDLE` work without it. |
| `abortable` | [`AbortController`](https://developer.mozilla.org/en-US/docs/Web/API/AbortController#browser_compatibility) and `Promise` for async delivery |
| Standalone `html` tag | [`String.raw`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/raw#browser_compatibility) |
| `context`, `provide`, and `inject` | [`WeakMap`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/WeakMap#browser_compatibility) |
| `scheduledEffect` or `scheduledSub` | [`queueMicrotask`](https://developer.mozilla.org/en-US/docs/Web/API/Window/queueMicrotask#browser_compatibility) unless you supply a scheduler |
| `using` in the [disposable example](examples/disposable) | [`Symbol.dispose`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Symbol/dispose#browser_compatibility) |
| `store` from `stage1/legacy` | [`Proxy`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Proxy/Proxy#browser_compatibility), `Map`, and `Set` |

Without `queueMicrotask`, pass a scheduler such as `(run) => Promise.resolve().then(run)`.
A thrown error then becomes an unhandled rejection. If your bundler uses
`Symbol.for("Symbol.dispose")` as a fallback, set `Symbol.dispose` to that symbol
before initialising the disposable example.

Older browsers treat any [listener options object](https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener#browser_compatibility)
as `capture: true`. The cleanup from `listen` still matches.

Production reports cleanup failures in full and semilite and compensation failures
in full through `globalThis.queueMicrotask` and [`reportError`](https://developer.mozilla.org/en-US/docs/Web/API/Window/reportError#browser_compatibility).
If an API is missing or scheduling fails, teardown and compensation continue
without a report.

To omit production reporting from a custom build, replace the `reportLater(…)`
calls in [full](src/signal.ts), [semilite](src/semilite/signal.ts), and
[`transact`](src/composables/transact.ts) with `void 0` before bundling.
Keep the surrounding `catch` blocks so teardown and compensation still continue.

### Migrating from the previous API

#### Lists and selection

<!-- prettier-ignore -->
| Previous API | Replacement |
| --- | --- |
| `list(parent, items, key, create, update?)` | Call `const rows = list(parent, key, create, update, drop)`, then `sub(items, rows)`. The last two callbacks are optional. |
| `mark(selected, list, fn)` or `mark(selected, map, fn)` | [Track selection separately](#selecting-a-row). With a map, subscribe to `selected` and look up the row by key. |
| `dispose(list)` or `dispose(mark)` | Dispose the subscription handle or its owner. |
| `List` | The rows function has type `(items: readonly T[]) => void`. |
| Rows owned resources created in `create` | Dispose the row's handles in [`drop`](#row-lifetimes). |

#### Signals and ownership

<!-- prettier-ignore -->
| Previous API or behaviour | Replacement |
| --- | --- |
| `effect(() => { const v = get(s); untracked(() => fn(v)); })` | `sub(s, fn)` keeps its resources across calls and can run again after `fn` changes `s`. |
| `scope(fn)` batched its body | Use `scope(() => batch(fn))` to keep that timing. |
| `within(owner, fn, a?, b?)` | Capture `parent = owner()!` during setup and use `within(parent, () => fn(a, b))`. A disposed parent skips the call. |
| `holder`, `own`, `owns`, `Holder` | Create resources under a `scope` or keep individual handles. |
| `release(h)` | Dispose the saved handles in reverse order inside `batch`. |
| Sibling effects ran newest first | Sibling delivery order is unspecified. |
| Lite delivered writes inside subscription callbacks immediately | Lite waits until the callback returns. [Ultralite](#the-lite-tiers) keeps recursive delivery with one subscription per signal. |
| `Sub` in lite | `sub` returns an `Effect` handle. |
| `reactive(C)` with `declare key: V` per `$key` field | Write [accessors](#state-patterns) in the class. Use a getter alone for a computed. The accessors are non-enumerable and you control when the constructor runs. |

#### Events, templates, and legacy imports

- Replace `setupSyntheticClick()` and `removeSyntheticClick()` with
  `const off = listen(document, "click", handleClick)` and `off()`.
- `stage1/browser` became `stage1/standalone`. The bundles are now
  `dist/standalone.js` and `dist/standalone.mjs`.
- `stage1/legacy` retains the old click helpers and `store`. Import `reconcile`
  from `stage1/legacy/reconcile/keyed` or replace `keyed` with `non-keyed`,
  `reuse-nodes`, or `reuse-lite`.

## Project

### Contributing and internals

See [signal semantics](docs/internals/signal-semantics.md) for guarantees
and [signal design](docs/internals/signal-design.md) for implementation limits.
Contributors can also refer to the [glossary](docs/internals/GLOSSARY.md) and [code conventions](docs/internals/conventions.md).

### TODO

- Decide which template runtimes to keep
- Document the DOM utilities
- Add more tests
- Compare Stage1 with `stage0` and other JS frameworks
- Submit to <https://github.com/krausest/js-framework-benchmark>

### Bugs

Report any bugs you encounter on the [GitHub issue tracker](https://github.com/maxmilton/stage1/issues).

### Changelog

See [releases on GitHub](https://github.com/maxmilton/stage1/releases).

### Credits

Originally started as a fork of <https://github.com/Freak613/stage0>.

### License

[MIT License](LICENSE) · © [Max Milton](https://maxmilton.com)
