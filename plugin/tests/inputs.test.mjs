import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transform } from "esbuild";

const source = readFileSync(new URL("../src/calc.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "es2017" });
const { parseInput, normalizeUnitInput, formatMoney, sameResult } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);

test("parse unitless rubles or percentages to exact hundredths", () => {
  for (const [text, expected] of [
    ["0", 0], ["0,01", 1], ["0.29", 29], [" 1,5 ", 150], ["001.10", 110],
    ["100,00", 10000], ["25 000", 2500000], ["1\u00a0234\u202f567,89", 123456789],
    ["50\u2007000.09", 5000009], ["90 000 000 000,00", 9000000000000],
  ]) assert.equal(parseInput(text), expected, text);
});

test("do not round, truncate, strip signs or merge malformed groups on input", () => {
  for (const text of [
    "", "  ", ".", ",5", "5,", "-1", "−1", "+1", "1.239", "1,23.4", "1e2", "0x12",
    "1 00", "1  000", "1\t000", "1\n000", "1 0000", "10 ₽", "1%", "90 000 000 000,01",
    "9999999999999999999999999", null, undefined, true, 12, {},
  ]) assert.equal(parseInput(text), null, String(text));
});

test("strip only the matching suffix from pasted amounts and rates", () => {
  for (const [text,unit,expected] of [
    ["13 750 ₽","₽",1375000], ["  1\u00a0234\u202f567,89\u00a0₽  ","₽",123456789],
    ["90 000 000 000,00₽","₽",9000000000000], ["0,01₽","₽",1], ["0.75%","%",75],
    [" 0,75\u202f% ","%",75], ["100 %","%",10000], ["0 %","%",0],
  ]) {
    const normalized = normalizeUnitInput(text,unit);
    assert.equal(parseInput(normalized),expected,text);
    assert.ok(!normalized.includes(unit));
  }
  for (const text of ["", "13 ", "12,", "0.0", "13 750"]) {
    assert.equal(normalizeUnitInput(text,"₽"),text);
  }
});

test("reject mismatched units, mixed amounts and long pastes without truncation", () => {
  for (const [text,unit] of [
    ["100 %","₽"], ["1 ₽","%"], ["13 750 ₽ ₽","₽"], ["13 ₽ 750 ₽","₽"], ["₽","₽"],
    ["1 00 ₽","₽"], ["−20 ₽","₽"], ["1,123%","%"], ["1%%","%"], ["100$","₽"],
    ["90 000 000 000,01 ₽","₽"], ["0".repeat(23)+"12₽","₽"], ["1".padEnd(24)+"%","₽"],
  ]) {
    assert.equal(normalizeUnitInput(text,unit),text);
    assert.equal(parseInput(normalizeUnitInput(text,unit)),null,text);
  }
});

test("render exact kopecks as grouped Russian rubles including negative values", () => {
  for (const [input, expected] of [
    [0, "0 ₽"], [-0, "0 ₽"], [1, "0,01 ₽"], [-50, "−0,50 ₽"], [150, "1,50 ₽"],
    [2500000, "25 000 ₽"], [-123456789, "−1 234 567,89 ₽"], [18000000000000, "180 000 000 000 ₽"],
    [Number.MAX_SAFE_INTEGER, "90 071 992 547 409,91 ₽"],
  ]) assert.equal(formatMoney(input), expected.replaceAll(" ", "\u00a0"));
  for (const value of [1.01, NaN, Infinity, 2 ** 53, null, "100"]) {
    assert.throws(() => formatMoney(value), TypeError);
  }
});

test("require every server field and reject incorrect, extra and inherited values", () => {
  const expected = { amount: 100, fee: 5, debit: 105, remaining: -5, shortfall: 5, status: "insufficient" };
  assert.ok(sameResult({ ...expected }, expected));
  for (const key of Object.keys(expected)) {
    const partial = { ...expected };
    delete partial[key];
    assert.equal(sameResult(partial, expected), false);
    assert.equal(sameResult({ ...expected, [key]: null }, expected), false);
  }
  for (const invalid of [
    null, undefined, [], false, "", Object.create(expected), { ...expected, debit: "105" },
    { ...expected, status: "ok" }, { ...expected, extra: 0 }, { ...expected, fee: 6 },
  ]) assert.equal(sameResult(invalid, expected), false);
  const unknown = { ...expected, remaining: null, shortfall: null, status: "unknown" };
  assert.ok(sameResult({ ...unknown }, unknown));
  assert.equal(sameResult({ ...unknown, shortfall: 0 }, unknown), false);
});
