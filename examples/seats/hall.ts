// The booking model owns each seat's status, the buyer's picks and their computed total. It knows
// nothing about rendering. Stage1 draws seat buttons, Preact draws the order, and a subscription
// updates the page title from the same model.
import {
  batch,
  computed,
  get,
  type Lease,
  lease,
  type ReadonlySignal,
  set,
  type Signal,
  signal,
  type Source,
} from "stage1";

export type Status = "free" | "mine" | "taken";

export interface Seat {
  /** Row letter and number: "A1". */
  readonly id: string;
  readonly row: string;
  readonly number: number;
  readonly price: number;
  readonly status: ReadonlySignal<Status>;
}

/** Rows that share a price, one letter per row, front first. */
export interface Band {
  readonly rows: string;
  readonly price: number;
}

export interface Receipt {
  readonly seats: readonly Seat[];
  readonly total: number;
}

/** Other buyers' sales: calls `sold` with the seat ids of each sale until the returned close. */
export type Feed = (sold: (ids: readonly string[]) => void) => () => void;

/** A seat as the hall made it: only the hall writes its status. */
interface HallSeat extends Seat {
  readonly status: Signal<Status>;
}

const none: readonly Seat[] = [];

export class Hall {
  /** Seats in one order. */
  public static readonly limit = 6;
  public readonly bands: readonly Band[];
  /** Seats per row. */
  public readonly width: number;
  /** Row by row, front first. */
  public readonly seats: readonly Seat[];
  readonly #byId = new Map<string, HallSeat>();
  readonly #picks = signal(none);
  readonly #lost = signal(none);
  /** The buyer's picks, in the order picked. */
  public readonly picks: ReadonlySignal<readonly Seat[]> = this.#picks;
  /** Picks sold to someone else since the buyer last changed the picks. */
  public readonly lost: ReadonlySignal<readonly Seat[]> = this.#lost;
  public readonly total: Source<number> = computed(() =>
    get(this.#picks).reduce((sum, seat) => sum + seat.price, 0),
  );
  /** Holds the feed of other buyers' sales, open while anything holds it; returns the release. */
  public readonly follow: Lease;

  public constructor(bands: readonly Band[], width: number, feed: Feed) {
    this.bands = bands;
    this.width = width;
    for (const { rows, price } of bands) {
      for (const row of rows) {
        for (let number = 1; number <= width; number++) {
          const id = `${row}${number}`;
          this.#byId.set(id, { id, row, number, price, status: signal<Status>("free") });
        }
      }
    }
    this.seats = [...this.#byId.values()];
    this.follow = lease(() =>
      feed((ids) => {
        this.sold(ids);
      }),
    );
  }

  /** Picks a free seat, or puts a pick back. Taken seats, and picks past the limit, are refused. */
  public toggle(seat: Seat): void {
    const { status } = seat as HallSeat;
    const picks = this.#picks.v;
    if (status.v === "taken" || (status.v === "free" && picks.length === Hall.limit)) return;
    // Wait to notify the map and the form until the seat status and the list of picks agree.
    batch(() => {
      if (status.v === "mine") {
        set(status, "free");
        set(
          this.#picks,
          picks.filter((other) => other !== seat),
        );
      } else {
        set(status, "mine");
        set(this.#picks, [...picks, seat]);
      }
      set(this.#lost, none);
    });
  }

  /** Other buyers took `ids`: the buyer's picks among them are lost. */
  public sold(ids: readonly string[]): void {
    const lost: Seat[] = [];
    batch(() => {
      for (const id of ids) {
        const seat = this.#byId.get(id);
        // The feed is outside: it may name a seat this hall does not have
        if (seat !== undefined) {
          if (seat.status.v === "mine") lost.push(seat);
          set(seat.status, "taken");
        }
      }
      if (lost.length > 0) {
        set(
          this.#picks,
          this.#picks.v.filter((pick) => !lost.includes(pick)),
        );
        set(this.#lost, [...this.#lost.v, ...lost]);
      }
    });
  }

  /** Buys the picks: they are taken. */
  public pay(): Receipt {
    const seats = this.#picks.v;
    const receipt: Receipt = { seats, total: get(this.total) };
    batch(() => {
      for (const seat of seats) set((seat as HallSeat).status, "taken");
      set(this.#picks, none);
      set(this.#lost, none);
    });
    return receipt;
  }
}
