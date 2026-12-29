import { describe, expect, it } from "vitest";
import { assignSortOrders, compareInLocale, indexHeadingOf } from "../collation";

const orderOf = (locale: string, keys: Array<string | null>) => {
  const rows = keys.map((key, index) => ({ id: index + 1, key }));
  const orders = assignSortOrders(locale, rows, (row) => row.key);
  return [...rows].sort((a, b) => (orders.get(a) ?? 0) - (orders.get(b) ?? 0)).map((r) => r.id);
};

describe("assignSortOrders", () => {
  it.each(["ja", "en"])(
    "in %s orders like SQLite's ORDER BY: missing values first, ties in the order given",
    (locale) => {
      // ids:            1       2     3       4     5
      expect(orderOf(locale, ["ブル", null, "アキタ", null, "アキタ"])).toEqual([2, 4, 3, 5, 1]);
    },
  );

  it.each(["ja", "en"])("in %s orders by code point, not by the language's collation", (locale) => {
    // Upper case before lower, voiced kana after the plain one, hiragana before katakana,
    // and a character outside the BMP after U+FF21 (UTF-16 code units would put it first).
    expect(
      orderOf(locale, ["affen", "Zwerg", "ガ", "カキ", "ア", "あ", "\u{1F415}", "Ａ"]),
    ).toEqual([2, 1, 6, 5, 4, 3, 8, 7]);
  });

  it("numbers the rows from 1 without gaps", () => {
    const rows = ["b", "a", "c"];
    const orders = assignSortOrders("en", rows, (row) => row);
    expect(rows.map((row) => orders.get(row))).toEqual([2, 1, 3]);
  });
});

describe("compareInLocale", () => {
  it("uses the language's collation for languages other than Japanese and English", () => {
    expect(["Zwerg", "affen"].sort(compareInLocale("ko"))).toEqual(["affen", "Zwerg"]);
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
