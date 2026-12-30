import { describe, expect, it } from "vitest";
import {
  assignSortOrders,
  headingRankOf,
  indexHeadingOf,
  matchesSearch,
  searchTermOf,
  searchTextOf,
} from "../collation";

/** The names (or readings, in Japanese) in the order assignSortOrders numbers them. */
const ordered = (locale: string, keys: string[]) => {
  const rows = keys.map((key) =>
    locale === "ja" && /^[\u3040-\u30ff]/.test(key)
      ? { name: "名前", reading: key }
      : { name: key, reading: null },
  );
  const orders = assignSortOrders(locale, rows, (row) => row);
  return [...rows]
    .sort((a, b) => (orders.get(a) ?? 0) - (orders.get(b) ?? 0))
    .map((row) => row.reading ?? row.name);
};

describe("assignSortOrders", () => {
  it.each([
    [
      "an accented first letter among its base letter",
      ["Eurasier", "Épagneul Écossais", "English Setter"],
      ["English Setter", "Épagneul Écossais", "Eurasier"],
    ],
    [
      "a háček among its base letter",
      ["Shiba Inu", "Šarplaninac", "Saluki"],
      ["Saluki", "Šarplaninac", "Shiba Inu"],
    ],
    [
      "a lower-case first letter among the upper-case ones",
      ["Lundehund", "low-tsu", "Lhasa Apso"],
      ["Lhasa Apso", "low-tsu", "Lundehund"],
    ],
    [
      "accents inside a name as their base letters",
      ["Chihuahua", "Cão de Castro Laboreiro", "Collie"],
      ["Cão de Castro Laboreiro", "Chihuahua", "Collie"],
    ],
  ])("in English sorts %s, as its heading does", (_label, keys, expected) => {
    expect(ordered("en", keys)).toEqual(expected);
  });

  it.each([
    [
      "spaces",
      ["Bull Terrier", "Bulldog", "Bullmastiff"],
      ["Bulldog", "Bullmastiff", "Bull Terrier"],
    ],
    ["hyphens", ["Kai-Ken", "Kaikadi", "Kangal"], ["Kaikadi", "Kai-Ken", "Kangal"]],
    [
      "apostrophes and full stops",
      ["St. Bernard", "Staffordshire Bull Terrier", "Stabyhoun"],
      ["Stabyhoun", "Staffordshire Bull Terrier", "St. Bernard"],
    ],
    [
      "brackets and other marks",
      ["German Spitz (Mittel)", "German Spitz Klein", "German Spitz = Wolfspitz"],
      ["German Spitz Klein", "German Spitz (Mittel)", "German Spitz = Wolfspitz"],
    ],
  ])(
    "in English reads names letter by letter, as dictionaries do, ignoring %s",
    (_label, keys, expected) => {
      expect(ordered("en", keys)).toEqual(expected);
    },
  );

  it("in English orders names that differ only in their separators as written", () => {
    expect(ordered("en", ["Bull-Terrier", "Bull Terrier", "Bullterrier"])).toEqual([
      "Bull Terrier",
      "Bull-Terrier",
      "Bullterrier",
    ]);
  });

  it("in Japanese sorts a reading that starts with ヴ in the ア row, where its heading puts it", () => {
    expect(ordered("ja", ["カイ", "ヴァリス・シープドッグ", "アキタ", "イングリッシュ"])).toEqual([
      "アキタ",
      "イングリッシュ",
      "ヴァリス・シープドッグ",
      "カイ",
    ]);
  });

  it("in Japanese puts a voiced kana after the same plain kana and before the next one", () => {
    expect(ordered("ja", ["キシュウ", "ガスコン", "カイ"])).toEqual([
      "カイ",
      "ガスコン",
      "キシュウ",
    ]);
  });

  it.each([
    [
      "after ア as ア",
      ["アイスランド", "アーフェンピンシャー"],
      ["アーフェンピンシャー", "アイスランド"],
    ],
    ["after コ as オ", ["コオリ", "コーギー"], ["コーギー", "コオリ"]],
    ["after a small kana as that kana's vowel", ["シエラ", "シェード"], ["シェード", "シエラ"]],
    ["in hiragana as in katakana", ["あいす", "あーふぇん"], ["あーふぇん", "あいす"]],
  ])("in Japanese sorts the long vowel mark %s", (_label, keys, expected) => {
    expect(ordered("ja", keys)).toEqual(expected);
  });

  it.each([
    [
      "a middle dot",
      ["イングリッシュ・セッター", "イン・クウェ", "イングリッシュ・ポインター"],
      ["イン・クウェ", "イングリッシュ・セッター", "イングリッシュ・ポインター"],
    ],
    ["a space", ["シー ズー", "シーズ", "シーリハム"], ["シーズ", "シー ズー", "シーリハム"]],
    [
      "a hyphen",
      ["ロット-ワイラー", "ロットワ", "ロデシアン"],
      ["ロットワ", "ロット-ワイラー", "ロデシアン"],
    ],
    [
      "an equals sign, full or half width, and brackets",
      ["サン=ウルサン", "サニン", "サン＝ウ", "サ（ン）ア"],
      ["サニン", "サ（ン）ア", "サン＝ウ", "サン=ウルサン"],
    ],
  ])("in Japanese ignores %s, as dictionaries do", (_label, keys, expected) => {
    expect(ordered("ja", keys)).toEqual(expected);
  });

  it("in Japanese reads a long vowel mark after a middle dot as the vowel of the kana before the dot", () => {
    expect(ordered("ja", ["アイ", "ア・ー"])).toEqual(["ア・ー", "アイ"]);
  });

  it("in Japanese keeps a long vowel mark and the vowel it stands for apart, the vowel first", () => {
    expect(ordered("ja", ["コーギー", "コオギイ"])).toEqual(["コオギイ", "コーギー"]);
  });

  it("in Japanese leaves a long vowel mark after ン as written, after every kana", () => {
    expect(ordered("ja", ["ワンー", "ワンワ"])).toEqual(["ワンワ", "ワンー"]);
  });

  it("in Japanese puts names without a reading, such as English fallback names, after the kana rows", () => {
    expect(ordered("ja", ["Akita", "ワイマラナー", "アキタ", "Basenji"])).toEqual([
      "アキタ",
      "ワイマラナー",
      "Akita",
      "Basenji",
    ]);
  });

  it("numbers the rows from 1 without gaps, keeping the given order for equal names", () => {
    const rows = [
      { name: "b", reading: null },
      { name: "a", reading: null },
      { name: "a", reading: null },
    ];
    const orders = assignSortOrders("en", rows, (row) => row);
    expect(rows.map((row) => orders.get(row))).toEqual([3, 1, 2]);
  });
});

