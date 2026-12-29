import Database from "better-sqlite3";
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { MIGRATION_FILES } from "../migrations";

const read = (file: string) => readFileSync(file, "utf-8");

/**
 * Runs a migration file the way D1 does: in one transaction with foreign keys enforced, where
 * the file's `PRAGMA foreign_keys = OFF` has no effect.
 */
const runLikeD1 = (database: Database.Database, sql: string) => {
  database.exec("BEGIN");
  try {
    database.exec(sql);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
};

const dataTables = (database: Database.Database) =>
  (
    database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
  )
    .map(({ name }) => name)
    .filter((name) => name !== "_meta");

const rowCount = (database: Database.Database, table: string) =>
  (database.prepare(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n;

describe("0001_init.sql", () => {
  it("reloads a database that already holds every table with rows, keeping the data version", () => {
    const database = new Database(":memory:");
    database.pragma("foreign_keys = ON");
    runLikeD1(database, read(MIGRATION_FILES.meta));
    runLikeD1(database, read(MIGRATION_FILES.init));
    runLikeD1(database, read(MIGRATION_FILES.seed));
    database.exec(`
      INSERT INTO "_meta" (key, value) VALUES ('dataVersion', '0123abcd');
      INSERT INTO "BreedFormerSlug" (formerSlug, breedSlug)
        SELECT 'former-' || slug, slug FROM "Breed" LIMIT 1;
    `);
    const tables = dataTables(database);
    expect(tables.filter((table) => rowCount(database, table) === 0)).toEqual([]);

    runLikeD1(database, read(MIGRATION_FILES.init));

    expect(tables.filter((table) => rowCount(database, table) > 0)).toEqual([]);
    expect(database.prepare(`SELECT value FROM "_meta" WHERE key = 'dataVersion'`).get()).toEqual({
      value: "0123abcd",
    });
  });
});
