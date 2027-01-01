import { describe, it, expect } from "vitest";
import { historyHint, notReturned, pageHint } from "../src/index.js";

describe("completeness hints", () => {
  it("flags a full page and never claims a short one is complete", () => {
    expect(pageHint([1, 2, 3], 3)).toMatchObject({ mayHaveMore: true });
    expect(pageHint([1, 2, 3], 3).hint).toContain("there may be more");
    expect(pageHint([1], 3)).toEqual({
      received: 1,
      mayHaveMore: false,
      hint: "Showing 1 (asked for up to 3)",
    });
    expect(pageHint([], 0).mayHaveMore).toBe(false);
  });

  it("names what a lookup left out", () => {
    const results = [{ name: "a" }, null, { name: "c" }];
    expect(notReturned(["a", "b", "c"], results, (r) => r.name)).toEqual(["b"]);
  });

  it("knows whether older history exists", () => {
    expect(
      historyHint([
        [42, {}],
        [40, {}],
      ]),
    ).toEqual({ oldestIndex: 40, hasEarlier: true });
    expect(
      historyHint([
        [0, {}],
        [1, {}],
      ]),
    ).toEqual({ oldestIndex: 0, hasEarlier: false });
    expect(historyHint([])).toEqual({ oldestIndex: null, hasEarlier: null });
  });
});
