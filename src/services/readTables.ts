import type { PrismaClient } from "@prisma/client";
import type { ReadTables } from "../../shared/schema/snapshot";

/** The snapshot's read on SQLite: every statement in one transaction, so all see one state. */
export const prismaReadTables =
  (prisma: PrismaClient): ReadTables =>
  (statements) =>
    prisma.$transaction(
      statements.map((sql) => prisma.$queryRawUnsafe<Record<string, unknown>[]>(sql)),
    );
