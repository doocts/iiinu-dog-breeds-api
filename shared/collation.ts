/**
 * How each language orders its rows, which heading an index groups them under, and how a
 * search compares text. The seed numbers the rows in this order (`sortOrder`) and writes the
 * headings into the translation tables; the breed list orders by the same comparator, and
 * compares a cursor's key with it, so a cursor keeps its place across a reload that renumbers
 * the rows.
 */
import { LOCALES } from "./registry/locales";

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

/** What a row is ordered by in one language: its heading's rank, then its key folded, then as written. */
export type CollationKey = Readonly<{ rank: number; folded: string; key: string }>;

/** The collation key of a row in `locale`. */
export const collationKeyOf = (locale: string, row: NamedRow): CollationKey => {
  const key = sortKeyOf(row);
  return { key, folded: folded(key), rank: headingRankOf(locale, indexHeadingOf(locale, row)) };
};

/**
 * Compares collation keys in `locale`'s order. Rows go by heading first, in the order an index
 * lists its headings (headingRankOf), so walking them in order never returns to a heading.
 * Within a heading, Japanese and English compare the folded key (accents, case, voicing marks
 * and small kana folded, as the heading folds them, and separators dropped) by code point, then
 * the key as written; other languages use their collation.
 */
export const collationComparator = (
  locale: string,
): ((left: CollationKey, right: CollationKey) => number) => {
  const collator =
    locale === "ja" || locale === "en" ? undefined : new Intl.Collator(tagOf(locale));
  return (left, right) =>
    left.rank - right.rank ||
    (collator
      ? collator.compare(left.key, right.key)
      : compareCodePoints(left.folded, right.folded) || compareCodePoints(left.key, right.key));
};

/**
 * Numbers `rows` from 1 in `locale`'s order (collationComparator). Rows with equal keys keep
 * the order they were given in.
 */
