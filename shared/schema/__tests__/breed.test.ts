import { createHash } from "node:crypto";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SourceBreed, SourceData } from "../../data/load";
import { LOCALES } from "../../registry/locales";
import { encodeId } from "../ids";
import { createTestApi, FIXTURE } from "./testApi";

const breedIn = (data: SourceData, slug: string): SourceBreed => {
  const breed = data.breeds.find((candidate) => candidate.slug === slug);
  if (!breed) throw new Error(`The fixture has no ${slug}`);
  return breed;
};

/** Cases the fixture tree does not have on its own. */
const addCases = (data: SourceData) => {
  const shiba = breedIn(data, "shiba-inu");
  // Orders that are neither the values' position nor their slugs' or names' spelling.
  data.attributes.colors.push({
    slug: "white",
    hexCodes: ["#ffffff"],
    translations: { en: { name: "White" }, ja: { name: "ホワイト", reading: "ホワイト" } },
  });
  shiba.colors = ["white", "black", "red"];
  data.diseases.push({ slug: "cataract", translations: { en: { name: "Cataract" } } });
  shiba.diseases = ["patellar-luxation", "cataract", "hip-dysplasia"];
  const english = shiba.translations.en;
  if (english) english.alternativeNames = ["Shiba", "Japanese Shiba Inu"];
  // A breed with a front picture only.
  breedIn(data, "akita").images = [
    {
      view: "front",
      file: "breeds/akita/images/front.png",
      width: 3,
      height: 5,
      contentHash: "0123456789abcdef",
    },
  ];
  // The Japanese text reviewed on another day than the English one.
  const affenpinscher = breedIn(data, "affenpinscher");
  const japanese = affenpinscher.translations.ja;
  if (japanese)
    affenpinscher.translations.ja = { ...japanese, isHumanReviewed: true, updatedAt: "2026-12-23" };
};

const api = createTestApi({ change: addCases });
const { executeQuery } = api;

describe("attribute fields", () => {
  it("returns null for a single-valued field the breed has no value in", async () => {
    // affenpinscher has the kennel club size small and no size.
    expect(
      await executeQuery(`{
        breed(slug: "affenpinscher") { size { slug } kennelClubSize { slug } country { slug } }
      }`),
    ).toEqual({ breed: { size: null, kennelClubSize: { slug: "small" }, country: null } });
  });

  it("lists multi-valued fields and diseases in the data's order, in the language asked for", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "shiba-inu", locale: JA) {
          country { slug name }
          colors { slug name }
          diseases { slug }
          roles { slug }
        }
      }`),
    ).toEqual({
      breed: {
        country: { slug: "japan", name: "日本" },
        colors: [
          { slug: "white", name: "ホワイト" },
          { slug: "black", name: "ブラック" },
          { slug: "red", name: "レッド" },
        ],
        diseases: [{ slug: "patellar-luxation" }, { slug: "cataract" }, { slug: "hip-dysplasia" }],
        roles: [],
      },
    });
  });
});

describe("measurements", () => {
  it("returns a range with one end when only one is known, and null when neither is", async () => {
    expect(
      await executeQuery(`{
        akita: breed(slug: "akita") { heightCm { min max } weightKg { min max } lifeExpectancyYears }
        shiba: breed(slug: "shiba-inu") { heightCm { min max } weightKg { min max } lifeExpectancyYears }
      }`),
    ).toEqual({
      akita: { heightCm: { min: 64, max: null }, weightKg: null, lifeExpectancyYears: null },
      shiba: {
        heightCm: { min: 35, max: 41 },
        weightKg: { min: 7, max: 11 },
        lifeExpectancyYears: 13.5,
      },
    });
  });
});

describe("alternative names", () => {
  it("returns the names in the language asked for only, in the data's order", async () => {
    expect(
      await executeQuery(`{
        ja: breed(slug: "shiba-inu", locale: JA) { alternativeNames { name locale } }
        en: breed(slug: "shiba-inu") { alternativeNames { name locale } }
      }`),
    ).toEqual({
      ja: { alternativeNames: [{ name: "しばけん", locale: "JA" }] },
      en: {
        alternativeNames: [
          { name: "Shiba", locale: "EN" },
          { name: "Japanese Shiba Inu", locale: "EN" },
        ],
      },
    });
  });

  it("returns the names of each language named, in that order", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "shiba-inu") { alternativeNames(locales: [JA, EN]) { name locale } }
      }`),
    ).toEqual({
      breed: {
        alternativeNames: [
          { name: "しばけん", locale: "JA" },
          { name: "Shiba", locale: "EN" },
          { name: "Japanese Shiba Inu", locale: "EN" },
        ],
      },
    });
  });

  it("does not fill a language without names of its own with the English ones", async () => {
    // akita has no Japanese file: its name falls back to English, its other names do not.
    expect(
      await executeQuery(`{
        breed(slug: "akita", locale: JA) { name alternativeNames { name } }
      }`),
    ).toEqual({ breed: { name: "Akita", alternativeNames: [] } });
  });
});

