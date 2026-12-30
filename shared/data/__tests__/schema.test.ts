import { describe, expect, it } from "vitest";
import { BREED_FIELDS } from "../../registry/attributes";
import { breedLocaleSchema, breedSchema, type SlugSets } from "../schema";

const slugs: SlugSets = {
  sizes: new Set(["small"]),
  colors: new Set(["red", "black"]),
  diseases: new Set(["patellar-luxation"]),
  "kennel-clubs": new Set(["fci", "akc"]),
  "kennel-clubs/fci": new Set(["section-5-asian-spitz-and-related-breeds"]),
  "kennel-clubs/akc": new Set(["non-sporting-group"]),
};

const breed = (changes: object = {}) => ({
  slug: "shiba-inu",
  heightCm: { min: 35, max: 41 },
  size: "small",
  roles: [],
  colors: ["red", "black"],
  patterns: [],
  eyeColors: [],
  earTypes: [],
  tailTypes: [],
  diseases: ["patellar-luxation"],
  recognitions: [
    {
      kennelClub: "fci",
      group: "section-5-asian-spitz-and-related-breeds",
      status: "recognized",
      standardNumber: "257",
    },
    { kennelClub: "akc", group: "non-sporting-group", status: "recognized" },
  ],
  updatedAt: "2026-12-22",
  ...changes,
});

const breedLocale = (changes: object = {}) => ({
  name: "Shiba Inu",
  alternativeNames: ["Shiba"],
  description: "A small Japanese breed.",
  isHumanReviewed: true,
  updatedAt: "2026-12-22",
  ...changes,
});

const messagesOf = (result: { error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? [];

describe("breedSchema", () => {
  it("accepts a complete breed", () => {
    expect(breedSchema(slugs).safeParse(breed()).success).toBe(true);
  });

  it("reads a list it leaves out as empty, so a new list field needs no edit of every breed", () => {
    const lists = [
      ...BREED_FIELDS.filter(({ cardinality }) => cardinality === "many").map(({ field }) => field),
      "diseases",
      "recognitions",
      "formerSlugs",
    ];
    const withoutLists = Object.fromEntries(
      Object.entries(breed()).filter(([key]) => !lists.includes(key)),
    );
    const parsed: Record<string, unknown> = breedSchema(slugs).parse(withoutLists);
    for (const list of lists) expect(parsed[list]).toEqual([]);
  });

  it("rejects a key it does not know, such as a misspelt field", () => {
    const messages = messagesOf(breedSchema(slugs).safeParse(breed({ colour: ["red"] })));
    expect(messages.join()).toContain("Unrecognized key");
  });

  it("rejects an attribute slug missing from the registry and names the file to look in", () => {
    const messages = messagesOf(breedSchema(slugs).safeParse(breed({ colors: ["creme"] })));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("'creme'");
    expect(messages[0]).toContain("data/attributes/colors/values.yaml");
  });

  it("rejects a slug of another kind in a field, and accepts the kind two fields share", () => {
    const schema = breedSchema(slugs);
    const messages = messagesOf(schema.safeParse(breed({ size: "red" })));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("data/attributes/sizes/values.yaml");
    expect(schema.safeParse(breed({ kennelClubSize: "small" })).success).toBe(true);
  });

  it("rejects a list in a single-valued field, saying the field takes one value", () => {
    const result = breedSchema(slugs).safeParse(breed({ size: ["small", "red"] }));
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "takes one size, not a list",
    ]);
  });

  it("rejects a range whose minimum is above its maximum, and accepts a range with one end", () => {
    const schema = breedSchema(slugs);
    expect(schema.safeParse(breed({ heightCm: { min: 41, max: 35 } })).success).toBe(false);
    expect(schema.safeParse(breed({ heightCm: { min: 35 } })).success).toBe(true);
  });

  it("rejects a standard number written as a number, which loses leading zeros", () => {
    const recognitions = [{ kennelClub: "fci", status: "recognized", standardNumber: 257 }];
    expect(breedSchema(slugs).safeParse(breed({ recognitions })).success).toBe(false);
  });

  it("rejects a recognition in a group of another kennel club, and accepts one in no group", () => {
    const schema = breedSchema(slugs);
    const elsewhere = [
      {
        kennelClub: "akc",
        group: "section-5-asian-spitz-and-related-breeds",
        status: "recognized",
      },
    ];
    const messages = messagesOf(schema.safeParse(breed({ recognitions: elsewhere })));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("data/kennel-clubs/akc/groups.yaml");
    const ungrouped = [{ kennelClub: "akc", status: "recognized" }];
    expect(schema.safeParse(breed({ recognitions: ungrouped })).success).toBe(true);
  });

  it("rejects two recognitions by the same kennel club", () => {
    const recognitions = [
      { kennelClub: "akc", group: "non-sporting-group", status: "recognized" },
      { kennelClub: "akc", status: "recognized" },
    ];
    expect(breedSchema(slugs).safeParse(breed({ recognitions })).success).toBe(false);
  });
});

describe("breedLocaleSchema", () => {
  it("reads other names it leaves out as none", () => {
    const withoutNames = Object.fromEntries(
      Object.entries(breedLocale()).filter(([key]) => key !== "alternativeNames"),
    );
    expect(breedLocaleSchema("en").parse(withoutNames).alternativeNames).toEqual([]);
  });

  it("allows a reading only in a language that has readings", () => {
    const withReading = breedLocale({ name: "柴犬", reading: "シバイヌ" });
    expect(breedLocaleSchema("en").safeParse(withReading).success).toBe(false);
    expect(breedLocaleSchema("ja").safeParse(withReading).success).toBe(true);
  });

  it("rejects an alternative name listed twice", () => {
    const twice = breedLocale({ alternativeNames: ["Shiba", "Shiba"] });
    expect(breedLocaleSchema("en").safeParse(twice).success).toBe(false);
  });
});
