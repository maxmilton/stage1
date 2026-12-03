// oxlint-disable id-length oxclippy/similar-names unicorn/prefer-spread -- fixed benchmark fixtures
import type { list } from "stage1/src/reconcile.ts";
import { measure, n } from "../../tool/hosts/common.ts";
import type { Row } from "../../tool/hosts/globals.ts";

function settings(makeList: typeof list): Row {
  const parents = [document.createElement("ul"), document.createElement("ul")];
  document.body.append(...parents);
  let created = 0;
  const render = parents.map((parent, lane) =>
    makeList(parent, "name", ({ name }: { name: string }) => {
      created++;
      const row = document.createElement("li");
      row.onclick = () => {
        parent.title = lane + name;
      };
      return row;
    }),
  );
  const orders = [
    ["abcde", ""],
    ["abcde", ""],
    ["abdec", ""],
    ["abde", "c"],
  ];
  const cycle = () => {
    for (const order of orders) {
      for (const [lane, names] of order.entries())
        render[lane](Array.from(names, (name) => ({ name })));
    }
  };
  cycle();
  if (created !== 6) throw new Error("settings initial row creation");
  const kept = parents[0].firstChild;
  created = 0;
  cycle();
  (parents[1].firstChild as HTMLElement).click();
  if (created !== 2 || parents[0].firstChild !== kept || parents[1].title !== "1c")
    throw new Error("settings transfer");
  const repeats = n(400);
  const samples = measure(() => {
    for (let i = 0; i < repeats; i++) cycle();
  });
  for (const parent of parents) parent.remove();
  return ["settings", repeats, samples];
}

const edits = new Set([
  "frontDelete",
  "middleDelete",
  "filter",
  "rolling",
  "dragEarlier",
  "dragLater",
  "transfer",
]);

const order = (parent: Element): string =>
  Array.from(parent.children, (row) => row.textContent).join(",");

// Reset every mounted list before each sample so only the forward edit is timed.
function edit(makeList: typeof list, name: string): Row {
  const small = ["dragEarlier", "dragLater", "transfer"].includes(name);
  const items = Array.from({ length: small ? 5 : 128 }, (_, id) => ({ id }));
  const inputs: Record<string, typeof items> = {
    frontDelete: items.slice(1),
    middleDelete: items.toSpliced(64, 1),
    filter: items.filter(({ id }) => id % 3 !== 0),
    rolling: [...items.slice(1), { id: 128 }],
    dragEarlier: [items[4], ...items.slice(0, 4)],
    dragLater: [...items.slice(1), items[0]],
    transfer: items.slice(1),
  };
  const next = inputs[name];
  const count = n(small ? 256 : 64);
  const host = document.createElement("div");
  document.body.append(host);
  const mount = () => {
    const parent = document.createElement("ul");
    host.append(parent);
    return makeList(parent, "id", ({ id }: { id: number }) => {
      const node = document.createElement("li");
      node.textContent = String(id);
      return node;
    });
  };
  const lists = Array.from({ length: count }, mount);
  const targets = name === "transfer" ? Array.from({ length: count }, mount) : [];
  const moved = items.slice(0, 1);
  const samples = measure(
    () => {
      for (const render of lists) render(next);
      for (const render of targets) render(moved);
    },
    () => {
      for (const render of lists) render(items);
      for (const render of targets) render([]);
    },
  );
  if (
    order(host.children[0]) !== next.map((item) => item.id).join(",")
    || (targets.length > 0 && order(host.children[count]) !== String(items[0].id))
  ) {
    throw new Error(`${name} row order`);
  }
  host.remove();
  return [name, count, samples];
}

export function listGroup(makeList: typeof list, cases: string[]): Row[] {
  const items = Array.from({ length: 1024 }, (_, id) => ({ id }));
  const fresh = items.map(({ id }) => ({ id: id + 1024 }));
  const swap = items.slice();
  [swap[1], swap[998]] = [swap[998], swap[1]];
  const inputs: Record<string, typeof items> = {
    tail1: items.concat(fresh.slice(0, 1)),
    tail32: items.concat(fresh.slice(0, 32)),
    middle: items.filter((_, i) => i !== 512),
    replace: fresh,
    same: items.slice(),
    update: items.map((item) => ({ ...item })),
    swap,
    shuffle: items.map((_, i) => items[(i * 137) % 1024]),
    clear: [],
  };
  return cases.map((name) => {
    if (name === "settings") return settings(makeList);
    if (edits.has(name)) return edit(makeList, name);
    const next = inputs[name];
    const repeats = n(["shuffle", "replace", "clear"].includes(name) ? 12 : 100);
    const parent = document.createElement("div");
    document.body.append(parent);
    let creates = 0;
    let updates = 0;
    let drops = 0;
    const apply = makeList(
      parent,
      "id",
      (item: { id: number }) => {
        creates++;
        return document.createTextNode(String(item.id));
      },
      () => {
        updates++;
      },
      () => {
        drops++;
      },
    );
    apply(items);
    const verify = (a: typeof items, b: typeof items): void => {
      const old = new Map(a.map((item, i) => [item.id, { item, node: parent.childNodes[i] }]));
      creates = 0;
      updates = 0;
      drops = 0;
      apply(b);
      let kept = 0;
      let changed = 0;
      for (const [i, item] of b.entries()) {
        const prior = old.get(item.id);
        if (prior) {
          kept++;
          if (prior.item !== item) changed++;
        }
        const node = parent.childNodes[i];
        if (node.textContent !== String(item.id) || (prior && prior.node !== node))
          throw new Error(`${name} row ${i}`);
      }
      if (
        parent.childNodes.length !== b.length
        || creates !== b.length - kept
        || updates !== changed
        || drops !== a.length - kept
      )
        throw new Error(`${name} callbacks`);
    };
    verify(items, next);
    verify(next, items);
    const samples = measure(() => {
      for (let i = 0; i < repeats; i++) {
        apply(next);
        apply(items);
      }
    });
    parent.remove();
    return [name, 2 * repeats, samples];
  });
}
