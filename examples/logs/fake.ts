// The simulated service sends batches of up to ten lines. A periodic import can produce ten
// times the usual traffic. Use Burst to deliver many batches before the browser can draw
// another frame. A fixed seed makes the sequence of log messages repeatable.

export const LEVELS = ["debug", "info", "warn", "error"] as const;
export type Level = (typeof LEVELS)[number];

/**
 * Opens a stream of lines, sent in batches: `onLine` for each line, then `onBatch` once per batch.
 * Returns its close.
 */
export type Connect = (
  onLine: (level: Level, instance: string, text: string) => void,
  onBatch: () => void,
) => () => void;

export interface Fake {
  readonly connect: Connect;
  /** Sends `count` lines of the import job at once, if a connection is open. */
  readonly burst: (count: number) => void;
}

/** Milliseconds between the times it sends. */
export const TICK = 100;
/** The most lines in a batch. */
export const BATCH = 10;

const MESSAGES: Record<Level, (id: number) => string> = {
  debug: (id) => `cache hit cart:${id}`,
  info: (id) => `order ${id} placed`,
  warn: (id) => `order ${id}: payment retried`,
  error: (id) => `order ${id}: payment declined`,
};

const levelOf = (roll: number): Level => {
  if (roll < 0.02) return "error";
  if (roll < 0.1) return "warn";
  return roll < 0.5 ? "info" : "debug";
};

export const createFake = (seed: number, rate: () => number): Fake => {
  // Park and Miller's minimal standard generator: seed in 1 to 2^31 - 2
  let state = seed;
  const random = (): number => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  // The service's clock
  let time = Date.UTC(2026, 11, 8, 9);
  // The open connection's
  let emit: ((count: number, job: boolean) => void) | undefined;
  return {
    connect: (onLine, onBatch) => {
      const send = (count: number, job: boolean): void => {
        for (let line = 0; line < count; line++) {
          const level = levelOf(random());
          const instance = job ? "import-job" : `web-${1 + Math.floor(random() * 2)}`;
          const stamp = new Date(time + Math.floor((line * TICK) / count)).toISOString();
          const message = MESSAGES[level](10_000 + Math.floor(random() * 90_000));
          onLine(
            level,
            instance,
            `${stamp.slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${instance.padEnd(10)} ${message}`,
          );
          if ((line + 1) % BATCH === 0 || line + 1 === count) onBatch();
        }
        time += TICK;
      };
      const timer = setInterval(() => {
        const job = random() < 0.05;
        send(Math.round(((job ? 10 : 0.5 + random()) * rate() * TICK) / 1000), job);
      }, TICK);
      emit = send;
      return () => {
        clearInterval(timer);
        emit = undefined;
      };
    },
    burst: (count) => {
      emit?.(count, true);
    },
  };
};
