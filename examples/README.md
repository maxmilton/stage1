# Stage1 examples

Install dependencies at the repository root with `bun install --frozen-lockfile`. Start an app with `bun start` from its directory, or start the gallery with `cd examples && bun start` and open [localhost:3000/examples/](http://localhost:3000/examples/). The development gallery rebuilds the current app on page reload. Individual Bun HTML entry points support hot reload and serve the app's own shell.

Run `bun run build` in an app directory for its standalone `dist/`. Run the same command from `examples/` for the entire static gallery in the repository's `dist/examples/`. If building the library too, build it first because the library build clears `dist/`. From `examples/`, use `bun run preview` to check the static output and deep links locally.

The [catalogue](gallery/catalogue.ts) defines the gallery entries, order and navigation. App pages display the signal tier, experimental API status when applicable, library version, Git description and a source link pinned to the build commit. Source links resolve after that commit is on GitHub.

## Recipes

| Pattern                                      | Examples                                                                                                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full, lite and ultralite                     | Counter ([full](counter-full/), [lite](counter-lite/), [ultralite](counter-ultralite/)) and shopping cart ([full](cart-full/), [lite](cart-lite/), [ultralite](cart-ultralite/))                                      |
| Signals, derivations and keyed DOM           | [TodoMVC](todo-mvc/), [Tic-Tac-Toe](tic-tac-toe/), [Hacker News reader](hacker-news/), [list selection](list-selection/)                                                                                              |
| Mutable data and scheduled subscriptions     | [Mutable data recipes](mutable-data/), [particle simulation](particles/)                                                                                                                                              |
| State and transactions                       | [Pagination](pagination/), [transactional order editor](transaction-order/)                                                                                                                                           |
| Ownership, context and disposal              | [Scoped dialog and portal](scoped-dialog/), [deterministic disposal](disposable/), [one-shot readiness](one-shot-condition/)                                                                                          |
| Async UI and fixture failures                | [Load once](async-once/), [switch profiles](async-profile/), [search](async-search/), [dependent requests](dependent-requests/), [optimistic todos](optimistic-todos/), [debounced validation](debounced-validation/) |
| Shared lifetimes and progressive enhancement | [Live dashboard](live-dashboard/), [storefront islands](islands/)                                                                                                                                                     |
| Runtime templates and interop                | [Standalone templates](standalone-templates/), [React](react-counter/), [Preact](preact-counter/), [Web Components](web-components/), [signal adapters](signal-adapters/)                                             |

The standalone demo serves its JavaScript unchanged and resolves the prebuilt Stage1 template module through an import map. The storefront works as a static catalogue with stock snapshots when JavaScript is disabled. The stock controls load as a separate module when the details open. Async examples use local fixtures so every demo can be served by a static host.

## Validation and measurements

From the repository root, `bun run test` runs the unit and behavioural tests, including relocated example tests. `bun run test:examples` exercises the development and static galleries in Chromium. Install the test browser with `bun playwright install --no-shell chromium`. To use an existing executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its absolute path.

The static index and `dist/examples/sizes.json` report raw JavaScript bytes, Brotli bytes at quality 11 (compressed individually and summed), and total emitted app bytes before gallery navigation. Lazy chunks count toward emitted bytes. Dependencies bundled with an app count toward that app's bytes. These figures are suitable for comparing the three counter and cart bundles.

## Static hosting

The manual [GitHub Pages workflow](../.github/workflows/examples-pages.yml) builds and deploys the gallery at the site's `/examples/` path. Set the repository's Pages publishing source to GitHub Actions before dispatching the workflow. The build uses relative app and asset links, so the same output can also be served from a project path or another static host. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
