// The selftest suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh process or page per column per round; cases.ts implements them, in this order.

/** A column: the work it does in every case, in percent of the base's (base 100). */
export interface Meta {
  percent: number;
}

/** Whether to run a case (run.ts --cases). */
export type CaseFilter = (name: string) => boolean;

export const GROUPS = {
  alu: { cases: ["alu_imul", "alu_branch", "alu_float"] },
  scan: { cases: ["scan_dense", "scan_gather"] },
  chase: { cases: ["chase_array", "chase_objects", "chase_small"] },
} as const satisfies Record<string, { cases: readonly string[] }>;
