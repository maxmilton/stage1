// Subprocess fixture for test/unit/async-recipes.test.ts and task.test.ts: bun test fails the running
// test on an unhandled rejection (Bun 1.4.4), so whether a throw while displaying or publishing a
// load's outcome is reported as one is observed here.
// Run: bun --preload <test/setup.ts> <this file> recipe|task|thenable. At exit it prints each
// unhandled rejection's reason, one per line.
// A script, not a test: its top level is the scenario; then(ok, err) is the README recipe's
// oxlint-disable vitest/require-hook promise/prefer-await-to-callbacks promise/prefer-await-to-then
// oxlint-disable promise/prefer-catch
import { task } from "../../src/composables/task.ts";
import { effect, get, scope, signal, untracked } from "../../src/signal.ts";
import { poison } from "./async.ts";

const reasons: string[] = [];
process.on("unhandledRejection", (reason: unknown) => {
  // A dev build wraps the error a list callback throws (as its cause)
  reasons.push(
    String(reason instanceof Error && reason.cause !== undefined ? reason.cause : reason),
  );
});
process.on("exit", () => {
  process.stdout.write(reasons.join("\n"));
});

/** The recipe's loader: a user whose display throws. */
const loadData = (_key: number, _abort: AbortSignal): Promise<typeof poison> =>
  Promise.resolve(poison);

switch (process.argv[2]) {
  // The README's "Async data" recipe, as written there
  case "recipe": {
    const id = signal(1);
    effect(() => {
      const key = get(id);
      const controller = new AbortController();
      let live = true;
      const show = (text: string): void => {
        if (live) {
          live = false;
          document.body.textContent = text;
        }
      };
      try {
        untracked(() => loadData(key, controller.signal)).then(
          (user) => {
            show(user.name);
          },
          (error: unknown) => {
            show(`error: ${String(error)}`);
          },
        );
      } catch (error) {
        show(`error: ${String(error)}`);
      }
      return () => {
        if (live) {
          live = false;
          controller.abort();
        }
      };
    });
    break;
  }
  case "task":
    scope(() => {
      const user = task(() => Promise.resolve(poison));
      effect(() => {
        document.body.textContent = get(user).value?.name ?? "…";
      });
    });
    break;
  case "thenable": {
    const thenable = {
      // oxlint-disable-next-line unicorn/no-thenable -- a thenable that is no promise is the input
      then: (ok: (value: typeof poison) => void) => {
        queueMicrotask(() => {
          try {
            ok(poison);
          } catch {
            // Drops what its callback throws, as one from before Promises/A+ may
          }
        });
      },
    } as PromiseLike<typeof poison>;
    scope(() => {
      const user = task(() => thenable);
      effect(() => {
        document.body.textContent = get(user).value?.name ?? "…";
      });
    });
    break;
  }
  default:
    throw new Error(`unknown case: ${process.argv[2]}`);
}
