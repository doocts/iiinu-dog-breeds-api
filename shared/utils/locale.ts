import type { GraphQLError } from "graphql";
import type { Connection, LocalizedRow } from "../types/domain";
import { FALLBACK_LOCALE, isLocaleCode, LOCALES, type LocaleCode } from "../types/locales";

const LOCALE_CODE_LIST = LOCALES.map((locale) => locale.code).join(", ");

/**
 * The language a `locale` argument names: English when it is left out, and an error for a code
 * the API holds no data in. Answering an unknown code in English would let a client show
 * English as if it were the language it asked for.
 *
 * The error is made with the runtime's own GraphQLError, the copy Yoga checks with
 * `instanceof`: an error of another copy would be masked as "Unexpected error.".
 */
export const resolveLocale = (
  locale: string | null | undefined,
  GraphQLErrorClass: typeof GraphQLError,
): LocaleCode => {
  if (locale == null) return FALLBACK_LOCALE;
  if (isLocaleCode(locale)) return locale;
  throw new GraphQLErrorClass(
    `Unknown locale ${JSON.stringify(locale)}. Use one of: ${LOCALE_CODE_LIST}.`,
    { extensions: { code: "BAD_USER_INPUT" } },
  );
};

export const localize = (row: LocalizedRow, field: string): string => {
  const value = row.locale === "ja" ? row[`${field}Ja`] : row[`${field}En`];
  return (value as string | null | undefined) ?? "";
};

export const withLocale = <Row extends LocalizedRow>(
  rows: Row[],
  locale: LocaleCode,
): Array<Row & { locale: LocaleCode }> => rows.map((row) => ({ ...row, locale }));

export const toConnection = <T>(nodes: T[]): Connection<T> => ({
  edges: nodes.map((node, index) => ({
    node,
    cursor: String((node as { id?: unknown }).id ?? index),
  })),
  totalCount: nodes.length,
});
