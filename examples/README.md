# Stage1 examples

Install dependencies at the repository root with `bun install --frozen-lockfile`. Start an app with `bun start` from its directory, or start the gallery with `bun run examples` from the repository root or `bun start` from `examples/` and open [localhost:3000/examples/](http://localhost:3000/examples/). The development gallery rebuilds the current app on page reload. Individual Bun HTML entry points support hot reload and serve the app's own shell.

Run `bun run build` in an app directory for its standalone `dist/`. Run the same command from `examples/` for the entire static gallery in `examples/dist/`. App builds and the library build use their own output directories. From `examples/`, use `bun run preview` to check the static output and deep links locally.

The [catalogue](gallery/catalogue.ts) defines the gallery entries, order and navigation. From `examples/`, use `bun run readme` to regenerate the list below or `bun run readme --check` to check for drift. App pages display the signal tier, experimental API status when applicable, library version, Git description and a source link pinned to the build commit. Source links resolve after that commit is on GitHub.

## Recipes

<!-- catalogue:start -->

### Async data

- [Load a profile once](async-once/) — Ignore late results after disposal.
- [Switch profiles](async-profile/) — Cancel superseded requests and refresh the current profile. Uses an experimental API.
- [Search a catalogue](async-search/) — Keep existing results while a cancellable search runs.
- [Dependent requests](dependent-requests/) — Load an author and then their posts. Uses an experimental API.
- [Optimistic todos](optimistic-todos/) — Show a write immediately and roll back on failure.
- [Debounced username validation](debounced-validation/) — Validate after typing pauses.

### State and lists

- [Paginated catalogue](pagination/) — Use native accessors over signals and batch page changes.
- [Select a list row](list-selection/) — Keep selection by key across filtering and reordering.
- [Mutable data recipes](mutable-data/) — Trigger after an in-place write or bump an explicit version.
- [Particle simulation](particles/) — Update structure-of-arrays state and schedule canvas draws.
- [Transactional order editor](transaction-order/) — Stage multiple writes and isolate optional work with a savepoint.

### Lifetimes

- [One-shot readiness gate](one-shot-condition/) — Run a subscription only on the first matching value.
- [Deterministic disposal](disposable/) — Tie scope disposal to a using declaration.
- [Start when dependencies are ready](full-readiness/) — Wait for a tracked condition over two signals, then start once.

### Tier comparisons

- [Counter · full](counter-full/) — Increment, decrement and display a derived value.
- [Counter · lite](counter-lite/) — Increment, decrement and display a derived value.
- [Counter · ultralite](counter-ultralite/) — Increment, decrement and display a derived value.
- [Shopping cart · full](cart-full/) — Update a four-product cart with keyed rows, removals and totals.
- [Shopping cart · lite](cart-lite/) — Update a four-product cart with keyed rows, removals and totals.
- [Shopping cart · ultralite](cart-ultralite/) — Update quantities and totals with equivalent controls.

### Applications

- [TodoMVC](todo-mvc/) — Persist tasks, filter by route and reconcile keyed rows.
- [Tic-Tac-Toe](tic-tac-toe/) — Derive turn and winner from a board with move history.
- [Hacker News reader](hacker-news/) — Browse paginated feeds, dependent comments and user profiles with cancellable fixtures.

### Composition

- [Progressively enhanced storefront](islands/) — Adopt static HTML and give the lazy stock controls an explicit lifetime.
- [Scoped dialog and portal](scoped-dialog/) — Connect a portalled dialog to context and disposal in its logical owner.
- [Shared live-data dashboard](live-dashboard/) — Share one feed and stop it when the last consumer leaves. Uses an experimental API.

### Integrations

- [Standalone runtime templates](standalone-templates/) — Clone a runtime-compiled template from native browser modules.
- [Stage1 in React](react-counter/) — Connect React to a Stage1 snapshot using useSyncExternalStore.
- [Stage1 in Preact](preact-counter/) — Connect Preact to a Stage1 snapshot using useSyncExternalStore.
- [Stage1 in a web component](web-components/) — Own subscriptions and listeners for the connected lifetime of a custom element.
- [Signal API adapters](signal-adapters/) — Compare familiar signal and store API shapes and bridge Preact Signals and RxJS.
- [Bundled Stage1 templates](standalone-bundled/) — Compare runtime template compilation with a build-time macro.

<!-- catalogue:end -->

The native-module template demo serves its JavaScript unchanged and resolves the prebuilt Stage1 module through an import map. The bundled TypeScript demo compares runtime compilation with Bun's build-time macro. The storefront works as a static catalogue with stock snapshots when JavaScript is disabled. The stock controls load as a separate module when the details open. Async examples use local fixtures so every demo can be served by a static host.

## Signal adapter semantics

The callable, tuple, writable, shallow-ref, accessor and store shapes all read and write the same Stage1 lite signal. They illustrate API shape. Store subscriptions report the previous and next values, starting with the first change. The class accessor exposes its underlying `$value` signal for explicit subscriptions.

The Preact Signals bridge starts from the current value and forwards changes in both directions. The RxJS observable sends the current value synchronously on each subscription, then forwards Stage1 updates until unsubscribe. Stage1 lite batches its own delivery. Preact's dependency tracking and batching apply to its own graph, and its equality rules apply to values it receives. Svelte runes require a compiler, while the accessor example uses ordinary JavaScript.

## Validation and measurements

From the repository root, `bun run test` runs the unit and behavioural tests, including relocated example tests. `bun run test:examples` exercises the development and static galleries in Chromium. Install the test browser with `bun playwright install --no-shell chromium`. To use an existing executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its absolute path.

The static index, individual pages and `examples/dist/sizes.json` report raw and Brotli JavaScript bytes across all emitted chunks, plus raw and Brotli initial payload bytes. Initial payload covers the emitted HTML and its static local dependency graph. JSON also includes the total size of all emitted assets. Counts use UTF-8 bytes for text and Brotli quality 11 per asset, summed after compression. Bun minifies browser JavaScript with `process.env.NODE_ENV` set to `production`. Measurements include bundled dependencies and the emitted HTML and CSS where applicable. The native-module demo serves its app JavaScript verbatim. Gallery navigation, source maps and remote requests are excluded.

## Static hosting

The manual [GitHub Pages workflow](../.github/workflows/examples-pages.yml) builds and deploys the gallery at the site's `/examples/` path. Set the repository's Pages publishing source to GitHub Actions before dispatching the workflow. The build uses relative app and asset links, so the same output can also be served from a project path or another static host. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
