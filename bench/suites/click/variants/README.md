# Click suite variants: the adapter contract

One file per variant, `variants/<name>.ts`; every file not starting with `_` or `.` is a variant.
Each imports the library as `stage1/src/…` (the root tree's, or `--root`'s: tool/bundle.ts
`rootPlugin`):

| variant        | listens on  | design                                                                                            |
| -------------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `document`     | the page    | `document.onclick = handleClick`, `el[ONCLICK] = fn`: what an app writes (base)                   |
| `lease`        | the page    | `listen(document, "click", handleClick)` under a `lease` that each root acquires                  |
| `root`         | each root   | `root.onclick = handleClick`                                                                      |
| `listen`       | each root   | `listen(root, "click", handleClick)`, its cleanup deferred                                        |
| `onclick`      | the element | `el.onclick = fn`: no dispatcher                                                                  |
| `listener`     | the element | `el.addEventListener("click", fn)`: no dispatcher                                                 |
| `owned`        | the element | `defer(listen(el, "click", fn))`: no dispatcher, a cleanup per element                            |
| `closest`      | each root   | one handler per root, found with `closest("button")`: nothing per element                         |
| `bounded`      | each root   | stage1's boundary as a `while` with a `break` (not adopted)                                       |
| `bounded-lazy` | each root   | `bounded`, reading `event.currentTarget` only when the target itself has no handler (not adopted) |
| `unbounded`    | each root   | `listen` with a walk that does not stop at the root (stage1's before)                             |
| `marked`       | each root   | `listen` with a mark on the event, so it is handled once (not adopted)                            |
| `path`         | each root   | `listen` over `event.composedPath()` instead of walking `parentNode`s (not adopted)               |

Adapter exports (all required):

| export                     | does                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `meta`                     | `{ listens, handlers, plain, shadow }` (groups.ts `Meta`): what it cannot run is n/a    |
| `start()`                  | listens for the whole page, once, before anything is mounted                            |
| `attach(element, handler)` | gives an element a click handler                                                        |
| `mount(root)`              | starts handling the clicks in a component's own element; returns the cleanup            |
| `dispatch(event)`          | what the variant's listener calls (the walk group; `noop` where there is no dispatcher) |

Rules:

- Importing a variant does nothing: the suite reads `meta` in Bun, which has no DOM, and a page's
  listener belongs to `start` or `mount`.
- Write the adapter the way app code would be: its functions are the only click sites the cases use.
- A variant runs a case only as the same work (groups.ts `unrunnable`). `walk_*` needs a dispatcher
  that runs on a plain `{ target, currentTarget }` (`plain`); `replace` needs `attach` to replace a
  handler, where `listener` and `owned` add another; `closest` has one handler per root, so it runs
  only the cases whose elements share one; `elements` needs clicks handled in a shadow root, which a
  listener on the page sees only as clicks on its host, and which has no `onclick` property.
- Size (`bench.ts size click`): the text above the `// ── adapter ──` line is what would ship, so it
  exports `start`, `attach` and `mount` and nothing else.
