/* @jsxImportSource preact */
// Booking seats: Preact components over a hall whose state lives outside their tree (hall.ts).
// stage1 draws the seat map, Preact the order and the steps, and a subscription the page title:
// three views of one model. The feed of other buyers' sales has two kinds of holder, the map's
// scope and the order's effect, so it stays open while paying and closes on the receipt.
// (The pragma: Bun takes JSX settings from the tsconfig.json where it runs, so `bun test` from the
// root or examples/ needs it.)
import { useEffect, useLayoutEffect, useRef, useState } from "preact/compat";
import { createRoot } from "preact/compat/client";
import { defer, dispose, noop, type Scope, scope, sub, within } from "stage1";
import { useSignal } from "./bridge.ts";
import { Hall, type Receipt, type Seat } from "./hall.ts";
import { seatMap } from "./seat-map.ts";

const ids = (seats: readonly Seat[]): string => seats.map((seat) => seat.id).join(", ");

// The seat map's owner. Preact runs a commit's layout effects under whatever stage1 owner is
// current, and `booking` renders the first commit in its scope: an island made there would be that
// owner's too (an effect's next run would dispose it under a mounted map). Made under this root,
// never disposed, it is its component's alone.
const root = scope(noop);

// The prices, and an element Preact renders without children, for stage1 to draw the seats in
function SeatMap({ hall }: { readonly hall: Hall }) {
  const host = useRef<HTMLDivElement>(null);
  // A layout effect: the seats are there at the first paint
  useLayoutEffect(() => {
    const island = within(root, () => seatMap(host.current!, hall))!;
    return () => {
      dispose(island);
    };
  }, [hall]);
  return (
    <>
      <ul>
        {hall.bands.map(({ rows, price }) => (
          <li key={rows}>
            Rows {rows[0]} to {rows.at(-1)}: ${price}
          </li>
        ))}
      </ul>
      <div ref={host} />
    </>
  );
}

function Order({ hall }: { readonly hall: Hall }) {
  const picks = useSignal(hall.picks);
  const lost = useSignal(hall.lost);
  const total = useSignal(hall.total);
  const heading = useRef<HTMLHeadingElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  // A sale may take the pick whose Remove has the focus: once its row went, on to the next pick, the
  // one before, or the heading, as Remove does
  const held = [...(rows.current?.children ?? [])].findIndex((li) =>
    li.contains(document.activeElement),
  );
  useLayoutEffect(() => {
    const ul = rows.current!;
    if (held === -1 || ul.contains(document.activeElement)) return;
    const near = ul.children[Math.min(held, picks.length - 1)] as Element | undefined;
    (near?.querySelector("button") ?? heading.current!).focus();
  });
  // The order holds the feed too, so a pick sold while paying, with the map gone, still leaves
  // it. A lease's acquire has an effect's shape
  useEffect(hall.follow, [hall]);
  return (
    <section>
      <h2 ref={heading} tabIndex={-1}>
        Your order
      </h2>
      {lost.length > 0 && <p role="alert">Sold to someone else: {ids(lost)}</p>}
      <ul ref={rows}>
        {picks.map((seat) => (
          <li key={seat.id}>
            {seat.id} ${seat.price}{" "}
            <button
              type="button"
              aria-label={`Remove ${seat.id}`}
              onClick={(event) => {
                // Focus would go with the row: on to the next pick, the one before, or the heading
                const row = event.currentTarget.parentElement!;
                const near = row.nextElementSibling ?? row.previousElementSibling;
                (near?.querySelector("button") ?? heading.current!).focus();
                hall.toggle(seat);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p>
        {picks.length} of {Hall.limit} seats: <output>${total}</output>
      </p>
    </section>
  );
}

// The buttons that need a pick read the total themselves: a pick renders them and the order, not
// the steps around them. Not `disabled`: a sale may take the last pick while one has the focus,
// which a browser moves off a button disabled under it
function Continue({ hall, onClick }: { readonly hall: Hall; readonly onClick: () => void }) {
  const total = useSignal(hall.total);
  return (
    <button
      type="button"
      aria-disabled={total === 0}
      onClick={() => {
        if (total > 0) onClick();
      }}
    >
      Continue to payment
    </button>
  );
}

function Pay({
  hall,
  onPaid,
}: {
  readonly hall: Hall;
  readonly onPaid: (receipt: Receipt) => void;
}) {
  const total = useSignal(hall.total);
  return (
    <button
      type="button"
      aria-disabled={total === 0}
      onClick={() => {
        if (total > 0) onPaid(hall.pay());
      }}
    >
      Pay ${total}
    </button>
  );
}

// Where the buyer is: picking seats, paying for them, or done
type Step = "seats" | "payment" | Receipt;

function Steps({ hall }: { readonly hall: Hall }) {
  const [step, setStep] = useState<Step>("seats");
  const heading = useRef<HTMLHeadingElement>(null);
  const started = useRef(false);
  // A step replaces the button that led to it: focus goes to the new step's heading instead
  useLayoutEffect(() => {
    if (started.current) heading.current?.focus();
    started.current = true;
  }, [step]);
  const toSeats = () => {
    setStep("seats");
  };

  if (typeof step === "object") {
    return (
      <section>
        <h2 ref={heading} tabIndex={-1}>
          Booked
        </h2>
        <p>
          Seats {ids(step.seats)}: ${step.total} paid.
        </p>
        <button type="button" onClick={toSeats}>
          Book more seats
        </button>
      </section>
    );
  }
  // The order keeps its place in both steps, so it stays mounted, holding the feed, between them
  return (
    <>
      <section>
        <h2 ref={heading} tabIndex={-1}>
          {step === "seats" ? "Pick your seats" : "Payment"}
        </h2>
        {step === "seats" ? (
          <>
            <SeatMap hall={hall} />
            <Continue
              hall={hall}
              onClick={() => {
                setStep("payment");
              }}
            />
          </>
        ) : (
          <>
            <p>With your saved card.</p>
            <Pay hall={hall} onPaid={setStep} />{" "}
            <button type="button" onClick={toSeats}>
              Back to seats
            </button>
          </>
        )}
      </section>
      <Order hall={hall} />
    </>
  );
}

// Mounts the booking flow in `main`, and the page title as a third view of `hall`
export const booking = (main: Element, hall: Hall): Scope =>
  scope(() => {
    const { title } = document;
    defer(() => {
      document.title = title;
    });
    sub(hall.total, (total) => {
      document.title = total > 0 ? `$${total} · ${title}` : title;
    });
    // A tree mounted from a scope, never from an effect: the effect's next run would dispose what
    // the render made
    const tree = createRoot(main);
    defer(() => {
      // Preact runs the passive effects' cleanups after the next paint: the order's hold on the
      // feed and the bridge's subscriptions end a frame after the DOM
      tree.unmount();
    });
    tree.render(<Steps hall={hall} />);
  });
