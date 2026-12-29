import { describe, expect, it } from "vitest";
import { deepFreeze, frozenMap } from "../frozen";

describe("deepFreeze", () => {
  it("refuses a plain Map or Set anywhere in a value, which freezing cannot protect", () => {
    expect(() => deepFreeze({ index: new Map([["a", 1]]) })).toThrow(/frozenMap/);
    expect(() => deepFreeze([new Set(["a"])])).toThrow(/frozenMap/);
  });

  it("freezes a value through its frozen maps", () => {
    const value = { index: frozenMap([["a", { slugs: ["x"] }]]) };
    deepFreeze(value);
    expect(() => value.index.get("a")?.slugs.push("y")).toThrow(TypeError);
  });
});
