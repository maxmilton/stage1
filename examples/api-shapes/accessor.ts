// This adapter puts private Stage1 signals behind ordinary class properties. Each getter reads its
// signal and each setter writes it, much like the output of a compiled reactive class. The class
// does not proxy arrays, so laps must be replaced with a new array to notify their readers.

import { batch, computed, effect, get, set, signal } from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

class Watch {
  readonly #running = signal(false);
  readonly #elapsed = signal(0);
  readonly #laps = signal<readonly Lap[]>([]);
  readonly #best = computed(() => shortest(this.laps));

  public constructor(every: Ticker) {
    const add = (ms: number): void => {
      this.elapsed = this.#elapsed.v + ms;
    };
    effect(() => (this.running ? every(add) : undefined));
  }

  public get running(): boolean {
    return get(this.#running);
  }
  public set running(value: boolean) {
    set(this.#running, value);
  }

  public get elapsed(): number {
    return get(this.#elapsed);
  }
  public set elapsed(value: number) {
    set(this.#elapsed, value);
  }

  public get laps(): readonly Lap[] {
    return get(this.#laps);
  }
  public set laps(value: readonly Lap[]) {
    set(this.#laps, value);
  }

  public get best(): number | undefined {
    return get(this.#best);
  }

  public lap(): void {
    if (this.running) this.laps = addLap(this.laps, this.elapsed);
  }

  public reset(): void {
    batch(() => {
      this.running = false;
      this.elapsed = 0;
      this.laps = [];
    });
  }
}

/** A stopwatch owned by the owner it is made under: its disposal stops the ticker. */
export const createStopwatch = (every: Ticker): Stopwatch => {
  const watch = new Watch(every);
  // A property read is the value now (`const { elapsed } = watch` is a snapshot): what follows a
  // key gets a function that reads it
  return {
    running: () => watch.running,
    elapsed: () => watch.elapsed,
    laps: () => watch.laps,
    best: () => watch.best,
    toggle: () => {
      watch.running = !watch.running;
    },
    lap: () => {
      watch.lap();
    },
    reset: () => {
      watch.reset();
    },
  };
};
