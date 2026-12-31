import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const {outputFiles} = await build({
  entryPoints:[fileURLToPath(new URL("../src/RoleAssistant.tsx", import.meta.url))],
  bundle:true, write:false, format:"esm", target:"es2018",
});
const {draftFields,suggestionNote} = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

const fields = [
  { key:"a", frame:"Ввод", label:"Получателю", role:"amount" },
  { key:"b", frame:"Ввод", label:"Стоимость услуги", role:"unknown" },
  { key:"c", frame:"Подтверждение", label:"Итого", role:"debit" },
  { key:"d", frame:"Подтверждение", label:"Лимит", role:"ignore", manual:true },
];

function proposals() {
  const hints = [
    {key:"a", role:"amount", dependsOn:[], doubt:false},
    {key:"b", role:"fee", dependsOn:[], doubt:false},
    {key:"c", role:"debit", dependsOn:["a","b"], doubt:true},
    {key:"d", role:"balance", dependsOn:[], doubt:false},
  ];
  return {suggestions:new Map(hints.map(h=>[h.key,h])), edits:new Map()};
}

test("unaccepted hints leave committed fields intact and require confirmation for doubt",()=>{
  const draft=proposals();
  const saved=structuredClone(fields);
  const review=draftFields(fields,draft);
  assert.deepEqual(review.map(f=>f.role),["amount","fee","unknown","ignore"]);
  assert.match(suggestionNote(review[2],review,draft),/Возможно, «Списание»/);
  assert.match(suggestionNote(review[2],review,draft),/«Получателю» \(Ввод\), «Стоимость услуги» \(Ввод\)/);
  draft.edits.set("c","debit");
  const resolved=draftFields(fields,draft);
  assert.equal(resolved[2].manual,true);
  assert.equal(resolved[2].role,"debit");
  assert.deepEqual(fields,saved);
  assert.deepEqual(draftFields(resolved,proposals()),resolved);
});

test("a manual correction made during the request wins and suppresses obsolete links",()=>{
  const draft=proposals();
  const changed=fields.map(f=>f.key==="b"?{...f,role:"ignore",manual:true}:f);
  const review=draftFields(changed,draft);
  assert.equal(review[1].role,"ignore");
  assert.equal(suggestionNote(review[1],review,draft),"Выбрано вручную");
  assert.doesNotMatch(suggestionNote(review[2],review,draft),/Связано/);
});

test('restored roles stay protected until a new explicit choice, then show its real origin',()=>{
  const saved=fields.map(f=>({...f,manual:true,restored:true,role:'ignore'}));
  const draft=proposals();
  const review=draftFields(saved,draft);
  assert.deepEqual(review,saved);
  assert.equal(suggestionNote(review[0],review,draft),'Из истории');
  draft.edits.set('a','amount');
  const edited=draftFields(saved,draft);
  assert.equal(suggestionNote(edited[0],edited,draft),'Выбрано вручную');
  assert.equal(suggestionNote(edited[1],edited,draft),'Из истории');
});
