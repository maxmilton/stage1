import { describe } from "bun:test";
import { counterSuite } from "../counter.suite.ts";
import { Counter } from "./counter.ts";

describe("stage1/ultralite", () => {
  counterSuite(Counter);
});