describe("headingRankOf", () => {
  it("ranks the headings of an index in the order a reader walks them", () => {
    const rank = (locale: string, headings: string[]) =>
      headings.map((heading) => headingRankOf(locale, heading));
    const isIncreasing = (ranks: number[]) =>
      ranks.every((rank, i) => i === 0 || rank > (ranks[i - 1] ?? 0));
    expect(isIncreasing(rank("en", ["A", "B", "Z", "#"]))).toBe(true);
    expect(isIncreasing(rank("ja", ["ア", "カ", "ワ", "A", "Z", "#"]))).toBe(true);
  });
});

describe("indexHeadingOf", () => {
  const ja = (reading: string | null, name = "名前") => indexHeadingOf("ja", { reading, name });

  it.each([
    ["アキタ", "ア"],
    ["キシュウ", "カ"],
    ["ガスコン", "カ"],
    ["ザルーキ", "サ"],
    ["ドーベルマン", "タ"],
    ["ニホンテリア", "ナ"],
    ["パピヨン", "ハ"],
    ["マルチーズ", "マ"],
    ["ヤクート", "ヤ"],
    ["ラサ", "ラ"],
    ["ワイマラナー", "ワ"],
    ["ン", "ワ"],
    ["ヴィズラ", "ア"],
    ["ァ", "ア"],
    ["ッ", "タ"],
    ["ャ", "ヤ"],
    ["ぱぐ", "ハ"],
  ])("in Japanese puts the reading %s under the %s row", (reading, heading) => {
    expect(ja(reading)).toBe(heading);
  });

  it("in Japanese uses the name when there is no reading", () => {
    expect(ja(null, "ボルゾイ")).toBe("ハ");
  });

  it("in Japanese falls back to the English heading for a reading that starts with no kana", () => {
    expect(ja("ーテ")).toBe("#");
    expect(ja("Akita")).toBe("A");
  });

  it.each([
    ["Akita", "A"],
    ["beagle", "B"],
    ["Ëlo", "E"],
    ["3 Legged", "#"],
  ])("in English puts %s under %s", (name, heading) => {
    expect(indexHeadingOf("en", { reading: null, name })).toBe(heading);
  });

  it.each([
    ["가", "ㄱ"],
    ["까", "ㄱ"],
    ["따", "ㄷ"],
    ["하", "ㅎ"],
  ])(
    "in Korean puts %s under the initial %s, tense initials under the plain one",
    (name, heading) => {
      expect(indexHeadingOf("ko", { reading: null, name })).toBe(heading);
    },
  );

  it("in Korean falls back to the English heading for a name that is not Hangul", () => {
    expect(indexHeadingOf("ko", { reading: null, name: "Akita" })).toBe("A");
  });

  it.each(["zh-hans", "zh-hant"])(
    "in %s heads by the first letter of the pinyin reading",
    (locale) => {
      expect(indexHeadingOf(locale, { reading: "Ōuzhōu", name: "欧洲" })).toBe("O");
    },
  );
});

describe("matchesSearch", () => {
  const finds = (text: string, term: string) => {
    const searched = searchTermOf(term);
    return searched !== null && matchesSearch(searchTextOf(text), searched);
  };

  it.each([
    ["St. Bernard", "st bernard"],
    ["St. Bernard", "st. bernard"],
    ["St. Bernard", "stbernard"],
    ["St. Bernard", "st."],
    ["German Shepherd", "germanshepherd"],
    ["ジャーマン・シェパード", "ジャーマンシェパード"],
    ["シー・ズー", "シーズー"],
    ["Dogue de Bordeaux", "dogue-"],
    ["Old Danish Pointer", "danish-"],
  ])("finds %s by %s", (text, term) => {
    expect(finds(text, term)).toBe(true);
  });

  it.each([
    // A separator at the end of the term asks for the end of a word, joined or not.
    ["Dogo Argentino", "dog-"],
    ["Staffordshire Bull Terrier", "st."],
    ["Old Danish Pointer", "o'"],
    // And one at the start, for the start of a word.
    ["Greyhound", "-hound"],
  ])("does not find %s by %s", (text, term) => {
    expect(finds(text, term)).toBe(false);
  });
});
