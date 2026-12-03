type Key<T> = Extract<keyof T, string | symbol>;
type Handler<T> = (value: T, prevValue: Readonly<T>) => void;
type Store<T> = T & {
  readonly on: <K extends Key<T>>(
    key: K,
    fn: Handler<T[K]>,
  ) => /**
   * off
   *
   * @returns Returns true if the handler was removed, or false if it was already removed.
   */ () => boolean;
};

/**
 * Create a reactive data store.
 *
 * @param initialState - An initial store state object. It must not have an `on`
 *   property because that is used to register handlers.
 * @returns A proxied state object that calls a property's registered handlers with
 *   the new and previous values before assigning it.
 */
export const store = <T extends Record<string | symbol, unknown>>(
  initialState: Readonly<T> & { on?: never },
): Store<T> => {
  const handlers = new Map<Key<T>, Set<Handler<never>>>();

  return new Proxy(
    {
      // Shallow copy to prevent mutating the initial state object
      ...initialState,
      on(key, fn) {
        let callbacks = handlers.get(key);
        if (!callbacks) handlers.set(key, (callbacks = new Set()));
        callbacks.add(fn);
        return () => callbacks.delete(fn);
      },
    },
    {
      set(target, property: Key<T>, value: T[Key<T>]) {
        handlers
          .get(property)
          // oxlint-disable-next-line unicorn/no-array-for-each typescript/no-confusing-void-expression
          ?.forEach((fn): void => (fn as Handler<T[Key<T>]>)(value, target[property]));
        (target as T)[property] = value;
        return true;
      },
    },
  );
};
