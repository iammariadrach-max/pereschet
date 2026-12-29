import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transform } from "esbuild";

const source = readFileSync(new URL("../src/calc.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "es2017" });
const { calculate } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const cases = JSON.parse(readFileSync(
  new URL("../../backend/tests/calculation_cases.json", import.meta.url), "utf8"
));

test("local results match shared reference transfers down to the kopeck", () => {
  for (const { name, input, expected } of cases.valid) {
    assert.deepEqual(calculate(input), expected, name);
  }
});

test("local preview rejects all malformed requests in the server contract", () => {
  for (const [name, input] of Object.entries(cases.invalid)) {
    assert.throws(() => calculate(input), name);
  }
});
