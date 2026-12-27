import { describe } from "bun:test";
import { counterSuite } from "../_shared/counter.suite.ts";
import { Counter } from "./counter.ts";

describe("stage1/ultralite", () => {
  counterSuite(Counter);
});
