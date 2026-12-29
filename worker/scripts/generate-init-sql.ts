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

function main() {
  const createSql = execSync(
    "pnpm exec prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script",
    { cwd: ROOT, encoding: "utf-8" },
  );

  // Prisma separates its statements, each under a comment line, by a blank line.
  const statements = createSql
    .trim()
    .split(/\n\s*\n/)
    .filter((statement) => !RELEASE_TABLES.has(tableOf(statement) ?? ""));
  // The DROP statements come from the CREATE statements so they never fall out of step with
  // the schema. Foreign key checks are deferred while the file loads, so their order is free.
  const tableNames = statements.flatMap((statement) =>
    /^CREATE TABLE /m.test(statement) ? [tableOf(statement) as string] : [],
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
