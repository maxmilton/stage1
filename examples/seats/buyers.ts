// Other buyers, simulated in place of a server's feed: one sale every `every` ms while connected,
// of a seat in `rows` (one letter per row) of `width` seats. Seeded, so every visit sees the same
// sales; a reconnection goes on with the sequence.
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
