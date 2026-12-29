import { describe, expect, it } from "vitest";
import { cachedOnce, frozenMap } from "../valueCache";

const cached = (value: unknown) => cachedOnce(new Map(), "key", async () => value)();

describe("cachedOnce", () => {
  it("refuses a plain Map or Set anywhere in a value, which freezing cannot protect", async () => {
    await expect(cached({ index: new Map([["a", 1]]) })).rejects.toThrow(/frozenMap/);
    await expect(cached([new Set(["a"])])).rejects.toThrow(/frozenMap/);
  });

  it("keeps a value with frozen maps, frozen through them", async () => {
    const value = (await cached({ index: frozenMap([["a", { slugs: ["x"] }]]) })) as {
      index: ReadonlyMap<string, { slugs: string[] }>;
    };
    expect(() => value.index.get("a")?.slugs.push("y")).toThrow(TypeError);
  });
});
