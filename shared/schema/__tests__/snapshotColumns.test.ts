import Database from "better-sqlite3";
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { SNAPSHOT_STATEMENTS } from "../snapshot";

/**
 * Columns the snapshot leaves out on purpose, by table, each with why. Nothing the API answers
 * comes from them.
 */
const NOT_READ: Readonly<Record<string, readonly string[]>> = {
  // The attribute kinds and breed fields, and their order, come from the registry
  // (shared/registry/attributes.ts); these tables hold them for the foreign keys.
  AttributeKind: ["kind", "position"],
  BreedField: ["field", "kind", "cardinality", "listsBreeds"],
  // Copies of the field's kind and cardinality, for the keys that tie a value to its field.
  BreedAttribute: ["kind", "cardinality"],
  // Always "countries", for the key that ties a club's country to a country value.
  KennelClub: ["countryAttributeKind"],
  // The breed list orders by the collation key it computes in memory (shared/collation.ts),
  // which is the same order the seed numbered.
  BreedTranslation: ["sortOrder"],
};

/** Every table of the schema D1 is built from, with its columns. */
const tablesOfSchema = (): Map<string, string[]> => {
  const migrations = join(__dirname, "../../../worker/migrations");
  const database = new Database(":memory:");
  for (const file of ["0000_meta.sql", "0001_init.sql"])
    database.exec(readFileSync(join(migrations, file), "utf8"));
  const names = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as { name: string }[];
  const tables = new Map(
    names.map(({ name }) => [
      name,
      (database.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map(
        (column) => column.name,
      ),
    ]),
  );
  database.close();
  return tables;
};

/** The columns each of the snapshot's statements reads, by table. */
const tablesRead = (): Map<string, string[]> =>
  new Map(
    SNAPSHOT_STATEMENTS.map((sql) => {
      const [, columns = "", table = ""] = /^SELECT (.+) FROM "(\w+)"$/.exec(sql) ?? [];
      return [table, [...columns.matchAll(/"(\w+)"/g)].map(([, column]) => column ?? "")];
    }),
  );

describe("the snapshot's statements", () => {
  it("read every column of every table, but those left out on purpose", () => {
    const read = tablesRead();
    const unread: Record<string, string[]> = {};
    for (const [table, columns] of tablesOfSchema()) {
      const missing = columns.filter(
        (column) => !read.get(table)?.includes(column) && !NOT_READ[table]?.includes(column),
      );
      if (missing.length > 0) unread[table] = missing;
    }
    expect(unread).toEqual({});
  });
});
