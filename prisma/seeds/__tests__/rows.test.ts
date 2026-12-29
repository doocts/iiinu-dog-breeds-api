import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { headingRankOf } from "../../../shared/collation";
import { loadSeedData } from "../../../shared/data/load";
import { LOCALES } from "../../../shared/registry/locales";
import { buildRows } from "../rows";

const FIXTURE = join(__dirname, "../../../shared/data/__tests__/fixtures/data");
const rows = buildRows(loadSeedData(FIXTURE));

const breedTranslation = (breedSlug: string, locale: string) =>
  rows.BreedTranslation.find((row) => row.breedSlug === breedSlug && row.locale === locale);

/** The slugs of one kind in a language, in the order of their sortOrder. */
const attributeOrder = (kind: string, locale: string) =>
  rows.AttributeTranslation.filter((row) => row.kind === kind && row.locale === locale)
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((row) => row.slug);

describe("buildRows", () => {
  it("fills a language without a breed file with the English texts, marked as a fallback", () => {
    // The fallback row shows the English text, so it carries the English review and date,
    // not the breed's own date.
    expect(breedTranslation("akita", "ja")).toMatchObject({
      name: "Akita",
      reading: null,
      isFallback: true,
      isHumanReviewed: true,
      updatedAt: "2026-12-19",
    });
    expect(breedTranslation("shiba-inu", "ja")).toMatchObject({
      name: "柴犬",
      reading: "シバイヌ",
      description: "柴犬は日本原産の小型犬種です。",
      notes: null,
      isFallback: false,
      isHumanReviewed: true,
    });
    expect(breedTranslation("shiba-inu", "en")?.isFallback).toBe(false);
  });

  it("gives alternative names only in the languages that list them, in their order", () => {
    expect(
      rows.BreedAlternativeName.filter((row) => row.breedSlug === "shiba-inu").map(
        ({ locale, name, position }) => ({ locale, name, position }),
      ),
    ).toEqual([
      { locale: "en", name: "Shiba", position: 0 },
      { locale: "ja", name: "しばけん", position: 0 },
    ]);
    expect(rows.BreedAlternativeName.filter((row) => row.breedSlug === "akita")).toEqual([]);
  });

  it("leaves a disease's source empty in a language that cites none, rather than copying English", () => {
    const disease = (locale: string) =>
      rows.DiseaseTranslation.find(
        (row) => row.diseaseSlug === "patellar-luxation" && row.locale === locale,
      );
    expect(disease("en")).toMatchObject({
      sourceUrl: "https://example.org/patellar-luxation",
      sourceTitle: "Patellar Luxation in Dogs",
      sourcePublisher: "Example Veterinary College",
    });
    expect(disease("ja")).toMatchObject({
      name: "膝蓋骨脱臼",
      sourceUrl: null,
      sourceTitle: null,
      sourcePublisher: null,
    });
  });

  it("gives a fallback disease row no source, though the English row cites one", () => {
    const data = loadSeedData(FIXTURE);
    for (const disease of data.diseases) delete disease.translations.ja;
    const fallback = buildRows(data).DiseaseTranslation.find(
      (row) => row.diseaseSlug === "patellar-luxation" && row.locale === "ja",
    );
    expect(fallback).toMatchObject({
      name: "Patellar Luxation",
      isFallback: true,
      sourceUrl: null,
      sourceTitle: null,
      sourcePublisher: null,
    });
  });

  it("keeps the order of a multi-valued field in position, and the field's kind and cardinality", () => {
    expect(
      rows.BreedAttribute.filter((row) => row.breedSlug === "shiba-inu" && row.field === "colors"),
    ).toEqual([
      expect.objectContaining({ slug: "red", position: 0, kind: "colors", cardinality: "many" }),
      expect.objectContaining({ slug: "black", position: 1, kind: "colors", cardinality: "many" }),
    ]);
    expect(
      rows.BreedAttribute.find(
        (row) => row.breedSlug === "shiba-inu" && row.field === "kennelClubSize",
      ),
    ).toMatchObject({ slug: "small", kind: "sizes", cardinality: "one" });
  });

  it("writes what the data does not give as null and leaves out a field without a value", () => {
    expect(
      rows.BreedAttribute.filter(
        (row) => row.breedSlug === "akita" && row.field === "kennelClubSize",
      ),
    ).toEqual([]);
    expect(rows.Breed.find((breed) => breed.slug === "akita")).toMatchObject({
      heightMin: 64,
      heightMax: null,
      weightMin: null,
      weightMax: null,
      lifeExpectancy: null,
    });
    expect(rows.Breed.find((breed) => breed.slug === "shiba-inu")).toMatchObject({
      heightMin: 35,
      heightMax: 41,
      lifeExpectancy: 13.5,
    });
    const country = (slug: string) =>
      rows.Attribute.find((row) => row.kind === "countries" && row.slug === slug);
    expect(country("unknown")).toMatchObject({ countryKind: null, isoCode: null, hexCodes: null });
    expect(country("norway")).toMatchObject({
      countryKind: "country",
      isoCode: "NO",
      parentSlug: "europe-continent",
    });
    expect(rows.Attribute.find((row) => row.kind === "colors" && row.slug === "red")).toMatchObject(
      { hexCodes: '["#b9814d"]' },
    );
  });

  it("files a recognition without a group under no group, and keeps both a group and a status", () => {
    const recognition = (kennelClubSlug: string) =>
      rows.BreedRecognition.find(
        (row) => row.breedSlug === "akita" && row.kennelClubSlug === kennelClubSlug,
      );
    expect(recognition("fci")).toMatchObject({
      groupSlug: null,
      status: "recognized",
      standardNumber: "255",
    });
    expect(recognition("akc")).toMatchObject({
      groupSlug: "foundation-stock-service",
      status: "foundation-stock",
      standardNumber: null,
    });
  });

  it("orders Japanese by reading, English by name, and kinds without readings by position", () => {
    expect(attributeOrder("colors", "ja")).toEqual(["unknown", "black", "red"]);
    expect(attributeOrder("colors", "en")).toEqual(["black", "red", "unknown"]);
    expect(attributeOrder("sizes", "en")).toEqual(["unknown", "small", "large"]);
    expect(attributeOrder("sizes", "ja")).toEqual(["unknown", "small", "large"]);
  });

  it("orders and heads a fallback row by the rules of its own language", () => {
    const order = (locale: string) =>
      rows.BreedTranslation.filter((row) => row.locale === locale)
        .sort((left, right) => left.sortOrder - right.sortOrder)
        .map((row) => [row.breedSlug, row.indexHeading]);
    expect(order("en")).toEqual([
      ["affenpinscher", "A"],
      ["akita", "A"],
      ["norwegian-elkhound", "N"],
      ["shiba-inu", "S"],
    ]);
    // Japanese lists the English name of the fallback row under its Latin heading, after the
    // gojūon rows.
    expect(order("ja")).toEqual([
      ["affenpinscher", "ア"],
      ["shiba-inu", "サ"],
      ["norwegian-elkhound", "ナ"],
      ["akita", "A"],
    ]);
  });

  it("leaves the reading and index heading empty for kinds without readings", () => {
    const size = (locale: string) =>
      rows.AttributeTranslation.find(
        (row) => row.kind === "sizes" && row.slug === "small" && row.locale === locale,
      );
    expect(size("ja")).toMatchObject({ name: "小型", reading: null, indexHeading: null });
    expect(size("en")).toMatchObject({ reading: null, indexHeading: null });
    expect(
      rows.AttributeTranslation.find(
        (row) => row.kind === "colors" && row.slug === "red" && row.locale === "ja",
      ),
    ).toMatchObject({ reading: "レッド", indexHeading: "ラ" });
  });

  it("gives each language its words from its locale file", () => {
    expect(rows.Locale.map(({ code }) => code)).toEqual(LOCALES.map(({ code }) => code));
    expect(rows.Locale.filter(({ code }) => code === "en" || code === "ja")).toEqual([
      {
        code: "en",
        tag: "en",
        position: 0,
        endonym: "English",
        imageViewSide: "side view",
        imageViewFront: "front view",
        imageAltTemplate: "{name}, {view}",
      },
      {
        code: "ja",
        tag: "ja",
        position: 1,
        endonym: "日本語",
        imageViewSide: "横向き",
        imageViewFront: "正面",
        imageAltTemplate: "{name}（{view}）",
      },
    ]);
  });

  it("makes an image row for each picture present, with the size in its PNG header", () => {
    expect(rows.BreedImage).toEqual([
      {
        breedSlug: "shiba-inu",
        view: "side",
        path: "breeds/shiba-inu/side.png",
        width: 4,
        height: 3,
        contentType: "image/png",
      },
      {
        breedSlug: "shiba-inu",
        view: "front",
        path: "breeds/shiba-inu/front.png",
        width: 3,
        height: 5,
        contentType: "image/png",
      },
    ]);
  });

  it("records a breed's former slugs", () => {
    expect(rows.BreedFormerSlug).toEqual([{ formerSlug: "akita-inu", breedSlug: "akita" }]);
  });

  it("gives every row of every translated table one row in each registered language", () => {
    /** `parent@locale` for each parent and language, sorted. */
    const everyLanguage = (parents: string[]) =>
      parents.flatMap((key) => LOCALES.map((locale) => `${key}@${locale.code}`)).sort();
    const present = (translations: Array<{ locale: string }>, keyOf: (row: never) => string) =>
      translations.map((row) => `${keyOf(row as never)}@${row.locale}`).sort();

    expect(present(rows.BreedTranslation, (row: { breedSlug: string }) => row.breedSlug)).toEqual(
      everyLanguage(rows.Breed.map((row) => row.slug)),
    );
    expect(
      present(rows.AttributeTranslation, (row: { kind: string; slug: string }) =>
        [row.kind, row.slug].join("/"),
      ),
    ).toEqual(everyLanguage(rows.Attribute.map((row) => [row.kind, row.slug].join("/"))));
    expect(
      present(rows.DiseaseTranslation, (row: { diseaseSlug: string }) => row.diseaseSlug),
    ).toEqual(everyLanguage(rows.Disease.map((row) => row.slug)));
    expect(
      present(rows.KennelClubTranslation, (row: { kennelClubSlug: string }) => row.kennelClubSlug),
    ).toEqual(everyLanguage(rows.KennelClub.map((row) => row.slug)));
    expect(
      present(
        rows.KennelClubGroupTranslation,
        (row: { kennelClubSlug: string; groupSlug: string }) =>
          [row.kennelClubSlug, row.groupSlug].join("/"),
      ),
    ).toEqual(
      everyLanguage(rows.KennelClubGroup.map((row) => [row.kennelClubSlug, row.slug].join("/"))),
    );
    expect(
      rows.KennelClubTranslation.find((row) => row.kennelClubSlug === "akc" && row.locale === "ja"),
    ).toMatchObject({ name: "American Kennel Club", isFallback: true });
  });
});

