import { describe, expect, it } from "vitest";
import { ATTRIBUTE_KINDS, BREED_FIELDS } from "../attributes";

describe("BREED_FIELDS", () => {
  it("names exactly one field per kind whose values list the kind's breeds", () => {
    const listing = ATTRIBUTE_KINDS.map(({ kind }) => ({
      kind,
      fields: BREED_FIELDS.filter((field) => field.kind === kind && field.listsBreeds).map(
        ({ field }) => field,
      ),
    })).filter(({ fields }) => fields.length !== 1);
    expect(listing).toEqual([]);
  });
});
