# stage1 examples

Small applications, each runnable on its own and each with one lesson. Each line below says what one
does, which parts of stage1 it uses for that, and which of its files to read first. If you are new to
stage1, take "Start here" in order. The rest can be read in any order.

Install once, in this directory: `bun install`. Then, in an example's directory, `bun start` runs it
with Bun's dev server and `bun run build` writes a production build to its `dist/` (`standalone/` has
no build). The gallery is every example on one site, each linked to the others: `bun run gallery`
serves it, building an example again whenever its page loads, and `bun run gallery:build` writes it
to `dist/`. The gallery and `standalone/` need the library built first: `bun install` and
`bun run build` in the repository root.

The examples share one stylesheet, `_shared/theme.css`. An example copied out of this directory needs it in
a sibling directory called `_shared`, or its `<link>` removed.

Each example's tests sit beside its code: `bun test <name>` runs them, and `bun run test:e2e` builds
the gallery and runs the browser tests on it. Both need the repository root's `bun install`.

`disposable/` is not an example: it is the init code that makes stage1's handles work with `using`
(README "Owners"), to copy.

## Start here

- [Counter, full](counter-full/): a count and its step, on the full tier: signals hold the state, a `computed` derives from them, `effect`s show both, and a `scope` ends it all. Read [`counter.ts`](counter-full/counter.ts) first.
- [Cart, full](cart-full/): a list whose totals are computed, never stored: `list` over one signal of immutable lines, and `computed` for the sums. Read [`cart.ts`](cart-full/cart.ts) first.
- [Typeahead](typeahead/): search as you type, with one request per pause, cancelled when the query changes: an `effect` and its cleanup, and `trigger` to retry. Read [`searches.ts`](typeahead/searches.ts) first.

## Smaller tiers

- [Counter, semilite](counter-semilite/): the same counter on the semilite tier: `computed` and `effect`, without owners. Read [`counter.ts`](counter-semilite/counter.ts) first.
- [Counter, lite](counter-lite/): the same counter on the lite tier: Reset uses `batch` so both subscriptions see the new count and step. Read [`counter.ts`](counter-lite/counter.ts) first.
- [Counter, ultralite](counter-ultralite/): the same counter on the ultralite tier: one subscription per signal and no `batch`, so the count's subscription sees the old step during Reset. Read [`counter.ts`](counter-ultralite/counter.ts) first.
- [Cart, lite](cart-lite/): the same cart on the lite tier: a second subscription adds the lines up. Read [`cart.ts`](cart-lite/cart.ts) first.
- [Tic-tac-toe](tic-tac-toe/): a game whose rules are pure functions, apart from the page: one signal and one subscription, on the ultralite tier. Read [`tic-tac-toe.ts`](tic-tac-toe/tic-tac-toe.ts) first.
- [TodoMVC](todomvc/): the classic todo app, saved in the browser: the rows, the footer, and localStorage each subscribe to one signal of todos, on the lite tier. Read [`todomvc.ts`](todomvc/todomvc.ts) first.

## Everyday patterns

- [Dialog](dialog/): ask a question in a modal dialog and wait for the answer: a `scope` per dialog, made `within` the page that asks, and `inject` for who is signed in. Read [`dialog.ts`](dialog/dialog.ts) first.
- [Inbox](inbox/): send mail with time to undo, while the list stays right: a `task` for the server's list, a `scope` per send, and a `computed` over both. Read [`mail.ts`](inbox/mail.ts) first.
- [Sign-up](sign-up/): a form the browser validates, with the two rules it cannot: `computed` and `effect` hand it the verdicts, on the semilite tier. Read [`sign-up.ts`](sign-up/sign-up.ts) first.
- [Inventory](inventory/): receive a delivery in which a wrong line fails alone: a `transaction` with a savepoint per line, and a preview that is the same receipt thrown away. Read [`stock.ts`](inventory/stock.ts) first.

## Live and shared

- [Market](market/): live prices over one connection, open only while something shows them: `lease`, a `scope` per row, and a chart in a window of its own. Read [`market.ts`](market/market.ts) first.
- [Logs](logs/): a fast stream of log lines, painted at most once a frame: data changed in place, `scheduledSub`, and a fixed pool of rows, on the lite tier. Read [`logs.ts`](logs/logs.ts) first.
- [Storefront](storefront/): pages that work without JavaScript, with three islands that share one cart: a module they all import holds it, on the lite tier. Read [`storefront.ts`](storefront/storefront.ts) first.

## Documents

- [Cells](cells/): a spreadsheet in which an edit recalculates only the cells that depend on it: a signal per formula, a `computed` per value, and DOM only for the rows in view. Read [`sheet.ts`](cells/sheet.ts) first.
- [Pixels](pixels/): a pixel editor with undo: `trigger` for an image changed in place, a `scope` per stroke that rolls back unless it commits, and a `scheduledEffect` that paints. Read [`editor.ts`](pixels/editor.ts) first.

## Game of Life

- [Signal per cell](life-cells/): Conway's game, in which a step works out only the cells next to a change: a signal and a `computed` per cell, and one `batch` per step so that every cell changes at once, on the semilite tier. Read [`cells.ts`](life-cells/cells.ts) first.
- [Signal per tile](life-unbounded/): the same game on a plane with no edges, in a view that follows the population: a tick and a `computed` per tile of cells, made `within` the page's scope as the population spreads and disposed behind it, and a `computed` for the view. Read [`world.ts`](life-unbounded/world.ts) first.
- [Signal per board](life-bits/): the same game on a board a hundred times larger, at up to a hundred generations a frame: no signal holds a cell, one tick counts the updates, and a canvas follows it, once a `batch`. Read [`bits.ts`](life-bits/bits.ts) first.

## Pages

- [Hacker News reader](hacker-news/): a reader in which each route is a page with its own loads: a `scope` per page, `task`, `reloadable`, and `abortable`. Read [`hacker-news.ts`](hacker-news/hacker-news.ts) first.

## With other technology

- [Seats](seats/): a seat map drawn by stage1 inside a Preact app: one model outside both, followed with `sub` and `computed`, and a `lease` on the live sales. Read [`seat-map.ts`](seats/seat-map.ts) first.
- [Issues](issues/): a form control as a custom element: its value and DOM are made once, and a `lease` holds the shared lists while it is connected. Read [`picker.ts`](issues/picker.ts) first.
- [Standalone](standalone/): a conference schedule that works without its script, which adds stars and local times: `stage1/standalone`, with no build step. Read [`schedule.js`](standalone/schedule.js) first.
- [API shapes](api-shapes/): one stopwatch written in six API shapes: stage1's own, and those of alien-signals, Preact Signals, Solid, Svelte, and Zustand, all in one graph. Read [`plain.ts`](api-shapes/plain.ts) first.
