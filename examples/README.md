# stage1 examples

Pick a task below and open the example that interests you. Each application runs on its own.

<a id="start-here"></a>

## Run the gallery

From the repository root, build stage1 and start the gallery.

```sh
bun install
bun run build
cd examples
bun install
bun run gallery
```

The gallery rebuilds each example when you open its page. Run `bun run gallery:build` to write the gallery to `dist/`.

## Run one example

To try the full counter without building the gallery, start from the repository root.

```sh
cd examples
bun install
cd counter-full
bun start
```

Open the printed URL and press **+1**. The count changes from 0 to 1 and you can now subtract 1.
Follow the same steps with any example folder. [Standalone](standalone/) also needs the library
build from the gallery setup.

Run `bun run build` in an example's directory for a production build in its own `dist/`.
Standalone serves its files directly.

## Find your way through the code

1. Follow **Try this** on the page, then read **How it works**. On a narrow screen the notes sit
   below the application.
2. Open the file linked in the catalogue. Look for the value the interaction changes and the code
   that reads it. In the [full counter](counter-full/counter.ts), follow `up.onclick` to `set`, then
   find the effect that reads `count` and writes the number into the page.
3. Open `index.html` to see the page and find its entry script. Most examples use `main.ts` to
   connect the application to the page. A fake server or feed runs locally so you can try delays,
   failures, and retries without an account.

