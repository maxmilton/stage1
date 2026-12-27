// Follow a username signal and ask the server after typing pauses. A tracked `get` reruns the effect
// for each new name. Its cleanup clears a pending timer or aborts the previous request.
//
//   const checking = checkName(server, candidate, answer);
//   dispose(checking); // ends a check on its way

import { type AnySignal, type Effect, effect, get, set, type Source } from "stage1/semilite";
import type { Answer, Server } from "./account.ts";

/** How long typing must pause before the name is checked, in milliseconds. */
export const PAUSE = 400;

/**
 * Puts the server's answer for `candidate` ("" for no name) in `answer`, for each name typing
 * pauses at. Returns the effect: disposing it ends the check in flight.
 */
export const checkName = (
  server: Server,
  candidate: Source<string>,
  answer: AnySignal<unknown, Answer>,
): Effect =>
  effect(() => {
    // This read makes the effect depend on the candidate signal.
    const name = get(candidate);
    if (name === "") return undefined;
    // Made once the pause ends: a name typed over makes none
    let controller: AbortController | undefined;
    // This run is the current one and its check has not landed
    let live = true;
    const ok = (verdict: Answer["verdict"]): void => {
      if (live) {
        live = false;
        set(answer, { name, verdict });
      }
    };
    // Also drops a superseded check's AbortError, as `live` is cleared before the abort
    const err = (): void => {
      ok("unknown");
    };
    const timer = setTimeout(() => {
      controller = new AbortController();
      // In a timer, after the run: nothing tracks what `check` reads, so it needs no `untracked`
      try {
        server.check(name, controller.signal).then(ok, err);
      } catch {
        err();
      }
    }, PAUSE);
    // The next name, or the unmount
    return () => {
      if (live) {
        live = false;
        clearTimeout(timer);
        controller?.abort();
      }
    };
  });
