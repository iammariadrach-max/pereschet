import test from 'node:test';
import assert from 'node:assert/strict';
import {inspect,groups,calculate,prepare,formatMoney,suggestRoles} from './support/scan.mjs';

for (const group of groups) test('end-to-end scan, review and copy plan for '+group.name,async()=>{
  const {fields,frames,hints,expected}=await inspect(group);
  assert.deepEqual(fields.map(f=>f.kopecks),expected.map(row=>row.value));
  assert.deepEqual(hints.map(h=>h.role),expected.map(row=>row.role));
  const request={amount:group.next,balance:group.balance,fee:group.fee};
  const {fee,debit,remaining}=calculate(request);
  assert.deepEqual({fee,debit,remaining},group.expected);
  const edits=prepare(frames,{request,fields:hints,balanceId:'',sourceId:''});
  const reference=[];
  expected.forEach(({role,value},i)=>{
    if (role==='ignore'||role==='balance') return;
    const updated=role==='amount'?group.next:group.expected[role]*(value<0?-1:1);
    if(value!==updated)reference.push([fields[i].layerId,formatMoney(updated)]);
  });
  assert.deepEqual(edits.map(e=>[e.layerId,e.replacement]),reference);
});

test('account residue and payment amount require corroboration, no inference from value alone', async()=>{
  for (const [frame,labels,expected] of [
    ['Чек',['Остаток на счёте','Списано','Перевод'],'remaining'],
    ['Ввод',['Остаток на счёте','Списано','Перевод'],'unknown'],
    ['Чек',['Остаток на счёте','Списано'],'unknown'],
    ['Чек',['Остаток на счёте','Списано','Перевод','Осталось после перевода'],'unknown'],
    ['Ввод',['Сумма платежа','Баланс'],'amount'],
    ['Ввод',['Сумма платежа','Баланс','Получателю'],'unknown'],
    ['Ввод',['Сумма платежа','Баланс','Сумма платежа'],'unknown'],
    ['Подтверждение',['Сумма платежа','Баланс'],'unknown']
  ]){
    const fields=labels.map((label,i)=>({frame,label,key:String(i),frameId:'f',kopecks:10000}));
    const hints=await suggestRoles(fields,new AbortController().signal);
    assert.equal(hints[0].role,expected,labels.join('/'));
  }
});

test('a failed embedded model leaves the same scan usable for manual assignment without network',async()=>{
  const {build}=await import('esbuild');
  const {runInNewContext}=await import('node:vm');
  const {outputFiles}=await build({
    entryPoints:['src/ai.ts'],bundle:true,format:'iife',globalName:'ai',write:false
  });
  const ai=runInNewContext(outputFiles[0].text+';ai',{
    performance,setTimeout,atob:()=>{throw new Error('test model load failure');}
  });
  const group=groups[0];
  const {fields,frames,expected}=await inspect(group);
  const before=structuredClone(fields);
  await assert.rejects(ai.suggestRoles(fields,new AbortController().signal),/test model load failure/);
  assert.deepEqual(fields,before);
  const manual=fields.map((field,i)=>({key:field.key,role:expected[i].role}));
  const edits=prepare(frames,{fields:manual,sourceId:'',balanceId:'',
    request:{amount:group.next,balance:group.balance,fee:group.fee}});
  assert.equal(edits.length,10);
  assert.ok(edits.every(e=>![fields[0].layerId,fields[3].layerId].includes(e.layerId)));
});
