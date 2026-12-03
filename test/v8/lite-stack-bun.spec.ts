// Optional native stack-exhaustion quality probe. Not a portable behavior requirement.
// Run explicitly with bun test --path-ignore-patterns="**/*.bak/**" ./test/v8/lite-stack-bun.spec.ts
import { describe, expect, test } from "bun:test";
import type * as Lite from "../../src/lite/signal.ts";

/** What `fn` threw, or undefined. */
const thrownBy = (fn: () => void): unknown => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
};

/** One callback for subscriptions whose calls do not matter. */
const noop = (): void => {};

/**
 * What a probe subscription saw after an unbatched write, after a batch's write, and after a first
 * call's write: each is delivered before it returns only when no pass, batch or first call is left
 * open.
 */
const atRest = ({ batch, set, signal, sub }: typeof Lite): number[][] => {
  const probe = signal(0);
  const seen: number[] = [];
  sub(probe, (value) => {
    seen.push(value);
  });
  set(probe, 1);
  const afterSet = [...seen];
  batch(() => {
    set(probe, 2);
  });
  const afterBatch = [...seen];
  sub(signal(0), () => {
    set(probe, 3);
  });
  return [afterSet, afterBatch, seen];
};
const REST = [
  [0, 1],
  [0, 1, 2],
  [0, 1, 2, 3],
];

// JSC throws RangeError only at calls; see lite-turbofan.quality.ts for V8 back-edge/OSR probes.
describe("stack edge", () => {
  // Long enough to cut a walk short; JSC throws only at calls, so longer loops (2000) found no more
  const SIZE = 200;
  const FRAMES = 48;
  const pads = Array.from({ length: 128 }, (_item, slots) =>
    Array.from<number>({ length: slots }).fill(0),
  );

  /**
   * Recurses to the stack limit, then, unwinding, calls `op` with 0 to 127 padding arguments in
   * each of FRAMES frames from the first one where a call fits again, swallowing what it throws:
   * so some call of `op` stops at each point of its work.
   */
  const atStackEdge = (op: () => void): void => {
    const call = (): void => {
      op();
    };
    const tiny = (): number => 0;
    let started = false;
    let swept = 0;
    // try/catch in place, not thrownBy: a helper's own call could overflow outside the `try`
    const deeper = (): void => {
      try {
        deeper();
      } catch {
        // the stack limit
      }
      if (!started) {
        try {
          tiny();
          started = true;
        } catch {
          // not yet below the limit
        }
      }
      if (started && swept < FRAMES) {
        swept++;
        // An index loop: an iterator's calls could overflow outside the `try`
        for (let slots = 0; slots < 128; slots++) {
          try {
            Reflect.apply(call, undefined, pads[slots]);
          } catch {
            // what `op` threw, an overflow included
          }
        }
      }
    };
    deeper();
  };

  /** Signals with a subscription each that records its last value, and ops that write them. */
  const fixture = ({ batch, dispose, set, signal, sub }: typeof Lite) => {
    const many = Array.from({ length: SIZE }, () => signal(0));
    const lastSeen = many.map(() => 0);
    for (const [index, each] of many.entries()) {
      sub(each, (value) => {
        lastSeen[index] = value;
      });
    }
    const writeMany = (value: number): void => {
      for (let index = 0; index < SIZE; index++) set(many[index], value);
    };
    let value = 0;
    const big = signal(0);
    for (let index = 0; index < SIZE; index++) sub(big, noop);
    const source = signal(0);
    sub(source, writeMany);
    const thrower = signal(0);
    sub(thrower, (thrown) => {
      if (thrown === 0) return;
      writeMany(thrown);
      throw new Error("thrower");
    });
    const nested = signal(0);
    sub(nested, (written) => {
      thrownBy(() => {
        batch(() => {
          writeMany(written);
          throw new Error("inner batch");
        });
      });
    });
    const heldSub = signal(0);
    sub(heldSub, (written) => {
      if (written !== 0) {
        dispose(
          sub(signal(0), () => {
            writeMany(written);
          }),
        );
      }
    });
    const ops: Record<string, () => void> = {
      walk: () => {
        set(big, ++value);
      },
      drain: () => {
        set(source, ++value);
      },
      throwdrain: () => {
        set(thrower, ++value);
      },
      batchwalk: () => {
        batch(() => {
          set(big, ++value);
        });
      },
      batchdrain: () => {
        batch(() => {
          writeMany(++value);
        });
      },
      subdrain: () => {
        dispose(
          sub(signal(0), () => {
            writeMany(++value);
          }),
        );
      },
      subthrow: () => {
        sub(signal(0), () => {
          writeMany(++value);
          throw new Error("first");
        });
      },
      nestedbatch: () => {
        set(nested, ++value);
      },
      heldsub: () => {
        set(heldSub, ++value);
      },
    };
    return { many, lastSeen, ops };
  };

  test.each([
    ["a write to a signal with 200 subscriptions", "walk"],
    ["a write whose callback writes 200 signals", "drain"],
    ["a write whose callback writes 200 signals and throws", "throwdrain"],
    ["a batch writing a signal with 200 subscriptions", "batchwalk"],
    ["a batch writing 200 signals", "batchdrain"],
    ["a subscription whose first call writes 200 signals", "subdrain"],
    ["a subscription whose first call writes 200 signals and throws", "subthrow"],
    ["a callback whose throwing batch writes 200 signals", "nestedbatch"],
    ["a subscription made in a callback whose first call writes 200 signals", "heldsub"],
  ])("%s, run at the stack edge, leaves later writes delivered", async (_label, name) => {
    expect.assertions(2);
    // A wedged pass must not affect the next probe. Each test owns a fresh runtime instance.
    const api = (await import(`../../src/lite/signal.ts?${crypto.randomUUID()}`)) as typeof Lite;
    const { many, lastSeen, ops } = fixture(api);
    const op = ops[name];
    atStackEdge(op);
    for (let run = 0; run < 300; run++) thrownBy(op);
    atStackEdge(op);
    expect(atRest(api)).toEqual(REST);
    // A walk cut short is excused until the signal's next write: rewrite every signal at rest
    for (let index = 0; index < SIZE; index++) api.set(many[index], -1 - index);
    expect(lastSeen.every((seen, index) => seen === -1 - index)).toBe(true);
  });
});
