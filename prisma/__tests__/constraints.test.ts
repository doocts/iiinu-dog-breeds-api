import Database from "better-sqlite3";
import { readFileSync } from "fs";
import { join } from "path";
import { beforeEach, describe, expect, it } from "vitest";

// The SQL D1 is built from, so the rules below hold where the API reads, not only in Prisma.
const INIT_SQL = readFileSync(join(__dirname, "../../worker/migrations/0001_init.sql"), "utf-8");

let database: Database.Database;

const run = (sql: string, ...values: unknown[]) => database.prepare(sql).run(...values);
const count = (table: string): number =>
  (database.prepare(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n;

const linkBreed = (
  field: string,
  kind: string,
  slug: string,
  position: number,
  cardinality: string,
) =>
  run(
    `INSERT INTO "BreedAttribute" (breedSlug, field, kind, slug, position, cardinality)
     VALUES ('shiba-inu', ?, ?, ?, ?, ?)`,
    field,
    kind,
    slug,
    position,
    cardinality,
  );

beforeEach(() => {
  database = new Database(":memory:");
  database.exec(INIT_SQL);
  database.pragma("foreign_keys = ON");
  database.exec(`
    INSERT INTO "Locale" (code, tag, position, endonym, imageViewSide, imageViewFront, imageAltTemplate)
      VALUES ('en', 'en', 0, 'English', 'side', 'front', '{name}, {view}'),
             ('ja', 'ja', 1, '日本語', '横向き', '正面', '{name}（{view}）');
    INSERT INTO "AttributeKind" (kind, position) VALUES ('sizes', 0), ('countries', 1), ('colors', 2);
    INSERT INTO "BreedField" (field, kind, cardinality, listsBreeds) VALUES
      ('size', 'sizes', 'one', 1), ('kennelClubSize', 'sizes', 'one', 0), ('colors', 'colors', 'many', 1);
    INSERT INTO "Attribute" (kind, slug, parentSlug, position) VALUES
      ('sizes', 'small', NULL, 0), ('sizes', 'medium', NULL, 1),
      ('colors', 'red', NULL, 0), ('colors', 'black', NULL, 1),
      ('countries', 'asia', NULL, 0), ('countries', 'japan', 'asia', 1);
    INSERT INTO "AttributeTranslation" (kind, slug, locale, name, sortOrder, indexHeading, isFallback)
      VALUES ('sizes', 'small', 'en', 'Small', 1, 'S', 0);
    INSERT INTO "Breed" (slug, updatedAt) VALUES ('shiba-inu', '2026-12-01');
    INSERT INTO "KennelClub" (slug, abbreviation, position) VALUES ('fci', 'FCI', 0), ('akc', 'AKC', 1);
    INSERT INTO "KennelClubGroup" (kennelClubSlug, slug, parentSlug, position) VALUES
      ('fci', 'group-5', NULL, 0), ('akc', 'herding', NULL, 0);
  `);
});

describe("breed attributes", () => {
  it("refuse a second value for a single-valued field, also when the row claims to be multi-valued", () => {
    linkBreed("size", "sizes", "small", 0, "one");
    expect(() => linkBreed("size", "sizes", "medium", 0, "one")).toThrow(/UNIQUE/);
    expect(() => linkBreed("size", "sizes", "medium", 0, "many")).toThrow(/FOREIGN KEY/);
  });

  it("keep every value of a multi-valued field", () => {
    linkBreed("colors", "colors", "red", 0, "many");
    linkBreed("colors", "colors", "black", 1, "many");
    expect(count("BreedAttribute")).toBe(2);
  });

  it("refuse a field that points at another kind, and accept one the registry lets share a kind", () => {
    run(`INSERT INTO "Attribute" (kind, slug, position) VALUES ('colors', 'small', 2)`);
    expect(() => linkBreed("size", "colors", "small", 0, "one")).toThrow(/FOREIGN KEY/);
    linkBreed("kennelClubSize", "sizes", "small", 0, "one");
    expect(count("BreedAttribute")).toBe(1);
  });

  it("refuse a field the registry does not list", () => {
    expect(() => linkBreed("colour", "colors", "red", 0, "many")).toThrow(/FOREIGN KEY/);
  });
});

describe("attributes", () => {
  it("take their translations and breed links with them when deleted", () => {
    linkBreed("size", "sizes", "small", 0, "one");
    run(`DELETE FROM "Attribute" WHERE kind = 'sizes' AND slug = 'small'`);
    expect(count("AttributeTranslation")).toBe(0);
    expect(count("BreedAttribute")).toBe(0);
  });

  it("cannot be deleted while they have children", () => {
    expect(() => run(`DELETE FROM "Attribute" WHERE kind = 'countries' AND slug = 'asia'`)).toThrow(
      /FOREIGN KEY/,
    );
  });
});

describe("kennel club groups and recognitions", () => {
  it("refuse a group whose parent belongs to another club", () => {
    expect(() =>
      run(
        `INSERT INTO "KennelClubGroup" (kennelClubSlug, slug, parentSlug, position)
         VALUES ('akc', 'section-1', 'group-5', 1)`,
      ),
    ).toThrow(/FOREIGN KEY/);
  });

  it("refuse a recognition in another club's group, and accept one without a group", () => {
    expect(() =>
      run(
        `INSERT INTO "BreedRecognition" (breedSlug, kennelClubSlug, groupSlug, status)
         VALUES ('shiba-inu', 'akc', 'group-5', 'recognized')`,
      ),
    ).toThrow(/FOREIGN KEY/);
    run(
      `INSERT INTO "BreedRecognition" (breedSlug, kennelClubSlug, groupSlug, status, standardNumber)
       VALUES ('shiba-inu', 'fci', NULL, 'recognized', '257')`,
    );
    expect(count("BreedRecognition")).toBe(1);
  });
});

describe("translations", () => {
  it("refuse a language the Locale table does not hold", () => {
    expect(() =>
      run(
        `INSERT INTO "AttributeTranslation" (kind, slug, locale, name, sortOrder, indexHeading, isFallback)
         VALUES ('sizes', 'medium', 'fr', 'Moyen', 1, 'M', 0)`,
      ),
    ).toThrow(/FOREIGN KEY/);
  });
});
