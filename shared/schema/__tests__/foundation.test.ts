import { describe, expect, it } from "vitest";
import { LOCALES } from "../../registry/locales";
import { decodeId, encodeId } from "../ids";
import { BUILT_AT, createTestApi } from "./testApi";

const fresh = createTestApi();

describe("locales", () => {
  it("lists each language's code, BCP 47 tag and name in itself, in the registry's order", async () => {
    const { locales } = await fresh.executeQuery("{ locales { code tag endonym } }");
    // The languages after English and Japanese have no words of their own in this test.
    const endonyms: Record<string, string> = { en: "English", ja: "日本語" };
    expect(locales).toEqual(
      LOCALES.map(({ code, tag, enumName }) => ({
        code: enumName,
        tag,
        endonym: endonyms[code] ?? expect.any(String),
      })),
    );
  });
});

describe("meta", () => {
  it("returns the version and build time of the dataset the API answers from", async () => {
    expect(await fresh.executeQuery("{ meta { dataVersion releasedAt } }")).toEqual({
      meta: { dataVersion: fresh.dataset.version, releasedAt: BUILT_AT.toISOString() },
    });
  });
});

describe("ids", () => {
  it("keeps every part of a composite key, so a group id holds its club and its slug", () => {
    const id = encodeId("KennelClubGroup", ["fci", "group-5-spitz-and-primitive-types"]);
    expect(decodeId(id)).toEqual({
      typeName: "KennelClubGroup",
      key: ["fci", "group-5-spitz-and-primitive-types"],
    });
  });
});

describe("node", () => {
  it.each([
    ["text that is not an id", "not an id!"],
    ["an empty id", ""],
    ["an id of a type the API does not have", encodeId("Cat", "tama")],
    // "black" with no ":" after it: a type with no key.
    ["an encoded text with no key", "YmxhY2s"],
    // "Breed:akita" decodes from both, but encodeId writes the first only.
    ["another spelling of a real id", "QnJlZWQ6YWtpdGF"],
  ])("returns null, not an error, for %s", async (_case, id) => {
    const result = await fresh.runQuery("query ($id: ID!) { node(id: $id) { id } }", { id });
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ node: null });
  });
});
