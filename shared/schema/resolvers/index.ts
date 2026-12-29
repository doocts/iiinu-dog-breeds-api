import type { PrismaClient } from "@prisma/client";
import { LOCALES } from "../../registry/locales";

type Context = { prisma: PrismaClient };

/** The key in `_meta` that the release scripts (worker/scripts/d1Sync.ts) write. */
const DATA_VERSION_KEY = "dataVersion";

export const resolvers = {
  Query: {
    locales: () => LOCALES.map((locale) => ({ code: locale.enumName, tag: locale.tag })),
    meta: () => ({}),
  },
  Meta: {
    dataVersion: async (_meta: unknown, _args: unknown, { prisma }: Context): Promise<string> => {
      const row = await prisma.meta.findUnique({ where: { key: DATA_VERSION_KEY } });
      // A database that no release has loaded has no version, and the field promises one.
      if (!row) throw new Error("The database records no data version.");
      return row.value;
    },
  },
};
