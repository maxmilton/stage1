// Connect a Stage1 source to Preact's external-store hook. The same hook works with React 19 by
// importing it from "react" instead of "preact/compat".
import { useCallback, useSyncExternalStore } from "preact/compat";
import { dispose, get, type Source, sub } from "stage1";

/**
 * The current value of `source`, followed for as long as the component is mounted.
 *
 * Mount the Preact tree under a stable Stage1 scope or at top level. Preact subscribes after
 * render, when no Stage1 owner is active, so each returned cleanup controls its Stage1
 * subscription. Reads made by Preact's renderer also run outside a Stage1 effect and do not become
 * dependencies.
 */
export const useSignal = <T>(source: Source<T>): T => {
  const subscribe = useCallback(
    (notify: () => void) => {
      // sub calls notify at once: Preact compares snapshots, so that renders only a value written
      // between the render and now
      const subscription = sub(source, notify);
      return () => {
        dispose(subscription);
      };
    },
    [source],
  );
  return useSyncExternalStore(subscribe, () => get(source));
};
