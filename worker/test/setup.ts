import { env } from "cloudflare:test";
import { beforeAll, inject } from "vitest";
import metaSql from "../migrations/0000_meta.sql?raw";
import initSql from "../migrations/0001_init.sql?raw";

/**
 * The statements of a migration file as D1's exec() takes them: one per line, without
 * comments or the PRAGMAs D1 does not support. A statement ends with a semicolon at the end of
 * a line; one inside a seed text does not end it, and seed texts hold no raw line breaks.
 */
const statementsOf = (sql: string): string[] =>
  sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;[ \t]*$/m)
    .map((statement) => statement.replace(/\n/g, " ").trim())
    .filter((statement) => statement !== "" && !statement.startsWith("PRAGMA"));

beforeAll(async () => {
  // The fixture tree's rows (global-setup.ts) rather than the real seed: a few dozen rows
  // instead of 13 MB for every test file.
  const statements = [metaSql, initSql, inject("fixtureSeedSql")].flatMap(statementsOf);
  await env.DB.exec(`${statements.join(";\n")};`);
  await env.DB.prepare(`INSERT INTO "_meta" (key, value) VALUES ('dataVersion', '0123abcd')`).run();
});
