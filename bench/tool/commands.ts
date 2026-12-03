// Each option takes either a value after "=" or no value. The CLI uses these same
// declarations to render help and reject malformed arguments before dispatch.
interface Command {
  purpose: string;
  args: string;
  options: string;
  example: string;
}

export const commands: Readonly<Record<string, Command>> = {
  list: {
    purpose: "Discover suites, variants, defaults and cases",
    args: "[suite]",
    options: "json",
    example: "list store",
  },
  run: {
    purpose: "Smoke-check or measure a comparison",
    args: "<suite> [column…]",
    options:
      "mode=smoke|screen|confirm target=<effect> engines=<list> case=<name> cases=<regex> rounds=<n> budget=<duration> minify=terser|swc|bun timeout=<seconds> no-aa name=<run> keep root=<tree> mem=<limit> weight=<n> pin=<cpus> seed=<n> no-prelude perf capped",
    example: "run store signals klass --case=read4 --engines=bun --mode=smoke",
  },
  plan: {
    purpose: "Estimate rounds and time for a comparison",
    args: "<suite> [column…]",
    options:
      "engines=<list> case=<name> cases=<regex> target=<effect> budget=<duration> root=<tree> from=<record-or-directory> no-aa",
    example: "plan store signals klass --case=read4 --engines=bun --target=case:5%",
  },
  report: {
    purpose: "Read a recorded run",
    args: "<record.json>",
    options: "base=<column> pick=<label:case,…> cases",
    example: "report bench/records/store/example.json --cases",
  },
  compare: {
    purpose: "Compare two recorded runs",
    args: "<new.json> <old.json>",
    options: "engines=<new:old,…>",
    example: "compare new.json old.json",
  },
  size: {
    purpose: "Measure bundled consumer size",
    args: "<suite> [column…]",
    options: "json=<file> root=<tree>",
    example: "size store signals klass",
  },
  engines: {
    purpose: "Check engine versions and scheduling",
    args: "[engine…]",
    options: "recheck",
    example: "engines chrome-maglev",
  },
  env: {
    purpose: "Inspect the benchmark environment",
    args: "",
    options: "json",
    example: "env --json",
  },
  diag: {
    purpose: "Investigate a case on one engine",
    args: "<suite> <column>",
    options:
      "case=<name> engine=<engine> what=<list> fn=<regex> cases=<regex> minify=terser|swc|bun root=<tree> no-prelude keep name=<run> timeout=<seconds>",
    example: "diag store klass --case=read4 --engine=chrome-maglev",
  },
};
