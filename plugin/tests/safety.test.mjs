import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';

const {outputFiles}=await build({
  stdin:{contents:"import './code'; export {fieldsFor} from './roles'; export {prepare} from './plan'; export {findAmounts} from './money';",
    resolveDir:fileURLToPath(new URL('../src/',import.meta.url))},
  bundle:true,write:false,format:'iife',globalName:'api',target:'es2017',
});

function text(characters,name,x,y,width=100) {
  return {type:'TEXT',characters,name,absoluteBoundingBox:{x,y,width,height:20}};
}

function scan(...nodes) {
  const frame={id:'f',name:'Ввод',type:'FRAME',findAllWithCriteria:()=>nodes};
  nodes.forEach((node,i)=>{node.id=String(i);node.parent??=frame;});
  let frames;
  const figma={showUI(){},on(){},ui:{postMessage:msg=>{frames=msg.frames;}},currentPage:{selection:[frame]}};
  const api=runInNewContext(outputFiles[0].text+';api',{figma,__html__:''});
  const fields=api.fieldsFor(frames);
  const plan=()=>api.prepare(frames,{fields,sourceId:'',balanceId:'',
    request:{amount:20000,balance:fields.find(f=>f.role==='balance')?.kopecks??null,fee:{kind:'fixed',value:2000}}});
  return {fields,plan,parse:api.findAmounts};
}

test('a visible row protects balance and limit even when duplicated amounts retain the transfer layer name',()=>{
  const {fields,plan}=scan(
    text('100 ₽','Перевод',175,10),
    text('Баланс','Подпись',10,50),text('100 ₽','Сумма перевода',175,50),
    text('Лимит','Подпись',10,90),text('100 ₽','Перевод',175,90),
    text('Комиссия','Подпись',10,130),text('100 ₽','Перевод',175,130),
  );
  assert.deepEqual(Array.from(fields,f=>f.role),['amount','balance','ignore','fee']);
  assert.throws(plan,/Не хватает/);
  const {plan:smaller}=scan(
    text('100 ₽','Перевод',175,10),
    text('Баланс','Подпись',10,50),text('500 ₽','Сумма перевода',175,50),
    text('Лимит','Подпись',10,90),text('100 ₽','Перевод',175,90),
    text('Комиссия','Подпись',10,130),text('100 ₽','Перевод',175,130),
  );
  assert.deepEqual(Array.from(smaller(),e=>[e.layerId,e.replacement]),[['0','200 ₽'],['6','20 ₽']]);
});

test('nearby rows, unrelated groups and generic labels never override a specific name',()=>{
  const {fields}=scan(
    text('Баланс','Подпись',175,10),text('100 ₽','Перевод',175,35),
    {...text('Перевод','Подпись',10,75),parent:{type:'GROUP'}},text('100 ₽','Лимит',175,75),
    text('Сумма','Подпись',10,115),text('100 ₽','Комиссия',175,115),
    text('Лимит','Подпись',10,155),text('Баланс 500 ₽','Перевод',175,155),
  );
  assert.deepEqual(Array.from(fields,f=>f.role),['amount','ignore','fee','balance']);
});

test('ambiguous captions require review even with an explicit but stale layer name',()=>{
  const {fields}=scan(text('Баланс','Подпись',10,10),text('Лимит','Подпись',10,10),text('100 ₽','Перевод',175,10));
  assert.equal(fields[0].role,'unknown');
});

test('negative fee requires review before copying, signed debits and ignored fields remain valid',()=>{
  const {fields,plan}=scan(text('100 ₽','Перевод',10,10),text('−10 ₽','Комиссия',10,50),
    text('−110 ₽','Списано',10,90),text('−100 ₽','Лимит',10,130));
  assert.deepEqual(Array.from(fields,f=>f.role),['amount','unknown','debit','ignore']);
  assert.throws(plan,/Уточните/);
  fields[1].role='ignore';
  assert.deepEqual(Array.from(plan(),e=>e.replacement),['200 ₽','−220 ₽']);
});

test('explicit positive sign and its spacing survive the copy plan',()=>{
  for (const prefix of ['+','+ ','+\u202f','']) {
    const {plan,parse}=scan(text(prefix+'100 ₽','Зачислено',10,10));
    const [edit]=plan();
    assert.equal(edit.replacement,prefix+'200 ₽');
    assert.equal(parse(edit.replacement)[0].kopecks,20000);
  }
});
