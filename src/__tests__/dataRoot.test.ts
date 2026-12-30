import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findDataRoot } from "../config/dataRoot";

const REPOSITORY = join(__dirname, "..", "..");

describe("findDataRoot", () => {
  it("finds the repository's data/ from the source and from the build output alike", () => {
    expect(findDataRoot(join(REPOSITORY, "src", "config"))).toBe(join(REPOSITORY, "data"));
    expect(findDataRoot(join(REPOSITORY, "dist", "src", "config"))).toBe(join(REPOSITORY, "data"));
  });
});
