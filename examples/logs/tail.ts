// Fixed-capacity arrays hold the latest lines, overwriting the oldest as new ones arrive. The
// roster remembers every instance seen, including ones with no lines left in the arrays. A batch
// updates the arrays before advancing the tick, which tells readers to refresh. A lease keeps the
// stream connected while any view follows the tail.

import { type Lease, lease, type ReadonlySignal, set, signal } from "stage1/lite";
import { type Connect, type Level, LEVELS } from "./fake.ts";

export interface Instance {
  readonly name: string;
}

export interface Tail {
  /** The most lines the rings hold. */
  readonly capacity: number;
  /** Line `n` (from 0) is at slot `n % capacity`, from `written - capacity` on. Changed in place. */
  readonly levels: readonly Level[];
  /** The instance that sent each line, by name. */
  readonly instances: readonly string[];
  readonly texts: readonly string[];
  /** Lines received so far. */
  readonly written: number;
  /** Lines held, per level. Changed in place. */
  readonly counts: ReadonlyMap<Level, number>;
  /** Counts the batches received (it wraps): the rings and counts changed. */
  readonly tick: ReadonlySignal<number>;
  readonly connected: ReadonlySignal<boolean>;
  /** The instances seen, in the order of their first line. */
  readonly roster: ReadonlySignal<readonly Instance[]>;
  /** Streams until the returned release (one per acquisition). */
  readonly follow: Lease;
}

export const createTail = (capacity: number, connect: Connect): Tail => {
  const levels = Array.from({ length: capacity }, (): Level => "debug");
  const instances = Array.from({ length: capacity }, () => "");
  const texts = Array.from({ length: capacity }, () => "");
  const counts = new Map(LEVELS.map((level) => [level, 0]));
  let written = 0;
  const tick = signal(0);
  const connected = signal(false);
  const roster = signal<readonly Instance[]>([]);
  const seen = new Set<string>();

  // oxlint-disable-next-line oxclippy/similar-names -- each ring, and its slot's value
  const onLine = (level: Level, instance: string, text: string): void => {
    const slot = written % capacity;
    if (written++ >= capacity) counts.set(levels[slot], counts.get(levels[slot])! - 1);
    levels[slot] = level;
    instances[slot] = instance;
    texts[slot] = text;
    counts.set(level, counts.get(level)! + 1);
    if (!seen.has(instance)) {
      seen.add(instance);
      // A new array, not a push: `set` of the same array tells nobody
      set(roster, [...roster.v, { name: instance }]);
    }
  };
  const onBatch = (): void => {
    // The arrays changed in place above. Tick after the batch so readers refresh the completed data.
    // The mask keeps the tick a small integer.
    // oxlint-disable-next-line no-bitwise
    set(tick, (tick.v + 1) & 0x3fffffff);
  };

  return {
    capacity,
    levels,
    instances,
    texts,
    get written() {
      return written;
    },
    counts,
    tick,
    connected,
    roster,
    follow: lease(() => {
      const close = connect(onLine, onBatch);
      set(connected, true);
      return () => {
        close();
        set(connected, false);
      };
    }),
  };
};
