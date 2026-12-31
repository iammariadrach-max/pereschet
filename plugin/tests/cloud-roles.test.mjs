import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const {outputFiles} = await build({
  entryPoints:[fileURLToPath(new URL("../src/cloudRoles.ts", import.meta.url))],
  bundle:true, write:false, format:"esm", target:"es2018",
});
const {suggestRoles} = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);
const first = {frameId:"99:1", frame:"Ввод / Иван", layerId:"99:2", key:"private",
  label:"Получатель Иван Петров +7 999 000 00 00 получит", kopecks:123400, raw:"1234 ₽"};
const fields = [first, {...first,key:"private2",label:"С карты 1234 5678 9012 3456 спишется",kopecks:-500},
  {...first,key:"private3",frameId:"99:3",frame:"Чек · 111",label:"anna@example.org 40817810000000000000"}];
const result = {fields:[
  {id:"f3",role:"unknown",dependsOn:[]},
  {id:"f1",role:"amount",dependsOn:[]},
  {id:"f2",role:"debit",dependsOn:["f1"]},
], doubts:["f2"]};
const signal = new AbortController().signal;

test("sends a limited vocabulary, local IDs and types only, then restores field keys",async t=>{
  const fetch = t.mock.method(globalThis,"fetch",async()=>Response.json(result));
  assert.deepEqual(await suggestRoles(fields,signal),[
    {key:"private",role:"amount",dependsOn:[],doubt:false},
    {key:"private2",role:"debit",dependsOn:["private"],doubt:true},
    {key:"private3",role:"unknown",dependsOn:[],doubt:true},
  ]);
  const [url,options]=fetch.mock.calls[0].arguments;
  assert.equal(url,"http://localhost:8000/suggest");
  assert.equal(options.headers["X-Pereschet"],"roles");
  assert.equal(options.signal,signal);
  assert.deepEqual(JSON.parse(options.body),{fields:[
    {id:"f1",frame:"s1",screen:"input",label:"получатель получит",kind:"rub"},
    {id:"f2",frame:"s1",screen:"input",label:"с карты спишется",kind:"negative_rub"},
    {id:"f3",frame:"s2",screen:"receipt",label:"",kind:"rub"},
  ]});
});

test("skips paid requests for unsupported selections",async t=>{
  const fetch = t.mock.method(globalThis,"fetch",async()=>Response.json(result));
  for (const data of [[],[fields[2]],Array(33).fill(first)]) await assert.rejects(suggestRoles(data,signal));
  assert.equal(fetch.mock.callCount(),0);
});

test("discards malformed replies and only shows known errors",async t=>{
  let reply;
  t.mock.method(globalThis,"fetch",async()=>reply);
  for (const row of [{id:"f4"},{id:"f1"},{role:"constructor"},{dependsOn:["f5"]}]) {
    const data=structuredClone(result);
    Object.assign(data.fields[0],row);
    reply=Response.json(data);
    await assert.rejects(suggestRoles(fields,signal),/проверить/);
  }
  reply=Response.json({detail:"model_quota"},{status:503});
  await assert.rejects(suggestRoles(fields,signal),/баланс/);
  reply=Response.json({detail:"private"},{status:503});
  await assert.rejects(suggestRoles(fields,signal),/^Error: Сервис ИИ недоступен\.$/);
});