describe("buildRows on the real data", () => {
  const real = buildRows(loadSeedData(join(__dirname, "../../../data")));

  /** Lists whose headings go out of sequence when read in sortOrder, as `table locale: …`. */
  const outOfSequence = (
    table: string,
    translations: Array<{ locale: string; sortOrder: number; indexHeading: string | null }>,
  ) =>
    LOCALES.flatMap(({ code }) => {
      const headings = translations
        .filter((row) => row.locale === code)
        .sort((left, right) => left.sortOrder - right.sortOrder)
        .map((row) => row.indexHeading ?? "");
      const backwards = headings.filter(
        (heading, index) =>
          index > 0 &&
          headingRankOf(code, heading) < headingRankOf(code, headings[index - 1] ?? ""),
      );
      return backwards.length === 0 ? [] : [`${table} ${code}: ${backwards.join(" ")}`];
    });

  it("reads every list's headings in sequence when it is walked by sortOrder", () => {
    const kindsWithReadings = new Set(
      real.AttributeTranslation.filter((row) => row.indexHeading !== null).map((row) => row.kind),
    );
    expect([
      ...outOfSequence("BreedTranslation", real.BreedTranslation),
      ...outOfSequence("DiseaseTranslation", real.DiseaseTranslation),
      ...[...kindsWithReadings].flatMap((kind) =>
        outOfSequence(
          kind,
          real.AttributeTranslation.filter((row) => row.kind === kind),
        ),
      ),
    ]).toEqual([]);
  });
});
