import { describe } from "bun:test";
import { dispose } from "stage1";
import { counterSuite } from "../_shared/counter.suite.ts";
import { Counter } from "./counter.ts";

describe("stage1", () => {
  counterSuite((parent) => {
    const counter = Counter(parent);
    return () => {
      dispose(counter);
    };
  });
});
