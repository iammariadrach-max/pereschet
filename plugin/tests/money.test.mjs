import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transform } from "esbuild";

const source = readFileSync(new URL("../src/money.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "es2017" });
const { findAmounts } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));

// Specify the original text, not its normalized form. Future writes must address
// the exact range of a single amount even when two values look identical.
function check(text, pairs) {
  let offset = 0;
  const expected = pairs.map(([raw, kopecks]) => {
    const start = text.indexOf(raw, offset);
    assert.notEqual(start, -1, "Invalid fixture: " + raw);
    offset = start + raw.length;
    return { raw, kopecks, start, end: offset };
  });
  assert.deepEqual(findAmounts(text), expected, text);
}

test("ruble suffixes and digit groups preserve plain, narrow and non-breaking spaces", () => {
  for (const [raw, value] of [
    ["10 000 ₽", 1000000],
    ["1\u00a0234\u00a0567,89\u00a0руб.", 123456789],
    ["1\u202f000,01 ₽", 100001],
    ["25\u2009000 RUB", 2500000],
    ["1 рубль", 100], ["2 рубля", 200], ["5 рублей", 500], ["0₽", 0],
  ]) check("Доступно: " + raw, [[raw, value]]);
});

test("signed decimals become integer kopecks without float rounding", () => {
  for (const [raw, value] of [
    ["−1,50 ₽", -150], ["- 15.1 RUB", -1510], ["+0,29 ₽", 29],
    ["+ 1.01₽", 101], ["0,1 руб.", 10], ["0.00 ₽", 0],
    ["90 071 992 547 409,91 ₽", Number.MAX_SAFE_INTEGER],
  ]) check(raw, [[raw, value]]);
});

test("distinct UTF-16 ranges for repeated values and multiple lines", () => {
  check("💳 Баланс 10 000 ₽, перевод 10 000 ₽.\nКомиссия 100 ₽ (1%).", [
    ["10 000 ₽", 1000000], ["10 000 ₽", 1000000], ["100 ₽", 10000],
  ]);
});

test("card fragments, dates, times and percentages are not money", () => {
  check("•••• 1234 · 29.12.2026 20:30 · 1% · Сумма 25 000 ₽", [["25 000 ₽", 2500000]]);
  for (const text of [
    "", "10 000", "1,50", "1 %", "₽ 500", "100 USD", "50 €", "123 RUBBER",
    "Карта •••• 1234", "20:30 ₽", "12.12.2026 ₽", "AB12 ₽",
  ]) check(text, []);
});

test("reject malformed and unsafe numbers rather than parsing a valid suffix", () => {
  for (const text of [
    "12 34 ₽", "1 23 456 ₽", "1, 23 ₽", "123,456 ₽", "1.2.3 ₽",
    "1,2.50 ₽", "--50 ₽", "90 071 992 547 409,92 ₽", "99999999999999999999 ₽",
  ]) check(text, []);
  check("Ошибка 12 34 ₽, комиссия 0 ₽", [["0 ₽", 0]]);
});

test("figure spaces preserve the sign and thousands, ambiguous separators cannot truncate a value", () => {
  check("−\u20071\u2007500 ₽", [["−\u20071\u2007500 ₽", -150000]]);
  for (const sep of ["'", "’", "\t", "\u200b", "\u2060", "\ufeff"]) {
    check("1" + sep + "500 ₽", []);
    check("−" + sep + "500 ₽", []);
  }
});

test("explicit kopecks belong to the same range and are not decimal tenths", () => {
  for (const [raw, value] of [
    ["12 345 руб. 67 коп.", 1234567], ["0 руб. 99 коп.", 99], ["−1 рубль 1 копейка", -101],
    ["1 000 ₽ 5 копеек", 100005], ["1000руб.50коп.", 100050], ["0 ₽ 00 коп.", 0],
    ["10 рублей 2 копейки", 1002], ["2 рубля 00 копеек", 200],
    ["90 071 992 547 409 руб. 91 коп.", Number.MAX_SAFE_INTEGER],
  ]) check("В чеке " + raw, [[raw, value]]);
  check("−0 руб. 09 коп., 1 ₽", [["−0 руб. 09 коп.", -9], ["1 ₽", 100]]);
});

test("conflicting, invalid or unsafe kopeck suffixes never silently become whole rubles", () => {
  for (const raw of ["12 руб. 100 коп.", "1 руб. 0,5 коп.", "12 руб. -1 коп.",
    "2,05 ₽ 20 копеек", "1 руб. 1 000 коп.", "1 руб. 1, 5 коп.", "90 071 992 547 409 руб. 92 коп."]) check(raw, []);
});