/** The first 16 hex characters of the SHA-256 of a file, which a picture's URL holds. */
const hashOfFile = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
const shibaPicture = (root: string, view: string) =>
  join(root, "breeds/shiba-inu/images", `${view}.png`);

describe("images", () => {
  it("builds each picture's URL from the image host, the slug, the view and the hash of its bytes, and its alt text from the language's words", async () => {
    const sideHash = hashOfFile(shibaPicture(FIXTURE, "side"));
    const frontHash = hashOfFile(shibaPicture(FIXTURE, "front"));
    expect(
      await executeQuery(`{
        ja: breed(slug: "shiba-inu", locale: JA) { images { view url width height contentType alt } }
        en: breed(slug: "shiba-inu") { image { alt } front: image(view: FRONT) { alt } }
      }`),
    ).toEqual({
      ja: {
        images: [
          {
            view: "SIDE",
            url: `https://images.iiinu.io/breeds/shiba-inu/side.${sideHash}.png`,
            width: 4,
            height: 3,
            contentType: "image/png",
            alt: "柴犬（横向き）",
          },
          {
            view: "FRONT",
            url: `https://images.iiinu.io/breeds/shiba-inu/front.${frontHash}.png`,
            width: 3,
            height: 5,
            contentType: "image/png",
            alt: "柴犬（正面）",
          },
        ],
      },
      en: { image: { alt: "Shiba Inu, side view" }, front: { alt: "Shiba Inu, front view" } },
    });
  });

  it("gives a picture a new URL when any of its bytes change, not only its header", async () => {
    const root = mkdtempSync(join(tmpdir(), "breed-images-"));
    try {
      cpSync(FIXTURE, root, { recursive: true });
      const sideUrl = async () => {
        const { breed } = await createTestApi({ dataRoot: root }).executeQuery(
          `{ breed(slug: "shiba-inu") { image { url } } }`,
        );
        return (breed as { image: { url: string } }).image.url;
      };
      const before = await sideUrl();
      appendFileSync(shibaPicture(root, "side"), Buffer.from([0]));
      const after = await sideUrl();
      expect(after).not.toBe(before);
      expect(after).toBe(
        `https://images.iiinu.io/breeds/shiba-inu/side.${hashOfFile(shibaPicture(root, "side"))}.png`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns null for a view the breed has no picture of", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "akita") { images { view } image { view } front: image(view: FRONT) { view } }
      }`),
    ).toEqual({ breed: { images: [{ view: "FRONT" }], image: null, front: { view: "FRONT" } } });
  });
});

describe("texts", () => {
  it("returns null, not an empty text, for a text the breed does not have", async () => {
    expect(
      await executeQuery(`{
        affenpinscher: breed(slug: "affenpinscher") { description history reading }
        shiba: breed(slug: "shiba-inu", locale: JA) { description features reading indexHeading }
      }`),
    ).toEqual({
      affenpinscher: { description: null, history: null, reading: null },
      shiba: {
        description: "柴犬は日本原産の小型犬種です。",
        features: null,
        reading: "シバイヌ",
        indexHeading: "サ",
      },
    });
  });

  it("gives the review mark of the text in the language asked for, and the later of that text's date and the breed's own", async () => {
    expect(
      await executeQuery(`{
        en: breed(slug: "affenpinscher") { isHumanReviewed updatedAt }
        ja: breed(slug: "affenpinscher", locale: JA) { isHumanReviewed updatedAt }
        fallback: breed(slug: "akita", locale: JA) { isHumanReviewed updatedAt }
      }`),
    ).toEqual({
      en: { isHumanReviewed: false, updatedAt: "2026-12-21" },
      // The Japanese text changed after the breed's own values (2026-12-21).
      ja: { isHumanReviewed: true, updatedAt: "2026-12-23" },
      // The fallback shows the English text and its mark; the breed's own values (2026-12-20)
      // changed after that text (2026-12-19).
      fallback: { isHumanReviewed: true, updatedAt: "2026-12-20" },
    });
  });
});

describe("translations", () => {
  it("marks a language without texts of its own as a fallback and leaves it out of the translated languages", async () => {
    expect(
      await executeQuery(`{
        akita: breed(slug: "akita", locale: JA) { name isFallback translatedLocales }
        shiba: breed(slug: "shiba-inu", locale: JA) { name isFallback translatedLocales }
      }`),
    ).toEqual({
      akita: { name: "Akita", isFallback: true, translatedLocales: ["EN"] },
      shiba: { name: "柴犬", isFallback: false, translatedLocales: ["EN", "JA"] },
    });
  });

  it("returns each language's texts with that language's own marks, in the order named", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "affenpinscher") {
          translations(locales: [JA, EN]) { locale isFallback name reading isHumanReviewed updatedAt }
        }
        akita: breed(slug: "akita") { translations { locale isFallback name } }
      }`),
    ).toEqual({
      breed: {
        translations: [
          {
            locale: "JA",
            isFallback: false,
            name: "アーフェンピンシャー",
            reading: "アーフェンピンシャー",
            isHumanReviewed: true,
            updatedAt: "2026-12-23",
          },
          {
            locale: "EN",
            isFallback: false,
            name: "Affenpinscher",
            reading: null,
            isHumanReviewed: false,
            updatedAt: "2026-12-21",
          },
        ],
      },
      // Akita has English texts only: every other language falls back to them.
      akita: {
        translations: LOCALES.map(({ enumName }) => ({
          locale: enumName,
          isFallback: enumName !== "EN",
          name: "Akita",
        })),
      },
    });
  });
});

