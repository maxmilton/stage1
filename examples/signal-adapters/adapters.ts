import { effect, type Signal as PreactSignal, signal as preactSignal } from "@preact/signals-core";
import { Observable } from "rxjs";
import { dispose, set, type Signal, sub } from "stage1/lite";

export function toObservable<T>(source: Signal<T>): Observable<T> {
  return new Observable((subscriber) => {
    const subscription = sub(source, (value) => {
      subscriber.next(value);
    });
    return () => {
      dispose(subscription);
    };
  });
}

export function toPreact<T>(source: Signal<T>): { value: PreactSignal<T>; dispose: () => void } {
  const value = preactSignal(source.v);
  const subscription = sub(source, (next) => {
    if (!Object.is(value.peek(), next)) value.value = next;
  });
  const stop = effect(() => {
    const next = value.value;
    if (!Object.is(source.v, next)) set(source, next);
  });
  return {
    value,
    dispose(): void {
      stop();
      dispose(subscription);
    },
  };
}
