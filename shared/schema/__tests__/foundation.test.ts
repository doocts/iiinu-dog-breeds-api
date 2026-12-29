import { afterAll, describe, expect, it } from "vitest";
import { LOCALES } from "../../registry/locales";
import { decodeId, encodeId } from "../ids";
import { createTestDatabase } from "./testDatabase";

const fresh = createTestDatabase();
const released = createTestDatabase({
  meta: { dataVersion: "0123abcd", releasedAt: "2026-12-29T09:30:00.000Z" },
});

afterAll(async () => {
  await fresh.close();
  await released.close();
});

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
  it("returns null for the version and release time of a database no release has loaded", async () => {
    expect(await fresh.executeQuery("{ meta { dataVersion releasedAt } }")).toEqual({
      meta: { dataVersion: null, releasedAt: null },
    });
  });

  it("returns the version and release time the release recorded", async () => {
    expect(await released.executeQuery("{ meta { dataVersion releasedAt } }")).toEqual({
      meta: { dataVersion: "0123abcd", releasedAt: "2026-12-29T09:30:00.000Z" },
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
