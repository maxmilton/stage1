// Workloads and their feature counts, recorded with the timings.
// oxlint-disable id-length, no-bitwise -- encoded path instructions and short loop indices
export interface Case {
  name: string;
  html: string;
  p: string;
  warm: boolean;
  /** Clones per sample (before smoke scaling). */
  count: number;
  /** Timed passes over those clones. A cold clone is collected exactly once. */
  repeats: number;
  expected: string[];
  features: Features;
}

export type Features = [steps: number, newVisits: number, seenVisits: number, up: number];

// oxlint-disable unicorn/prefer-code-point -- path codes are single ASCII characters
export const saveLast = (steps: string): string =>
  steps.slice(0, -1) + String.fromCodePoint(steps.charCodeAt(steps.length - 1) + 8);

// oxlint-enable unicorn/prefer-code-point

export const encode = (steps: string): string => `1${saveLast(steps)}`;

export const DIRECTIONS = ["first", "last", "next", "previous"] as const;
export const LENGTHS = [16, 40, 64] as const;

export function calibration(): Case[] {
  const cases: Case[] = [];
  for (const len of LENGTHS) {
    const chain = `${"<div>".repeat(len)}<span id="end"></span>${"</div>".repeat(len)}`;
    const siblings = `<div>${Array.from({ length: len + 1 }, (_, i) => `<span id="n${i}"></span>`).join("")}</div>`;
    const root = '<div id="end"></div>';
    cases.push({
      name: `reset_${len}`,
      html: root,
      p: encode("0".repeat(len)),
      warm: true,
      count: 2048,
      repeats: 32,
      expected: ["end"],
      features: [len, 0, 0, 0],
    });
    for (const warm of [false, true]) {
      const add = (name: string, html: string, steps: string, expected: string) => {
        cases.push({
          name: `${name}_${warm ? "seen" : "new"}_${len}`,
          html,
          p: encode(steps),
          warm,
          count: 2048,
          repeats: warm ? 4 : 1,
          expected: [expected],
          features: [steps.length, warm ? 0 : steps.length, warm ? steps.length : 0, 0],
        });
      };
      add("first", chain, "2".repeat(len), "end");
      add("last", chain, "4".repeat(len), "end");
      add("next", siblings, `2${"1".repeat(len)}`, `n${len}`);
      add("previous", siblings, `4${"5".repeat(len)}`, "n0");
    }
    // Compare an equal-depth descent and a return to the same root. Only the
    // return route differs, and the saved ref count and destination match.
    const climbHtml = `<div id="end">${chain}</div>`;
    for (const up of [false, true]) {
      const depth = len + 1;
      const steps = "2".repeat(depth) + (up ? "3".repeat(depth) : "0");
      cases.push({
        name: `${up ? "climb" : "climb_reset"}_${len}`,
        html: climbHtml,
        p: encode(steps),
        warm: true,
        count: 2048,
        repeats: 4,
        expected: ["end"],
        features: [steps.length, 0, depth, up ? depth : 0],
      });
    }
  }
  return cases;
}

interface Walk {
  seen: Set<Node>;
  refs: Node[];
  features: Features;
}

/** Independently walk the encoded instructions on a live DOM, outside the timer. */
// oxlint-disable unicorn/prefer-code-point -- path codes are single ASCII characters
export function walk(root: Node, p: string): Walk {
  const seen = new Set<Node>([root]);
  const refs: Node[] = [];
  const features: Features = [0, 0, 0, 0];
  let node = root;
  for (let i = 1; i < p.length; i++) {
    const char = p.charCodeAt(i);
    const step = char & 7;
    let next: Node | null;
    switch (step) {
      case 0:
        next = root;
        break;
      case 1:
        next = node.nextSibling;
        break;
      case 2:
        next = node.firstChild;
        break;
      case 3:
        next = node.parentNode;
        break;
      case 4:
        next = node.lastChild;
        break;
      case 5:
        next = node.previousSibling;
        break;
      default:
        throw new Error(`Invalid step in ${p}`);
    }
    if (!next) throw new Error(`Invalid step in ${p}`);
    node = next;
    features[0]++;
    if (step === 3) {
      if (!seen.has(node)) throw new Error("Unseen parent");
      features[3]++;
    } else if (step) features[seen.has(node) ? 2 : 1]++;
    seen.add(node);
    if (char & 8) refs.push(node);
  }
  if (refs.length !== p.charCodeAt(0) - 48) throw new Error(`Invalid ref count in ${p}`);
  return { seen, refs, features };
}

// oxlint-enable unicorn/prefer-code-point

/** A previsited route pays the seen cost for every child or sibling move. */
export const previsited = ([steps, fresh, seen, up]: Features): Features => [
  steps,
  0,
  fresh + seen,
  up,
];
