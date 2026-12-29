import type { PrismaClient } from "@prisma/client";
import type { SluggedRow } from "../../../types/domain";
import type { LocaleCode } from "../../../types/locales";
import { withLocale } from "../../../utils/locale";
import { findByIdOrSlug, type LookupArgs } from "./delegates";
import { logFailure, lookupLogContext } from "./errorLog";

export const listKennelClubs = async (
  prisma: PrismaClient,
  locale: LocaleCode,
): Promise<SluggedRow[]> => {
  const rows = await logFailure("[graphql][listKennelClubs] failed", { locale }, () =>
    prisma.kennelClub.findMany({ include: { country: true }, orderBy: { id: "asc" } }),
  );
  return withLocale(rows, locale);
};

export const getKennelClub = (
  prisma: PrismaClient,
  lookup: LookupArgs,
  locale: LocaleCode,
): Promise<SluggedRow | null> =>
  findByIdOrSlug(
    (id) => prisma.kennelClub.findUnique({ where: { id }, include: { country: true } }),
    (slug) => prisma.kennelClub.findUnique({ where: { slug }, include: { country: true } }),
    lookup,
    locale,
    (error) =>
      console.error("[graphql][getKennelClub] lookup failed", {
        ...lookupLogContext(lookup),
        error,
      }),
  );