The four counters and two carts let you compare [signal tiers](../README.md#signals-and-lists).
Each tier has its own import path and set of operations. See [disposable.ts](disposable/disposable.ts)
for how to use a `using` declaration to dispose of a handle when you leave a block.

### Copy or test an example

The [shared folder](_shared/) holds the gallery code, shared tests, and styles. If you move an
example, keep [theme.css](_shared/theme.css) in a sibling folder called `_shared/`, or remove its
stylesheet link. This checkout resolves stage1 from the library source. Outside it, install
`stage1` in your project and use your project's TypeScript configuration. [Seats](seats/) also
uses Preact.

After installing dependencies in both the repository root and this directory, run
`bun test counter-full` here to run the counter's tests. Substitute another folder name to
test that example. With the library built and Playwright's Chromium and Firefox installed,
`bun run test:e2e` builds and tests the public site.

<a id="smaller-tiers"></a>

## Update a counter

- [Counter, ultralite](counter-ultralite/) — The ultralite counter moves up or down by 1, 5, or 10. Each signal has one subscription that updates the page immediately. Read [`counter.ts`](counter-ultralite/counter.ts) first.
- [Counter, lite](counter-lite/) — The lite counter lets you choose how much to add or subtract. Reset uses `batch` so both subscriptions see the new count and step together. Read [`counter.ts`](counter-lite/counter.ts) first.
- [Counter, semilite](counter-semilite/) — The semilite counter prevents negative counts. A computed value decides when to enable the subtraction button. Read [`counter.ts`](counter-semilite/counter.ts) first.
- [Counter, full](counter-full/) — The full counter has an adjustable step and a reset button. One scope groups the effects that update the display and controls. Read [`counter.ts`](counter-full/counter.ts) first.

## Render lists and history

- [Tic-tac-toe](tic-tac-toe/) — This tic-tac-toe game lets you go back and play a different move. One signal holds the move history and your position in it. Read [`tic-tac-toe.ts`](tic-tac-toe/tic-tac-toe.ts) first.
- [Cart, lite](cart-lite/) — The lite cart lets you add and remove items from a tea order. Two subscriptions to one signal keep the product rows and total in sync. Read [`cart.ts`](cart-lite/cart.ts) first.
- [Cart, full](cart-full/) — The full cart tracks your tea order. A computed value tells you how much more to spend for free delivery. Read [`cart.ts`](cart-full/cart.ts) first.
- [TodoMVC](todomvc/) — TodoMVC is a to-do list that saves your tasks between visits. Separate signals track the tasks and the current filter, so switching filters leaves the saved list alone. Read [`todomvc.ts`](todomvc/todomvc.ts) first.

<a id="everyday-patterns"></a>
<a id="pages"></a>

## Handle forms and requests

- [Dialog](dialog/) — This team directory opens a dialog to edit a member’s details. Closing the dialog ends its scope and tells the directory whether you saved or cancelled. Read [`dialog.ts`](dialog/dialog.ts) first.
- [Sign-up](sign-up/) — This sign-up form checks usernames as you type. Computed values tell the form whether the name is free and the passwords match. Read [`sign-up.ts`](sign-up/sign-up.ts) first.
- [Typeahead](typeahead/) — This shopping list suggests products as you type. An effect cancels the previous search when you change the query. Read [`searches.ts`](typeahead/searches.ts) first.
- [Inventory](inventory/) — A stockroom app checks incoming deliveries. A transaction lets you accept the lines that fit on the shelves and reject the rest. Read [`stock.ts`](inventory/stock.ts) first.
- [Inbox](inbox/) — This email inbox gives you five seconds to undo a send. A computed value merges pending messages with mail from the server. Read [`mail.ts`](inbox/mail.ts) first.
- [Hacker News reader](hacker-news/) — The Hacker News reader shows stories, comments, and user profiles. Each page has a scope that cancels unfinished requests when you leave. Read [`hacker-news.ts`](hacker-news/hacker-news.ts) first.

<a id="live-and-shared"></a>

## Share state and connections

- [Storefront](storefront/) — This tea shop has separate pages for products and the cart. Scripts on each page share a cart signal, and `localStorage` keeps tabs in sync. Read [`storefront.ts`](storefront/storefront.ts) first.
- [Market](market/) — This dashboard shows live prices in a watchlist, a portfolio, and a chart. Leases let all three share one connection to the price feed. Read [`market.ts`](market/market.ts) first.
- [Logs](logs/) — This log viewer streams messages from a checkout service. A scheduled subscription uses `requestAnimationFrame` to show several batches in one paint. Read [`logs.ts`](logs/logs.ts) first.

<a id="documents"></a>

## Edit data

- [Cells](cells/) — This spreadsheet supports formulas that refer to other cells. Computed values track those references and recalculate formulas when their inputs change. Read [`sheet.ts`](cells/sheet.ts) first.
- [Pixels](pixels/) — This pixel editor previews your strokes as you draw. A scope for each stroke lets you cancel it without losing earlier work. Read [`editor.ts`](pixels/editor.ts) first.

## Game of Life

- [Signal per cell](life-cell/) — This simulation of Conway’s Game of Life shows how many cells it recalculates each generation. Each cell has its own signal and a computed next state. Read [`cells.ts`](life-cell/cells.ts) first.
- [Signal per tile](life-tile/) — This Game of Life simulation adds tiles as the pattern spreads. One signal per tile tells its neighbours when its cells change. Read [`world.ts`](life-tile/world.ts) first.
- [Signal per board](life-board/) — This Game of Life simulation can advance 100 generations per frame. The canvas follows one signal for the whole board and draws only the last generation in each `batch`. Read [`bits.ts`](life-board/bits.ts) first.

<a id="with-other-technology"></a>

## Integrate with other code

- [Standalone](standalone/) — This conference schedule shows local times and saves your favourite talks. The browser loads `stage1/standalone` directly without a bundler. Read [`schedule.js`](standalone/schedule.js) first.
- [Issues](issues/) — This issue form uses custom elements to pick labels and assignees. A lease lets the two pickers share one request. Read [`picker.ts`](issues/picker.ts) first.
- [Seats](seats/) — A ticket booking form pairs a Stage1 seat map with a Preact order summary. Signal subscriptions keep the two in sync. Read [`seat-map.ts`](seats/seat-map.ts) first.
- [API shapes](api-shapes/) — Six stopwatches demonstrate different ways to read and write Stage1 signals. A single effect counts how many watches are running. Read [`plain.ts`](api-shapes/plain.ts) first.
