// Subprocess fixture for test/unit/examples.test.ts: bun test fails the running test on an unhandled
// rejection (Bun 1.4.5), so what happens to a throw of the handler of examples/latest.ts is observed
// here. Run: bun --preload ./test/setup.ts <this file>. It prints what the handler is told, then the
// reason of each unhandled rejection, one per line.
// A script, not a test: its top level is the scenario
// oxlint-disable vitest/require-hook
import { latest } from "../../examples/latest.ts";

process.on("unhandledRejection", (reason: unknown) => {
  process.stdout.write(`unhandled ${String(reason)}\n`);
});

const loads = latest<string>((status) => {
  process.stdout.write(`${status}\n`);
  if (status === "ready") throw new Error("handler");
});
loads.start(() => "a");
