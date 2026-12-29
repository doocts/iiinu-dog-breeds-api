import { env } from "cloudflare:test";
import { beforeAll } from "vitest";
import metaSql from "../migrations/0000_meta.sql?raw";
import initSql from "../migrations/0001_init.sql?raw";

/**
 * The statements of a migration file as D1's exec() takes them: one per line, without
 * comments or the PRAGMAs D1 does not support.
 */
const statementsOf = (sql: string): string[] =>
  sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter((statement) => statement !== "" && !statement.startsWith("PRAGMA"));

beforeAll(async () => {
  await env.DB.exec(`${[...statementsOf(metaSql), ...statementsOf(initSql)].join(";\n")};`);
  await env.DB.prepare(`INSERT INTO "_meta" (key, value) VALUES ('dataVersion', '0123abcd')`).run();
});
