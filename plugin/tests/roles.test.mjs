import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Use the same amount parser and calculator as the production plugin.
const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./roles"; export { calculate } from "./calc"; export { findAmounts } from "./money";',
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
  },
  bundle: true, write: false, format: "esm", target: "es2017",
});
const { fieldsFor, resolve, compare, proposed, requestFor, calculate, findAmounts } =
  await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

const percent = { kind: "percent", value: 100 };

function layer(layerId, content, ...labels) {
  const values = findAmounts(content);
  assert.equal(values.length, labels.length, "each fixture needs a label for every parsed value");
  return values.map((value, i) => ({...value, layerId, label: labels[i]}));
}

function frame(id, name, ...layers) {
  return {id, name, textCount: layers.length, amounts: layers.flat()};
}

test("a conflicting receipt needs a source within the transfer role", () => {
  const fields = fieldsFor([
    frame("A", "01 · Ввод", layer("1", "25 000 ₽", "Сумма"), layer("2", "50 000 ₽", "Баланс")),
    frame("B", "02 · Подтверждение", layer("3", "25 000 ₽", "Перевод")),
    frame("C", "03 · Чек", layer("4", "10 000 ₽", "Сумма")),
  ]);
  const [entry, balance, confirmation, receipt] = fields;
  for (const id of ["", "other", balance.key]) {
    const unresolved = resolve(fields, "amount", id);
    assert.equal(unresolved.conflict, true);
    assert.equal(unresolved.source, undefined);
    assert.deepEqual(unresolved.options, [entry, confirmation, receipt]);
  }
  const {source} = resolve(fields, "amount", entry.key);
  assert.equal(source.kopecks, 2500000);
  assert.deepEqual(compare(fields, source.kopecks, balance.kopecks, percent),
    new Map([[receipt.key, 2500000]]));
});

test("inconsistent balances must be resolved separately and are never overwritten", () => {
  const fields = fieldsFor([
    frame("A", "Ввод", layer("1", "10 000 ₽", "Сумма перевода"), layer("2", "50 000 ₽", "Баланс")),
    frame("B", "Проверка", layer("3", "30 000 ₽", "Доступно"), layer("4", "19 900 ₽", "Осталось")),
  ]);
  const [entry, wrong, valid] = fields;
  const unresolved = resolve(fields, "balance", entry.key);
  assert.equal(unresolved.conflict, true);
  assert.equal(unresolved.source, undefined);
  const {source} = resolve(fields, "balance", valid.key);
  assert.deepEqual(compare(fields, entry.kopecks, source.kopecks, percent),
    new Map([[wrong.key, 3000000]]));
  const result = calculate(requestFor(2500000, source.kopecks, percent));
  assert.deepEqual(fields.map(f => proposed(f, result)), [2500000, null, null, 475000]);
});

test("equal values and repeated ranges retain identities and unrelated fields stay untouched", () => {
  const selected = frame("A", "Ввод",
    layer("1", "Перевод 10 000 ₽, лимит 10 000 ₽", "Перевод", "Лимит"),
    layer("2", "10 000 ₽", "Баланс"),
    layer("3", "10 000 ₽", "Другое"));
  const duplicate = frame("B", "Чек", layer("4", "10 000 ₽", "Сумма"));
  const fields = fieldsFor([selected, duplicate]);
  assert.deepEqual(fields.map(f => f.role), ["amount", "ignore", "balance", "unknown", "amount"]);
  assert.equal(new Set(fields.map(f => f.key)).size, fields.length);
  assert.equal(fields[0].layerId, fields[1].layerId);
  assert.notEqual(fields[0].start, fields[1].start);
  assert.equal(resolve(fields, "amount", "").conflict, false);
  assert.equal(resolve(fields, "balance", "").source, fields[2]);
  const result = calculate(requestFor(500000, 1000000, percent));
  assert.deepEqual(fields.map(f => proposed(f, result)), [500000, null, null, null, 500000]);
  assert.deepEqual(compare(fields, 500000, 1000000, percent),
    new Map([[fields[0].key, 500000], [fields[4].key, 500000]]));
  // The same layer can be reclassified without remapping a neighbouring range.
  const reassigned = fields.map(f => f.key === fields[0].key ? {...f, role: "ignore"} : f);
  assert.equal(resolve(reassigned, "amount", "").source, fields[4]);
  assert.equal(proposed(reassigned[0], result), null);
  assert.equal(proposed(reassigned[1], result), null);
});

test("wrong fee and remaining are flagged but equal positive and negative debits are consistent", () => {
  const fields = fieldsFor([frame("D", "Детали операции",
    layer("1", "10 100 ₽", "К списанию"),
    layer("2", "−10 100 ₽", "Списание"),
    layer("3", "99 ₽", "Комиссия"),
    layer("4", "39 901 ₽", "Остаток"))]);
  assert.deepEqual(compare(fields, 1000000, 5000000, percent),
    new Map([[fields[2].key, 10000], [fields[3].key, 3990000]]));
  const result = calculate(requestFor(2500000, 5000000, percent));
  assert.deepEqual(fields.map(f => proposed(f, result)), [2525000, -2525000, 25000, 2475000]);
});

test("an unknown balance cannot produce a remaining amount or shortfall", () => {
  const fields = fieldsFor([frame("E", "Чек",
    layer("1", "10 000 ₽", "Сумма"),
    layer("2", "39 900 ₽", "После перевода"),
    layer("3", "500 ₽", "Нехватка"))]);
  const account = resolve(fields, "balance", "");
  assert.equal(account.source, undefined);
  const result = calculate(requestFor(2500000, null, percent));
  assert.equal(result.status, "unknown");
  assert.deepEqual(fields.map(f => proposed(f, result)), [2500000, null, null]);
  assert.equal(compare(fields, 1000000, null, percent).size, 0);
});

test("two equal 500 ₽ fields still have distinct fee and shortfall roles", () => {
  const fields = fieldsFor([frame("F", "Недостаточно средств",
    layer("1", "500 ₽", "Комиссия"), layer("2", "500 ₽", "Не хватает"))]);
  assert.equal(compare(fields, 5000000, 5000000, percent).size, 0);
  const result = calculate(requestFor(5100000, 5000000, percent));
  assert.deepEqual(fields.map(f => proposed(f, result)), [51000, 151000]);
});

test("server payload contains only numbers and the fee kind", () => {
  const request = requestFor(150, null, {...percent, layerId: "private", name: "hidden", raw: "1%"});
  assert.deepEqual(request, {amount: 150, balance: null, fee: percent});
  assert.equal(calculate(request).fee, 2);
});

test("generic sums need a whole word in the frame name to suggest a transfer", () => {
  const fields = fieldsFor(["Список точек", "Вывод средств", "03 · Чек", "Ввод суммы"]
    .map((name, i) => frame(String(i), name, layer("1", "100 ₽", "Сумма"))));
  assert.deepEqual(fields.map(f => f.role), ["unknown", "unknown", "amount", "amount"]);
});
