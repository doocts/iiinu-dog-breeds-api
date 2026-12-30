import { describe, expect, it } from "vitest";
import { computeCacheVersion, listCodeInputs } from "../releaseVersion";

describe("computeCacheVersion", () => {
  const inputs = { dataVersion: "0123456789abcdef", code: "type Query" };

  it("changes when the data or the code changes and is stable otherwise", () => {
    const base = computeCacheVersion(inputs);
    expect(computeCacheVersion({ ...inputs })).toBe(base);
    expect(computeCacheVersion({ ...inputs, dataVersion: "0123456789abcdee" })).not.toBe(base);
    expect(computeCacheVersion({ ...inputs, code: "type Q" })).not.toBe(base);
  });
});

describe("listCodeInputs", () => {
  it("covers every source file that shapes a response, not only the schema", () => {
    const files = listCodeInputs();
    for (const file of [
      "shared/schema/typeDefs.ts",
      "shared/schema/resolvers/index.ts",
      "shared/registry/locales.ts",
      "shared/http/graphqlServer.ts",
      "worker/src/index.ts",
      "worker/src/middleware/responseCache.ts",
    ])
      expect(files).toContain(file);
  });

  it("skips tests and is sorted, so the version is stable across machines", () => {
    const files = listCodeInputs();
    expect(files.some((f) => f.includes("__tests__"))).toBe(false);
    expect([...files].sort()).toEqual(files);
  });
});
