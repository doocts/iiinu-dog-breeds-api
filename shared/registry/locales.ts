/**
 * The languages the data is written in. Adding a language: one entry here and a `<tag>.yaml`
 * file beside the English one in each data folder.
 *
 * - `code`: the key the code uses for the language.
 * - `tag`: the BCP 47 tag, which names the language files (`en.yaml`, later `zh-Hans.yaml`).
 * - `enumName`: the value of the GraphQL `Locale` enum.
 * - `hasReading`: names in this language carry a phonetic reading to sort by (Japanese kana).
 */
export const LOCALES = [
  { code: "en", tag: "en", enumName: "EN", hasReading: false },
  { code: "ja", tag: "ja", enumName: "JA", hasReading: true },
] as const;

export type Locale = (typeof LOCALES)[number];
export type LocaleCode = Locale["code"];

/** Every other language translates this one: its files must exist and set what others must have. */
export const DEFAULT_LOCALE: LocaleCode = "en";

export const localeByCode = (code: LocaleCode): Locale => {
  const locale = LOCALES.find((candidate) => candidate.code === code);
  if (!locale) throw new Error(`Unknown locale code: ${code}`);
  return locale;
};