describe("slugs", () => {
  it("finds a breed by a slug it had before, and returns its current slug and id", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "akita-inu") { slug id }
        node(id: "${encodeId("Breed", "akita-inu")}") { id ... on Breed { slug } }
      }`),
    ).toEqual({
      breed: { slug: "akita", id: encodeId("Breed", "akita") },
      node: { id: encodeId("Breed", "akita"), slug: "akita" },
    });
  });

  it("returns null for a slug no breed has or had", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "tama") { slug }
        node(id: "${encodeId("Breed", "tama")}") { id }
      }`),
    ).toEqual({ breed: null, node: null });
  });

  it("finds a breed by its id in the language asked for", async () => {
    expect(
      await executeQuery(`{
        node(id: "${encodeId("Breed", "shiba-inu")}", locale: JA) { ... on Breed { name } }
      }`),
    ).toEqual({ node: { name: "柴犬" } });
  });
});

describe("finding a breed by slug", () => {
  it("finds aliased breeds and nodes in one document, by current and former slugs", async () => {
    const data = await api.executeQuery(`{
      a: breed(slug: "shiba-inu") { slug }
      b: breed(slug: "akita-inu") { slug }
      c: breed(slug: "no-such-breed") { slug }
      d: node(id: "${encodeId("Breed", "affenpinscher")}") { id }
    }`);
    expect(data).toMatchObject({ a: { slug: "shiba-inu" }, b: { slug: "akita" }, c: null });
    expect(data.d).not.toBeNull();
  });
});
