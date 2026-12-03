# The click suite

What click handling costs through stage1's `handleClick` (`src/events.ts`) and without it: setting a
handler, the click that reaches it, and the component that holds both. Columns are `variants/*.ts`
(variants/README.md has the adapter contract):

| variant        | what it is                                                                              |
| -------------- | --------------------------------------------------------------------------------------- |
| `document`     | one `handleClick` on the page, `document.onclick`, as an app writes it (the base)       |
| `lease`        | one `handleClick` on the document, through a `lease` each root acquires                 |
| `root`         | a `handleClick` per root: `root.onclick`                                                |
| `listen`       | a `handleClick` per root: `listen(root, "click", handleClick)`                          |
| `onclick`      | `el.onclick = fn` on every element                                                      |
| `listener`     | `el.addEventListener("click", fn)` on every element                                     |
| `owned`        | `defer(listen(el, "click", fn))` on every element                                       |
| `closest`      | one handler per root, found with `closest`: for elements that share it                  |
| `bounded`      | stage1's boundary as a `while` with a `break` (not adopted)                             |
| `bounded-lazy` | `bounded`, reading the root only after the target itself missed (not adopted)           |
| `unbounded`    | `listen` with a walk that does not stop at the root (stage1's before)                   |
| `marked`       | `listen` that marks the event, so two listeners on its way handle it once (not adopted) |
| `path`         | `listen` over `event.composedPath()` (not adopted)                                      |

`document`, `root`, `listen` and `lease` run **the shipped `handleClick`**, imported from
`src/events.ts`, so they follow it when it changes; every other dispatcher is written out in its
variant. Weigh a dispatcher with `listen` as the base: those columns listen as it does and differ
only in the walk (`document` and `root` listen through `onclick`, which alone costs Chrome 5–8% per
click):

```sh
bun $T run click listen unbounded bounded bounded-lazy marked path --mode=confirm --rounds=9 --cases='^(walk|event)'
```

`bun $T run click` runs `document root onclick listener` (timed modes add `document~aa`).

**It needs a DOM**, the only suite that does: page engines only, and its default engines are `chrome`
and `chrome-maglev` instead of the tool's four. On `bun` or `node` every group stops with an error.
Firefox and WebKit run it as information engines.

## Groups and cases

| group   | case                                      | ops (per sample) | what one op is                                                                   |
| ------- | ----------------------------------------- | ---------------- | -------------------------------------------------------------------------------- |
| `walk`  | `walk_hit0`, `walk_hit3`, `walk_hit16`    | calls            | the dispatcher alone, the handler 0, 3 or 16 elements above the target           |
|         | `walk_miss8`, `walk_miss40`               | calls            | no handler, the root 8 or 40 elements below `<body>`                             |
| `event` | `event_hit0`, `event_hit3`, `event_hit16` | clicks           | a click constructed and dispatched, the handler 0, 3 or 16 elements up           |
|         | `event_miss8`                             | clicks           | no handler                                                                       |
|         | `event_outside`                           | clicks           | a click 14 elements deep, in no root                                             |
|         | `event_list`                              | clicks           | an icon in one of 2000 handled buttons, in turn                                  |
|         | `event_islands`                           | clicks           | an icon in the one handled button of 100 roots, in turn                          |
| `mount` | `attach`                                  | handlers         | a closure set on an element that has none                                        |
|         | `replace`                                 | handlers         | a function set on one of 1000 elements that have one                             |
|         | `rows`, `rows_shared`                     | rows             | a row cloned, two handlers set (closures, or two functions for all), and shown   |
|         | `unmount`                                 | rows             | `rows` taken down: its owner disposed and its DOM dropped                        |
|         | `widget`, `island`                        | components       | 1 or 20 handled buttons in a root, made in a scope, shown, and disposed          |
| `app`   | `cart`                                    | carts            | a keyed list of 200 lines × 3 handlers, 100 clicks that reconcile it, disposed   |
|         | `table`                                   | tables           | 100 × 10 handled cells, 200 clicks, disposed                                     |
|         | `elements`                                | elements         | a web component with three handled buttons in its shadow root, shown and clicked |

Reading it:

- **Clicks are 2–4 µs and most of that is the browser's.** A person makes a few a second, so the
  event group says which forms are out of line, not which to pick; the mount group is what a page
  pays for.
- Clicks are untrusted (`dispatchEvent`): the path and the listeners are a real click's, the hit
  test and the default action are not timed. Nothing reads layout.
- Every case counts its handlers' calls and stops with an error when they are not what its clicks
  must give (the mount group makes none). A column that cannot run a case as the same work is n/a
  there (variants/README.md).
- **The dispatcher has seen more element types than inline caches hold** before any case runs, as
  an app's has (cases.ts `seeShapes`). Without that, a walk that ends at its root stays within
  Firefox's 6 and JSC's 8 shapes while one that goes on to `<body>`, `<html>` and the document does
  not, and a bounded walk read 11× faster at a miss where it is 2–3×.
- Blink's own memory is not in `performance.memory`, so the suite has no mem group: a listener lives
  outside the JS heap. Measured apart through the DevTools protocol (`Runtime.getHeapUsage`, which
  splits V8's heap from Blink's, around 20 000 handlers set on buttons), Chrome 159 spends 16–20 B
  on an `ONCLICK` handler and 168 B on `onclick` or `addEventListener`, besides the handler itself.

Sizes aim at ~10 ms per sample on `document`; Firefox and WebKit share one size, so WebKit's samples
are shorter. Every bundle first calls `prelude.ts`, the lease suite's core state.

## Running

```sh
T=bench/tool/bench.ts
bun $T run click --mode=smoke                              # document root onclick listener
bun $T plan click --target=geo:2%
bun $T run click document root listen lease onclick listener owned closest --mode=confirm --rounds=9 --cases='^(?!walk|event)'
bun $T run click listen unbounded bounded bounded-lazy marked path --mode=confirm --rounds=9 --cases='^(walk|event)'
bun $T run click --mode=confirm --rounds=9 --engines=firefox,webkit
bun $T size click document root listen lease onclick listener closest
```

`size` entries (size.ts): `base` (a list app on `stage1/lite` whose rows have a button and no
handler), `app` (`base` plus a handler per row in the column's form) and `lib` (`start`, `attach`
and `mount` alone). Each variant's library is the text above its `// ── adapter ──` line.

## First runs (2026-11-30)

A desktop (Ryzen 7 7735HS, governor performance): bun 1.4.5, Chrome for Testing 159.0.8154.6, Firefox
159.0, WebKit 27.2 (Playwright 1.65.1's pins). `confirm`, 9 rounds, 0 unclean cells in each:
`click-mount1`, `click-event1` (Chrome engines) and `click-info1` (Firefox and WebKit).

> These runs predate the bounded `handleClick`, and their names are not today's: `bounded-once` is the
> shipped walk now, and `document`, `root`, `listen` and `lease` ran what is now `unbounded`.

Ratios to `document`, whose own value
is given per op:

| mount and app | `document` (chrome) | `root` | `listen` | `onclick` | `listener` | `owned` |
| ------------- | ------------------- | ------ | -------- | --------- | ---------- | ------- |
| attach        | 16.3 ns             | 1.02   | 1.03     | 8.32*     | 8.51*      | 8.80*   |
| replace       | 1.4 ns              | 1.03   | 1.01     | 52.1*     | n/a        | n/a     |
| rows          | 1.58 µs             | 1.00   | 1.00     | 1.28*     | 1.31*      | 1.32*   |
| unmount       | 157 ns              | 1.01   | 1.00     | 0.99      | 1.01       | 2.72*   |
| widget        | 1.09 µs             | 1.13*  | 1.24*    | 1.13*     | 1.23*      | 1.28*   |
| island        | 8.89 µs             | 1.01   | 1.03     | 1.33*     | 1.37*      | 1.63*   |
| cart          | 946 µs              | 1.03   | 1.00     | 1.17*     | 1.15*      | 1.28*   |
| table         | 927 µs              | 0.99   | 0.95*    | 1.12*     | 1.08*      | 1.26*   |

chrome-maglev agrees. Firefox and WebKit lean the same way and further: `onclick` attach 3.31* and
15.6*, rows 1.90* and 1.32*, cart 1.56* and 1.17*; a listener per root costs Firefox a widget 2.1–2.3×.

`bounded-once`, stage1's present walk, against `listen` with the walk before it (ratios of their
pooled medians):

| click, listening on the root | chrome | chrome-maglev | firefox | webkit |
| ---------------------------- | ------ | ------------- | ------- | ------ |
| event_hit0                   | 1.00   | 1.00          | 1.00    | 1.01   |
| event_hit3                   | 1.01   | 1.00          | 1.00    | 0.99   |
| event_hit16                  | 1.01   | 1.00          | 1.00    | 1.00   |
| event_miss8                  | 0.94   | 0.94          | 0.84    | 0.86   |
| event_list                   | 1.00   | 1.00          | 1.00    | 1.01   |
| event_islands                | 1.02   | 1.00          | 1.01    | 1.00   |

So a boundary is free on a handled click and saves 0.2–0.6 µs at a miss. An `onclick` property costs
Chrome 5–8% more per click than a listener, whoever dispatches; `path` is slower than any walk. On a
click in no root a listener on the page costs 0.9–1.4 µs more than one on a root.
