/**
 * Runs in Node before the workerd tests: builds the rows of the seed data fixture tree with
 * the same buildRows the seed uses and hands them to the tests as INSERT statements. The
 * real 13 MB seed loads in the Node suite (worker/scripts/__tests__/initSql.test.ts).
 */
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { buildRows } from "../../prisma/seeds/rows";
import { loadSeedData } from "../../shared/data/load";
import { toInsertSql } from "../scripts/seedSql";

const FIXTURE = join(__dirname, "../../shared/data/__tests__/fixtures/data");

export default function setup(project: TestProject) {
  const rows = buildRows(loadSeedData(FIXTURE));
  // buildRows lists the tables parents first, and D1 checks each row as it goes in.
  const statements = Object.entries(rows).flatMap(([table, tableRows]) =>
    (tableRows as Record<string, unknown>[]).map((row) => toInsertSql(table, row)),
  );
  project.provide("fixtureSeedSql", statements.join("\n"));
}

declare module "vitest" {
  export interface ProvidedContext {
    fixtureSeedSql: string;
  }
}
