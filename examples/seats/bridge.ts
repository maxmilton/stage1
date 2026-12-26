// The bridge from stage1 to Preact. It uses only APIs React 19 has too: on React, import them from
// "react" instead of "preact/compat".
import { useCallback, useSyncExternalStore } from "preact/compat";
import { dispose, get, type Source, sub } from "stage1";

/**
 * The value of `source`, followed while the component is mounted.
 *
 * Mount the tree from a scope or at top level, never from an effect. Then nothing here runs under
 * an effect: Preact subscribes from its passive effects, after the render, under no stage1 owner,
 * so the subscription is no one's and the cleanup is its only end; and it renders from its own
 * queue, or from a scope (which tracks nothing), so the snapshot's `get` subscribes no effect.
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
