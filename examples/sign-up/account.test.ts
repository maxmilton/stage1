// The two rules HTML cannot say, without the DOM.

import { describe, expect, test } from "bun:test";
import { availability, confirms } from "./account.ts";

describe("availability", () => {
  test("no name has nothing to check", () => {
    expect.assertions(1);
    expect(availability("", undefined)).toBe("");
  });

  test("a name with no answer yet is checking", () => {
    expect.assertions(1);
    expect(availability("maxi", undefined)).toBe("checking");
  });

  test("an answer for another name leaves the name checking", () => {
    expect.assertions(1);
    expect(availability("maxi", { name: "max", verdict: "free" })).toBe("checking");
  });

  test("an answer for the name gives its verdict", () => {
    expect.assertions(1);
    expect(availability("maxi", { name: "maxi", verdict: "taken" })).toBe("taken");
  });
});

describe("confirms", () => {
  test("a confirmation that repeats the password confirms it", () => {
    expect.assertions(1);
    expect(confirms("secret12", "secret12")).toBe(true);
  });

  test("a confirmation that differs from the password does not", () => {
    expect.assertions(1);
    expect(confirms("secret12", "secret13")).toBe(false);
  });

  test("an empty confirmation is left to required", () => {
    expect.assertions(1);
    expect(confirms("secret12", "")).toBe(true);
  });
});
