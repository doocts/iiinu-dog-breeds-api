import { env } from "cloudflare:test";
import { beforeAll } from "vitest";
import initSql from "../migrations/0001_init.sql?raw";

beforeAll(async () => {
  // Create the schema (DROP TABLE, then CREATE TABLE)
  // D1 exec() runs one statement per line: strip comments, collapse each
  // statement to a single line, and drop PRAGMAs D1 does not support
  const statements = initSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((stmt) => stmt.replace(/\s+/g, " ").trim())
    .filter((stmt) => stmt !== "" && !stmt.startsWith("PRAGMA"));
  await env.DB.exec(statements.join(";\n") + ";");

  // The smallest data set the tests need
  await env.DB.batch([
    // --- Attribute masters ---
    env.DB.prepare(
      `INSERT INTO "Country" (id, nameEn, nameJa, slug) VALUES (1, 'Japan', '日本', 'japan')`,
    ),
    env.DB.prepare(
      `INSERT INTO "Country" (id, nameEn, nameJa, slug) VALUES (2, 'Germany', 'ドイツ', 'germany')`,
    ),
    env.DB.prepare(
      `INSERT INTO "Color" (id, nameEn, nameJa, slug) VALUES (1, 'Black', '黒', 'black')`,
    ),
    env.DB.prepare(
      `INSERT INTO "Color" (id, nameEn, nameJa, slug) VALUES (2, 'White', '白', 'white')`,
    ),
    env.DB.prepare(
      `INSERT INTO "Size" (id, nameEn, nameJa, slug) VALUES (1, 'Small', '小型', 'small')`,
    ),

    // --- Breeds ---
    env.DB.prepare(
      `INSERT INTO "Breed" (id, nameEn, nameJa, kana, slug, countrySlug, sizeSlug, isHumanReviewed)
       VALUES (1, 'Shiba Inu', '柴犬', 'しばいぬ', 'shiba-inu', 'japan', 'small', 0)`,
    ),
    env.DB.prepare(
      `INSERT INTO "Breed" (id, nameEn, nameJa, kana, slug, countrySlug, isHumanReviewed)
       VALUES (2, 'German Shepherd', 'ジャーマン・シェパード・ドッグ', 'じゃーまんしぇぱーど', 'german-shepherd', 'germany', 0)`,
    ),
    env.DB.prepare(
      `INSERT INTO "Breed" (id, nameEn, nameJa, kana, slug, isHumanReviewed, lifeExpectancy)
       VALUES (3, 'Poodle', 'プードル', 'ぷーどる', 'poodle', 1, 14)`,
    ),

    // --- Translations, one row per language, as the seed builds them ---
    ...[
      ["shiba-inu", "ja", "柴犬", "シバイヌ", 1, "サ"],
      ["shiba-inu", "en", "Shiba Inu", null, 3, "S"],
      [
        "german-shepherd",
        "ja",
        "ジャーマン・シェパード・ドッグ",
        "ジャーマンシェパードドッグ",
        2,
        "サ",
      ],
      ["german-shepherd", "en", "German Shepherd", null, 1, "G"],
      ["poodle", "ja", "プードル", "プードル", 3, "ハ"],
      ["poodle", "en", "Poodle", null, 2, "P"],
    ].map((row) =>
      env.DB.prepare(
        `INSERT INTO "BreedTranslation" (breedSlug, locale, name, reading, sortOrder, indexHeading)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(...row),
    ),
    ...[
      ["Country", "japan", "ja", "日本", 1, "ニ"],
      ["Country", "japan", "en", "Japan", 2, "J"],
      ["Country", "germany", "ja", "ドイツ", 2, "タ"],
      ["Country", "germany", "en", "Germany", 1, "G"],
      ["Color", "black", "ja", "黒", 1, "#"],
      ["Color", "black", "en", "Black", 1, "B"],
      ["Color", "white", "ja", "白", 2, "#"],
      ["Color", "white", "en", "White", 2, "W"],
      ["Size", "small", "ja", "小型", 1, "#"],
      ["Size", "small", "en", "Small", 1, "S"],
    ].map((row) =>
      env.DB.prepare(
        `INSERT INTO "Translation" (model, slug, locale, name, sortOrder, indexHeading)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(...row),
    ),

    env.DB.prepare(
      `INSERT INTO "BreedAlias" (id, nameEn, nameJa, breedSlug) VALUES (1, 'Shiba', '柴', 'shiba-inu')`,
    ),
    env.DB.prepare(
      `INSERT INTO "BreedAliasTranslation" (aliasId, locale, name) VALUES (1, 'ja', '柴'), (1, 'en', 'Shiba')`,
    ),

    env.DB.prepare(
      `INSERT INTO "Disease" (id, nameEn, nameJa, slug) VALUES (2, 'Glaucoma', '緑内障', 'glaucoma')`,
    ),
    env.DB.prepare(
      `INSERT INTO "DiseaseTranslation" (diseaseSlug, locale, name, sortOrder, indexHeading)
       VALUES ('glaucoma', 'ja', '緑内障', 1, 'ラ'), ('glaucoma', 'en', 'Glaucoma', 1, 'G')`,
    ),
    env.DB.prepare(`INSERT INTO "_BreedToDisease" ("A", "B") VALUES (2, 2)`), // German Shepherd → Glaucoma

    // --- Many-to-many: Breed ↔ Color (A=Breed.id, B=Color.id) ---
    env.DB.prepare(`INSERT INTO "_BreedToColor" ("A", "B") VALUES (1, 1)`), // Shiba Inu → Black
    env.DB.prepare(`INSERT INTO "_BreedToColor" ("A", "B") VALUES (1, 2)`), // Shiba Inu → White
    env.DB.prepare(`INSERT INTO "_BreedToColor" ("A", "B") VALUES (2, 1)`), // German Shepherd → Black
  ]);
});
