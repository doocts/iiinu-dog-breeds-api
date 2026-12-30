import { describe, expect, it } from "vitest";
import { LOCALES } from "../locales";

describe("LOCALES", () => {
  it("gives each language its own code, tag and enum name", () => {
    // An entry copied from another and only half changed would read the other's files.
    for (const key of ["code", "tag", "enumName"] as const) {
      const values = LOCALES.map((locale) => locale[key]);
      expect(new Set(values).size, key).toBe(values.length);
    }
  });
});
