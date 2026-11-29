import { dispose, set, type Signal, sub } from "stage1/lite";

// These adapters illustrate external API shapes over the same Stage1 signal.
export function callable<T>(source: Signal<T>): { (): T; (next: T): void } {
  function access(): T;
  function access(next: T): void;
  function access(...args: [] | [T]): T | undefined {
    if (args.length === 0) return source.v;
    set(source, args[0]);
  }
  return access;
}

export function tuple<T>(source: Signal<T>): readonly [read: () => T, write: (next: T) => void] {
  return [
    () => source.v,
    (next) => {
      set(source, next);
    },
  ];
}

export function writable<T>(source: Signal<T>): (() => T) & {
  set: (next: T) => void;
  update: (update: (previous: T) => T) => void;
} {
  return Object.assign(() => source.v, {
    set(next: T): void {
      set(source, next);
    },
    update(update: (previous: T) => T): void {
      set(source, update(source.v));
    },
  });
}

export function shallowRef<T>(source: Signal<T>): { value: T } {
  return {
    get value() {
      return source.v;
    },
    set value(next) {
      set(source, next);
    },
  };
}

export class State<T> {
  public readonly $value: Signal<T>;

  public constructor(source: Signal<T>) {
    this.$value = source;
  }

  public get value(): T {
    return this.$value.v;
  }
  public set value(next: T) {
    set(this.$value, next);
  }
}

export function vanillaStore<T>(source: Signal<T>): {
  getState: () => T;
  setState: (next: T) => void;
  subscribe: (listener: (next: T, previous: T) => void) => () => void;
} {
  return {
    getState(): T {
      return source.v;
    },
    setState(next): void {
      set(source, next);
    },
    subscribe(listener): () => void {
      let previous = source.v;
      const subscription = sub(source, (next) => {
        if (Object.is(next, previous)) return;
        const before = previous;
        previous = next;
        listener(next, before);
      });
      return () => {
        dispose(subscription);
      };
    },
  };
}
