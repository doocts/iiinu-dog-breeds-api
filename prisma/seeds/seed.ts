/**
 * pnpm prisma:seed: replaces the rows of every data table with the rows built from `data/`.
 * `_meta` is left alone: the release scripts own it.
 */
import type { PrismaPromise } from "@prisma/client";
import { loadSeedData } from "../../shared/data/load";
import { buildRows } from "../../shared/dataset/build";
import type { DatasetRows as DatabaseRows } from "../../shared/dataset/rows";
import { prisma } from "./client";

type Table = keyof DatabaseRows;

/** The model's delegate. DatabaseRows already types each table's rows by the model's input. */
type Delegate = {
  createMany(args: { data: unknown[] }): PrismaPromise<unknown>;
  deleteMany(): PrismaPromise<unknown>;
};
const delegateOf = (table: Table) =>
  prisma[
    `${table.charAt(0).toLowerCase()}${table.slice(1)}` as Uncapitalize<Table>
  ] as unknown as Delegate;

async function main() {
  const rows = buildRows(loadSeedData("data"));
  // buildRows lists the tables parents first: insert in that order, delete in the reverse.
  const tables = Object.keys(rows) as Table[];
  // One transaction, so a failed seed leaves the previous rows in place.
  await prisma.$transaction([
    ...[...tables].reverse().map((table) => delegateOf(table).deleteMany()),
    ...tables.map((table) => delegateOf(table).createMany({ data: rows[table] })),
  ]);
  for (const table of tables) console.log(`  ${table}: ${rows[table].length} rows`);
}

main()
  .catch((e) => {
    console.error("[FAIL]", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
