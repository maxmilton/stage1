// What the hall promises every view, without a DOM: picks, the limit, sales, payment, and the feed.
import { describe, expect, test } from "bun:test";
import { get, noop, type ReadonlySignal, sub } from "stage1";
import { type Feed, Hall, type Seat } from "./hall.ts";

// Two rows of four: A1 to A4 at $60, B1 to B4 at $35
const hallWith = (feed: Feed = () => noop): Hall =>
  new Hall(
    [
      { rows: "A", price: 60 },
      { rows: "B", price: 35 },
    ],
    4,
    feed,
  );

/** The hall's seats named, in the hall's order. */
const seatsOf = (hall: Hall, ...wanted: string[]): Seat[] =>
  hall.seats.filter((seat) => wanted.includes(seat.id));

const ids = (source: ReadonlySignal<readonly Seat[]>): string[] => source.v.map((seat) => seat.id);

describe("Hall", () => {
  test("a pick is listed and marked mine", () => {
    expect.assertions(2);
    const hall = hallWith();
    const [a1] = seatsOf(hall, "A1");
    hall.toggle(a1);
    expect(ids(hall.picks)).toEqual(["A1"]);
    expect(a1.status.v).toBe("mine");
  });

  test("the total is the sum of the picks' prices", () => {
    expect.assertions(1);
    const hall = hallWith();
    for (const seat of seatsOf(hall, "A1", "B1")) hall.toggle(seat);
    expect(get(hall.total)).toBe(95);
  });

  test("picking a pick again puts it back", () => {
    expect.assertions(2);
    const hall = hallWith();
    const [a1] = seatsOf(hall, "A1");
    hall.toggle(a1);
    hall.toggle(a1);
    expect(ids(hall.picks)).toEqual([]);
    expect(a1.status.v).toBe("free");
  });

  test("a pick past the limit of six is refused", () => {
    expect.assertions(2);
    const hall = hallWith();
    for (const seat of seatsOf(hall, "A1", "A2", "A3", "A4", "B1", "B2", "B3")) hall.toggle(seat);
    expect(ids(hall.picks)).toEqual(["A1", "A2", "A3", "A4", "B1", "B2"]);
    expect(seatsOf(hall, "B3")[0].status.v).toBe("free");
  });

  test("a taken seat cannot be picked", () => {
    expect.assertions(1);
    const hall = hallWith();
    hall.sold(["A1"]);
    hall.toggle(seatsOf(hall, "A1")[0]);
    expect(ids(hall.picks)).toEqual([]);
  });

  test("a sale of a pick moves it from the picks to lost", () => {
    expect.assertions(3);
    const hall = hallWith();
    const [a1, b1] = seatsOf(hall, "A1", "B1");
    hall.toggle(a1);
    hall.toggle(b1);
    hall.sold(["A1"]);
    expect(ids(hall.picks)).toEqual(["B1"]);
    expect(ids(hall.lost)).toEqual(["A1"]);
    expect(a1.status.v).toBe("taken");
  });

  test("sales add up in lost until the buyer's next change", () => {
    expect.assertions(2);
    const hall = hallWith();
    for (const seat of seatsOf(hall, "A1", "A2", "B1")) hall.toggle(seat);
    hall.sold(["B1", "A1", "B2"]);
    hall.sold(["A2"]);
    expect(ids(hall.picks)).toEqual([]);
    expect(ids(hall.lost)).toEqual(["B1", "A1", "A2"]);
  });

  test("every delivery of a seat's status agrees with the picks", () => {
    expect.assertions(1);
    const hall = hallWith();
    const watched = seatsOf(hall, "A1", "A2", "B1");
    const disagreements: string[] = [];
    for (const seat of watched) {
      sub(seat.status, (status) => {
        if (hall.picks.v.includes(seat) !== (status === "mine")) {
          disagreements.push(`${seat.id} ${status}`);
        }
      });
    }
    const [a1, a2, b1] = watched;
    hall.toggle(a1);
    hall.toggle(a2);
    hall.toggle(b1);
    hall.sold(["A1"]);
    hall.toggle(b1);
    hall.pay();
    expect(disagreements).toEqual([]);
  });

  test("the next change to the picks clears lost", () => {
    expect.assertions(1);
    const hall = hallWith();
    const [a1, a2] = seatsOf(hall, "A1", "A2");
    hall.toggle(a1);
    hall.sold(["A1"]);
    hall.toggle(a2);
    expect(ids(hall.lost)).toEqual([]);
  });

  test("a sale naming a seat the hall does not have still sells the others", () => {
    expect.assertions(1);
    const hall = hallWith();
    hall.sold(["Z9", "A1"]);
    expect(seatsOf(hall, "A1")[0].status.v).toBe("taken");
  });

  test("paying returns a receipt of the picks and their total", () => {
    expect.assertions(1);
    const hall = hallWith();
    const picks = seatsOf(hall, "A1", "B1");
    for (const seat of picks) hall.toggle(seat);
    expect(hall.pay()).toEqual({ seats: picks, total: 95 });
  });

  test("paying takes the paid seats and empties the picks", () => {
    expect.assertions(2);
    const hall = hallWith();
    const picks = seatsOf(hall, "A1", "B1");
    for (const seat of picks) hall.toggle(seat);
    hall.pay();
    expect(picks.map((seat) => seat.status.v)).toEqual(["taken", "taken"]);
    expect(ids(hall.picks)).toEqual([]);
  });

  test("its holders share one connection to the feed, closed by the last release", () => {
    expect.assertions(3);
    let connections = 0;
    let open = false;
    const hall = hallWith(() => {
      connections++;
      open = true;
      return () => {
        open = false;
      };
    });
    const releaseMap = hall.follow();
    const releaseOrder = hall.follow();
    releaseMap();
    expect(connections).toBe(1);
    expect(open).toBe(true);
    releaseOrder();
    expect(open).toBe(false);
  });
});
