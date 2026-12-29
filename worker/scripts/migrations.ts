/** The committed SQL files that build the D1 database, and the frame they share. */
import * as path from "path";

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");

export const MIGRATION_FILES = {
  /** Creates the _meta table that records which data version D1 holds. */
  meta: path.join(MIGRATIONS_DIR, "0000_meta.sql"),
  /** Drops and recreates every table (generate-init-sql.ts). */
  init: path.join(MIGRATIONS_DIR, "0001_init.sql"),
  /** Inserts every row of the local SQLite database (generate-seed-sql.ts). */
  seed: path.join(MIGRATIONS_DIR, "0002_seed.sql"),
};

type D1SqlFile = {
  /** What the file is, as in "seed file". */
  kind: string;
  /** Further comment lines, such as where the data came from. */
  notes?: string[];
  /** Statements to run with foreign key checks deferred. */
  body: string[];
};

/** A generated D1 SQL file: header comments, the foreign key pragmas, then the statements. */
export function buildD1SqlFile({ kind, notes = [], body }: D1SqlFile): string {
  return [
    `-- Auto-generated ${kind} for Cloudflare D1`,
    ...notes,
    "",
    "PRAGMA foreign_keys = OFF;",
    // D1 loads a file all or nothing, and foreign_keys = OFF is ignored while it does. Deferring
    // the checks to the end of the load lets rows load in any order. It does not defer the
    // actions (ON DELETE CASCADE), so tables must still drop children first.
    "PRAGMA defer_foreign_keys = ON;",
    "",
    ...body,
    "PRAGMA foreign_keys = ON;",
  ].join("\n");
}

/**
 * The tables in an order that puts each one after the tables it references (a table's
 * reference to itself is ignored); ties keep the order given. Reversed, it drops children
 * before their parents.
 */
export function parentsFirst(references: ReadonlyMap<string, readonly string[]>): string[] {
  const ordered: string[] = [];
  const placed = new Set<string>();
  let remaining = [...references.keys()];
  while (remaining.length > 0) {
    const next = remaining.filter((table) =>
      (references.get(table) ?? []).every(
        (parent) => parent === table || placed.has(parent) || !references.has(parent),
      ),
    );
    if (next.length === 0) throw new Error(`Tables reference each other: ${remaining.join(", ")}`);
    for (const table of next) {
      ordered.push(table);
      placed.add(table);
    }
    remaining = remaining.filter((table) => !placed.has(table));
  }
  return ordered;
}
