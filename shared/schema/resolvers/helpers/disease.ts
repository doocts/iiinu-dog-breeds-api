import type { PrismaClient } from "@prisma/client";
import type { SluggedRow } from "../../../types/domain";
import type { LocaleCode } from "../../../types/locales";
import { withLocale } from "../../../utils/locale";
import { findByIdOrSlug, type LookupArgs } from "./delegates";
import { logFailure, lookupLogContext } from "./errorLog";

export const listDiseases = async (
  prisma: PrismaClient,
  locale: LocaleCode,
): Promise<SluggedRow[]> => {
  const rows = await logFailure("[graphql][listDiseases] failed", { locale }, () =>
    prisma.disease.findMany(),
  );
  return withLocale(rows, locale);
};

export const getDisease = (
  prisma: PrismaClient,
  lookup: LookupArgs,
  locale: LocaleCode,
): Promise<SluggedRow | null> =>
  findByIdOrSlug(
    (id) => prisma.disease.findUnique({ where: { id } }),
    (slug) => prisma.disease.findUnique({ where: { slug } }),
    lookup,
    locale,
    (error) =>
      console.error("[graphql][getDisease] lookup failed", { ...lookupLogContext(lookup), error }),
  );
