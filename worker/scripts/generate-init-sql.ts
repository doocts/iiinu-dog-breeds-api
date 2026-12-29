/**
 * generate-init-sql.ts
 *
 * Generates worker/migrations/0001_init.sql from the current Prisma schema.
 * Prepends DROP TABLE IF EXISTS so it can be safely re-applied to an existing D1 database.
 *
 * Usage:
 *   pnpm exec tsx worker/scripts/generate-init-sql.ts
 */

import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { buildD1SqlFile, MIGRATION_FILES } from "./migrations";

const ROOT = path.join(__dirname, "../..");

/**
 * Tables the release scripts own (0000_meta.sql). Prisma models them so the API can read them,
 * but the init file must neither drop nor create them: a reset keeps the recorded data version.
 */
const RELEASE_TABLES: ReadonlySet<string> = new Set(["_meta"]);

/** The table a generated statement creates or indexes. */
const tableOf = (statement: string): string | undefined =>
  statement.match(/^CREATE TABLE "([^"]+)"/m)?.[1] ?? statement.match(/ ON "([^"]+)"/)?.[1];

/**
 * Prisma's statements, each starting at its marker comment (`-- CreateTable`, `-- CreateIndex`).
 * Blank lines do not separate them: a table with a composite key has one inside it.
 */
function statementsOf(script: string): string[] {
  const statements = script
    .trim()
    .split(/^(?=-- [A-Z][A-Za-z]*$)/m)
    .map((statement) => statement.trim());
  const unmarked = statements.find((statement) => !/^-- [A-Z][A-Za-z]*\n/.test(statement));
  if (unmarked !== undefined) throw new Error(`Unexpected Prisma output: ${unmarked.slice(0, 80)}`);
  return statements;
}

/**
 * The tables in an order that drops each table before the tables it references. D1 enforces
 * foreign keys while it loads the file, and deferring them defers the checks, not the actions:
 * dropping a parent first makes a later drop cascade into a child whose parent is gone, and
 * the load fails with "no such table".
 */
function childrenFirst(creates: string[]): string[] {
  const references = new Map(
    creates.map((statement) => {
      const table = tableOf(statement) as string;
      const parents = [...statement.matchAll(/REFERENCES "([^"]+)"/g)].map((match) => match[1]);
      return [table, new Set(parents.filter((parent) => parent !== table))];
    }),
  );
  const ordered: string[] = [];
  const remaining = new Set(references.keys());
  while (remaining.size > 0) {
    const referenced = new Set(
      [...remaining].flatMap((table) => [...(references.get(table) ?? [])]),
    );
    const next = [...remaining].filter((table) => !referenced.has(table));
    if (next.length === 0)
      throw new Error(`Tables reference each other: ${[...remaining].join(", ")}`);
    for (const table of next) {
      ordered.push(table);
      remaining.delete(table);
    }
  }
  return ordered;
}

function main() {
  const createSql = execSync(
    "pnpm exec prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script",
    { cwd: ROOT, encoding: "utf-8" },
  );

  const statements = statementsOf(createSql).filter(
    (statement) => !RELEASE_TABLES.has(tableOf(statement) ?? ""),
  );
  // The DROP statements come from the CREATE statements so they never fall out of step with
  // the schema.
  const tableNames = childrenFirst(
    statements.filter((statement) => /^CREATE TABLE /m.test(statement)),
  );

  const sql = buildD1SqlFile({
    kind: "init file",
    body: [
      "-- Drop existing tables",
      ...tableNames.map((table) => `DROP TABLE IF EXISTS "${table}";`),
      "",
      "-- Recreate schema",
      statements.join("\n\n"),
      "",
    ],
  });

  fs.mkdirSync(path.dirname(MIGRATION_FILES.init), { recursive: true });
  fs.writeFileSync(MIGRATION_FILES.init, sql, "utf-8");
  console.log(`✅ Generated: ${MIGRATION_FILES.init}`);
}

main();