export function assignSortOrders<T>(
  locale: string,
  rows: readonly T[],
  namedOf: (row: T) => NamedRow,
): Map<T, number> {
  const compare = collationComparator(locale);
  const keyed = rows.map((row) => ({ row, key: collationKeyOf(locale, namedOf(row)) }));
  keyed.sort((left, right) => compare(left.key, right.key));
  return new Map(keyed.map(({ row }, index) => [row, index + 1]));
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

/** The vowel each plain katakana ends in, for reading a long vowel mark after it. */
const VOWEL_OF: ReadonlyMap<string, string> = new Map(
  (
    [
      ["ア", "アカサタナハマヤラワ"],
      ["イ", "イキシチニヒミリヰ"],
      ["ウ", "ウクスツヌフムユル"],
      ["エ", "エケセテネヘメレヱ"],
      ["オ", "オコソトノホモヨロヲ"],
    ] as const
  ).flatMap(([vowel, kana]) => [...kana].map((character) => [character, vowel] as const)),
);

/**
 * What is not a letter or a digit of a name: spaces and every punctuation mark and symbol (the
 * middle dot, hyphens and dashes, apostrophes, full stops, brackets, equals signs …), full or
 * half width. Dictionaries (and JIS X 4061 for Japanese) read a name letter by letter, ignoring
 * them, and so do the order and the search here. The long vowel mark ー is a letter (Lm).
 */
const SEPARATOR = /^[\s\p{P}\p{S}]$/u;

/**
 * The key with what the headings ignore folded away: ガ → カ, ァ → ア, ぱ → ハ, Š → S, l → L,
 * and without separators (ゴールデン・レトリバー as ゴールデンレトリバー, Bull Terrier as
 * BULLTERRIER). A long vowel mark reads as the vowel of the kana before it, as dictionaries
 * order it (アー as アア, シェー as シエエ); after ン, or with no kana before it, it stays as
 * written and so sorts after every kana.
 */
function folded(key: string): string {
  const characters: string[] = [];
  for (const character of key) {
    if (SEPARATOR.test(character)) continue;
    const code = character.codePointAt(0) ?? 0;
    const katakana =
      code >= 0x3041 && code <= 0x3096
        ? String.fromCodePoint(code + HIRAGANA_TO_KATAKANA)
        : character;
    const plain = withoutMarks(SMALL_KANA[katakana] ?? katakana);
    const vowel = plain === "ー" ? VOWEL_OF.get(characters.at(-1) ?? "") : undefined;
    characters.push(vowel ?? plain);
  }
  return characters.join("").toUpperCase();
}

const LATIN_HEADINGS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Where `heading` comes in `locale`'s index: the language's own headings (gojūon rows,
 * Hangul initials) first, then A to Z, which in Japanese and Korean head names written in
 * Latin letters such as English fallback names, then #.
 */
export function headingRankOf(locale: string, heading: string): number {
  const own =
    locale === "ja"
      ? GOJUON_ROWS.map(([row]) => row)
      : locale === "ko"
        ? [...new Set(HANGUL_INITIALS)]
        : [];
  const ownIndex = own.indexOf(heading);
  if (ownIndex >= 0) return ownIndex;
  const latinIndex = LATIN_HEADINGS.indexOf(heading);
  return (
    own.length + (latinIndex >= 0 && heading.length === 1 ? latinIndex : LATIN_HEADINGS.length)
  );
}

/** One character as a search compares it, or null for a separator. */
const searchCharacter = (character: string): string | null => {
  if (SEPARATOR.test(character)) return null;
  const code = character.codePointAt(0) ?? 0;
  const katakana =
    code >= 0x3041 && code <= 0x3096
      ? String.fromCodePoint(code + HIRAGANA_TO_KATAKANA)
      : character;
  return katakana
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .toLowerCase();
};

/**
 * Text as a search compares it, in two forms. Both are folded: Unicode compatibility forms
 * unified (half-width kana and full-width Latin as their usual forms), hiragana as katakana,
 * accents dropped from Latin letters, and lower case. Kana keep their voicing marks: シバ and
 * シハ are different words, while Ä is only a way to write A.
 * - `spaced`: each run of separators (SEPARATOR) as one space, none at either end.
 * - `joined`: without separators, and where each word of the text starts in it.
 */
export type SearchText = Readonly<{
  spaced: string;
  joined: string;
  wordStarts: readonly number[];
}>;

export function searchTextOf(text: string): SearchText {
  let spaced = "";
  let joined = "";
  const wordStarts: number[] = [];
  let inWord = false;
  for (const character of text.normalize("NFKC")) {
    const folded = searchCharacter(character);
    if (folded === null) {
      inWord = false;
      continue;
    }
    if (!inWord) {
      if (spaced !== "") spaced += " ";
      wordStarts.push(joined.length);
      inWord = true;
    }
    spaced += folded;
    joined += folded;
  }
  return { spaced, joined, wordStarts };
}

/**
 * The search a term asks for, or null for none: a term of nothing but spaces. A separator at
 * either end of the term, after its spaces are trimmed, stands for the end or start of a word
 * ("o'" finds O'… and …o, not every o), and a term of separators only, such as "-", for a break
 * between words.
 */
export function searchTermOf(term: string): SearchText | null {
  const trimmed = term.trim();
  if (trimmed === "") return null;
  const searched = searchTextOf(trimmed);
  const characters = [...trimmed.normalize("NFKC")];
  const edge = (character: string | undefined) =>
    character !== undefined && searchCharacter(character) === null ? " " : "";
  const spaced = `${edge(characters[0])}${searched.spaced}${edge(characters.at(-1))}`;
  return { ...searched, spaced: spaced.replace(/^ {2,}$/, " ") };
}

/**
 * Whether `text` holds `term`: as written, with each run of separators as one space on both
 * sides (so ハウンド finds グレイハウンド and "st bernard" finds St. Bernard), or without the
 * separators from the start of one of the text's words (so ジャーマンシェパード finds
 * ジャーマン・シェパード and "germanshepherd" German Shepherd, while "españ" does not find the
 * end of "Aqualate" and the start of "Spaniel"), to the end of a word when the term ends with a
 * separator (so "dog-" does not find Dogo Argentino).
 */
export function matchesSearch(text: SearchText, term: SearchText): boolean {
  if (text.spaced.includes(term.spaced)) return true;
  if (term.joined === "") return false;
  // A separator at the end of the term ("dog-") asks for the end of a word there as well.
  const endsWord = term.spaced.endsWith(" ");
  for (
    let index = text.joined.indexOf(term.joined);
    index >= 0;
    index = text.joined.indexOf(term.joined, index + 1)
  ) {
    if (!text.wordStarts.includes(index)) continue;
    const end = index + term.joined.length;
    if (!endsWord || end === text.joined.length || text.wordStarts.includes(end)) return true;
  }
  return false;
}
