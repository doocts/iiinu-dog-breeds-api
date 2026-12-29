import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import Database from "better-sqlite3";
import {
  aliasTranslationRows,
  breedTranslationRows,
  diseaseTranslationRows,
  masterTranslationRows,
} from "../../../prisma/seeds/translation";
import { LOCALES } from "../../types/locales";
import { MASTERS } from "../../types/masters";

/**
 * The schema as D1 creates it. Building it with `prisma db push` would take seconds per file;
 * CI already fails when this file and schema.prisma disagree.
 */
const INIT_SQL = readFileSync(
  path.join(__dirname, "../../../worker/migrations/0001_init.sql"),
  "utf8",
);

export type TestDatabase = {
  prisma: PrismaClient;
  /** Every SQL statement Prisma has sent, in order. */
  statements: string[];
  /** Fills the translation tables from the rows inserted so far, as the seed does. */
  fillTranslations: () => Promise<void>;
  close: () => Promise<void>;
};

const BY_ID = { orderBy: { id: "asc" } } as const;

type FindManyDelegate = { findMany(args: object): Promise<Array<Record<string, unknown>>> };

/** An empty SQLite database of its own, read through the same Prisma client the server uses. */
export const createTestDatabase = (): TestDatabase => {
  const directory = mkdtempSync(path.join(tmpdir(), "breeds-api-test-"));
  const file = path.join(directory, "test.db");
  const database = new Database(file);
  database.exec(INIT_SQL);
  database.close();

  const prisma = new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: `file:${file}` }),
    log: [{ emit: "event", level: "query" }],
  });
  const statements: string[] = [];
  prisma.$on("query", (event) => statements.push(event.query));

  const fillTranslations = async () => {
    const locales = LOCALES.map((locale) => locale.code);
    const breeds = await prisma.breed.findMany(BY_ID);
    await prisma.breedTranslation.createMany({ data: breedTranslationRows(breeds, locales) });
    const diseases = await prisma.disease.findMany(BY_ID);
    await prisma.diseaseTranslation.createMany({
      data: diseaseTranslationRows(diseases, locales),
    });
    const aliases = await prisma.breedAlias.findMany(BY_ID);
    await prisma.breedAliasTranslation.createMany({
      data: aliasTranslationRows(aliases, locales),
    });
    for (const singular of [...MASTERS.map((master) => master.singular), "kennelClub"]) {
      const delegate = (prisma as unknown as Record<string, FindManyDelegate>)[singular];
      const rows = (await delegate?.findMany(BY_ID)) ?? [];
      const model = singular.charAt(0).toUpperCase() + singular.slice(1);
      await prisma.translation.createMany({ data: masterTranslationRows(model, rows, locales) });
    }
  };

  const close = async () => {
    await prisma.$disconnect();
    rmSync(directory, { recursive: true, force: true });
  };

  return { prisma, statements, fillTranslations, close };
};
