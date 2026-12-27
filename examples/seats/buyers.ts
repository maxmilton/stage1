// Simulate a sale at regular intervals. The seed makes the sequence of seat IDs repeatable.
// Disconnecting stops the timer. Reconnecting resumes the sequence where it left off.
import type { Feed } from "./hall.ts";

export const otherBuyers = (every: number, seed: number, rows: string, width: number): Feed => {
  let state = seed; // 1 to 2^31 - 2
  return (sold) => {
    const timer = setInterval(() => {
      state = (state * 48_271) % 2_147_483_647; // Park and Miller's minimal standard generator
      const seat = state % (rows.length * width);
      sold([`${rows[Math.floor(seat / width)]}${(seat % width) + 1}`]);
    }, every);
    return () => {
      clearInterval(timer);
    };
  };
};
