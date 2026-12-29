/**
 * The languages the API holds data in. Every translated row exists once for each of them;
 * a value missing in a language is filled with the English one when the seed is built.
 *
 * Adding a language: add an entry here and its translations to the seed data.
 */
export const LOCALES = [
  { code: "ja", tag: "ja", name: "日本語" },
  { code: "en", tag: "en", name: "English" },
] as const satisfies ReadonlyArray<{
  /** The value the `locale` arguments take, such as `zh-hans`. */
  code: string;
  /** BCP 47 language tag, such as `zh-Hans`. */
  tag: string;
  /** The language's name in that language. */
  name: string;
}>;

export type LocaleCode = (typeof LOCALES)[number]["code"];

/** The language a missing translation falls back to. */
export const FALLBACK_LOCALE = "en" satisfies LocaleCode;

const LOCALE_CODES: ReadonlySet<string> = new Set(LOCALES.map((locale) => locale.code));

export const isLocaleCode = (value: string): value is LocaleCode => LOCALE_CODES.has(value);
