// Preact supplies the container. Stage1 creates a button for each seat and subscribes it to
// that seat's status. A sale updates one button directly. If the seat was in the buyer's order,
// Preact also updates the order. Only one seat is in the tab order at a time.
//
// Follow a sale through hall.ts (state), bridge.ts (Preact subscriptions) and seats.tsx (order).
// The simulated sales come from buyers.ts.
import { clone, defer, h, type Scope, scope, sub } from "stage1";
import type { Hall, Seat } from "./hall.ts";

type Cell = HTMLButtonElement & { seat: Seat };

/** Draws `hall`'s seats in `host`, and holds its feed of sales, until the scope is disposed. */
export const seatMap = (host: Element, hall: Hall): Scope =>
  scope(() => {
    defer(hall.follow()); // first, so it is released after the seats stop following their status
    const { seats, width } = hall;
    const grid = h<HTMLDivElement>(
      '<div class="seats" role="grid" aria-label="Seats" aria-multiselectable="true"></div>',
    );
    const rowView = h('<div role="row"><span role="rowheader"></span></div>');
    const cellView = h('<button type="button" role="gridcell" tabindex="-1"></button>');
    const cells: Cell[] = [];
    for (let start = 0; start < seats.length; start += width) {
      const row = grid.appendChild(clone(rowView));
      (row.firstChild as Element).textContent = seats[start].row;
      for (let index = start; index < start + width; index++) {
        const seat = seats[index];
        const button = row.appendChild(clone(cellView) as Cell);
        button.seat = seat;
        button.textContent = String(seat.number);
        sub(seat.status, (status) => {
          button.setAttribute("aria-selected", String(status === "mine"));
          // Not `disabled`: a taken seat stays focusable for the arrow keys; the hall refuses it
          button.setAttribute("aria-disabled", String(status === "taken"));
        });
        cells.push(button);
      }
    }

    let stop = 0; // the cell in the tab order
    cells[stop].tabIndex = 0;
    const moveTo = (to: number): void => {
      cells[stop].tabIndex = -1;
      cells[(stop = to)].tabIndex = 0;
    };
    grid.onclick = (event) => {
      const target = (event.target as Element).closest<Cell>("[role=gridcell]");
      if (target === null) return;
      moveTo(cells.indexOf(target));
      hall.toggle(target.seat);
    };
    grid.onkeydown = (event) => {
      // With a modifier it is the browser's (Alt and Left: Back)
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // From the focused seat, not the stop: a press dragged off a seat focuses it with no click
      const at = cells.indexOf(event.target as Cell);
      const column = at % width;
      let to: number;
      switch (event.key) {
        case "ArrowLeft":
          to = column === 0 ? at : at - 1;
          break;
        case "ArrowRight":
          to = column === width - 1 ? at : at + 1;
          break;
        case "ArrowUp":
          to = at < width ? at : at - width;
          break;
        case "ArrowDown":
          to = at + width < cells.length ? at + width : at;
          break;
        case "Home":
          to = at - column;
          break;
        case "End":
          to = at - column + width - 1;
          break;
        default:
          return;
      }
      event.preventDefault(); // no scrolling
      moveTo(to);
      cells[to].focus();
    };

    host.append(grid);
    defer(() => {
      grid.remove();
    });
  });
