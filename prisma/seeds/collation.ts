/**
 * How each language orders its rows and which heading an index groups them under. The seed
 * writes both into the translation tables, so readers only sort by a number.
 */
import { LOCALES } from "../../shared/registry/locales";

type NamedRow = { reading: string | null; name: string };

/** What a row sorts by: its reading (katakana, pinyin) when it has one, otherwise its name. */
export const sortKeyOf = (row: NamedRow): string => row.reading ?? row.name;

/**
 * Compares by Unicode code point, which is the byte order of UTF-8 and so the order SQLite's
 * default BINARY collation gives. Plain `<` compares UTF-16 code units, which puts characters
 * outside the BMP before U+E000–U+FFFF.
 */
function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftCode = left.codePointAt(leftIndex) ?? 0;
    const rightCode = right.codePointAt(rightIndex) ?? 0;
    if (leftCode !== rightCode) return leftCode - rightCode;
    leftIndex += leftCode > 0xffff ? 2 : 1;
    rightIndex += rightCode > 0xffff ? 2 : 1;
  }
  return left.length - leftIndex - (right.length - rightIndex);
}

const tagOf = (locale: string): string =>
  LOCALES.find((entry) => entry.code === locale)?.tag ?? locale;

/**
 * A comparator of sort keys for `locale`, with missing keys first. Japanese and English keep
 * the code point order the API has always sorted them in (`ORDER BY kana` and `ORDER BY
 * nameEn`) rather than a collation, so their order stays the same; other languages use their
 * collation.
 */
export function compareInLocale(locale: string): (a: string | null, b: string | null) => number {
  const compare =
    locale === "ja" || locale === "en"
      ? compareCodePoints
      : new Intl.Collator(tagOf(locale)).compare;
  return (a, b) => {
    if (a === null || b === null) return (a === null ? 0 : 1) - (b === null ? 0 : 1);
    return compare(a, b);
  };
}

/**
 * Numbers `rows` from 1 in `locale`'s order of their keys. Rows with equal keys keep the
 * order they were given in.
 */
export function assignSortOrders<T>(
  locale: string,
  rows: readonly T[],
  keyOf: (row: T) => string | null,
): Map<T, number> {
  const compare = compareInLocale(locale);
  const sorted = rows
    .map((row) => ({ row, key: keyOf(row) }))
    .sort((left, right) => compare(left.key, right.key));
  return new Map(sorted.map(({ row }, index) => [row, index + 1]));
}

const GOJUON_ROWS: ReadonlyArray<readonly [heading: string, kana: string]> = [
  ["ア", "アイウエオ"],
  ["カ", "カキクケコ"],
  ["サ", "サシスセソ"],
  ["タ", "タチツテト"],
  ["ナ", "ナニヌネノ"],
  ["ハ", "ハヒフヘホ"],
  ["マ", "マミムメモ"],
  ["ヤ", "ヤユヨ"],
  ["ラ", "ラリルレロ"],
  ["ワ", "ワヰヱヲン"],
];

const SMALL_KANA: Readonly<Record<string, string>> = {
  ァ: "ア",
  ィ: "イ",
  ゥ: "ウ",
  ェ: "エ",
  ォ: "オ",
  ヵ: "カ",
  ヶ: "ケ",
  ッ: "ツ",
  ャ: "ヤ",
  ュ: "ユ",
  ョ: "ヨ",
  ヮ: "ワ",
};

const HIRAGANA_TO_KATAKANA = 0x30a1 - 0x3041;

/** Drops accents, voicing marks included: Ë becomes E, ガ becomes カ and ヴ becomes ウ. */
const withoutMarks = (character: string): string =>
  character.normalize("NFD").replace(/[\u0300-\u036f\u3099\u309a]/g, "");

function gojuonRowOf(character: string): string | null {
  const code = character.codePointAt(0) ?? 0;
  const katakana =
    code >= 0x3041 && code <= 0x3096
      ? String.fromCodePoint(code + HIRAGANA_TO_KATAKANA)
      : character;
  const base = withoutMarks(SMALL_KANA[katakana] ?? katakana);
  return GOJUON_ROWS.find(([, kana]) => kana.includes(base))?.[0] ?? null;
}

function latinHeadingOf(character: string): string {
  const letter = withoutMarks(character).toUpperCase();
  return /^[A-Z]$/.test(letter) ? letter : "#";
}

/** The 19 initials in Unicode order, each tense one (ㄲ ㄸ ㅃ ㅆ ㅉ) written as its plain consonant. */
const HANGUL_INITIALS = "ㄱㄱㄴㄷㄷㄹㅁㅂㅂㅅㅅㅇㅈㅈㅊㅋㅌㅍㅎ";
const HANGUL_FIRST_SYLLABLE = 0xac00;
const HANGUL_LAST_SYLLABLE = 0xd7a3;
const SYLLABLES_PER_INITIAL = 21 * 28;

function hangulInitialOf(character: string): string | null {
  const code = character.codePointAt(0) ?? 0;
  if (code < HANGUL_FIRST_SYLLABLE || code > HANGUL_LAST_SYLLABLE) return null;
  return (
    HANGUL_INITIALS[Math.floor((code - HANGUL_FIRST_SYLLABLE) / SYLLABLES_PER_INITIAL)] ?? null
  );
}

/**
 * The heading an index lists the row under: the gojūon row in Japanese (ア, カ, サ …), the
 * initial consonant in Korean (ㄱ, ㄴ, ㄷ …) and otherwise the first letter, A to Z, or #.
 * It is taken from the reading when there is one, as the row sorts by it.
 */
export function indexHeadingOf(locale: string, row: NamedRow): string {
  const first = String.fromCodePoint(sortKeyOf(row).codePointAt(0) ?? 0x23);
  const heading =
    locale === "ja" ? gojuonRowOf(first) : locale === "ko" ? hangulInitialOf(first) : null;
  return heading ?? latinHeadingOf(first);
}
