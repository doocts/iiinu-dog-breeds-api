/** Pure helpers for turning SQLite rows into a D1 seed script. */

import { parentsFirst } from "./migrations";

/** Tables that belong to SQLite or Prisma rather than to the app's data. */
function isBookkeepingTable(name: string): boolean {
  return name.startsWith("sqlite_") || name === "_prisma_migrations";
}

/**
 * Orders the database's tables for seeding, each after the tables it references, so the rows
 * load wherever foreign keys are checked as each row goes in (the Worker tests' D1, which
 * gets the file without its PRAGMAs). `references` maps each table to the tables its foreign
 * keys point at; the list comes from the database so that no table is left out.
 */
export function orderSeedTables(references: ReadonlyMap<string, readonly string[]>): string[] {
  return parentsFirst(new Map([...references].filter(([name]) => !isBookkeepingTable(name))));
}

/**
 * Renders a SQLite value as a SQL expression on one line. A line break becomes char(10):
 * SQLite has no escape for it inside a string and would keep a "\n" as two characters.
 */
export function toSqlValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number") return String(value);
  return String(value)
    .split(/\r\n|\r|\n/)
    .map((line) => `'${line.replace(/'/g, "''")}'`)
    .join(" || char(10) || ");
}

/** One INSERT OR REPLACE statement for a row. */
export function toInsertSql(table: string, row: Record<string, unknown>): string {
  const cols = Object.keys(row)
    .map((c) => `"${c}"`)
    .join(", ");
  const vals = Object.values(row).map(toSqlValue).join(", ");
  return `INSERT OR REPLACE INTO "${table}" (${cols}) VALUES (${vals});`;
}
