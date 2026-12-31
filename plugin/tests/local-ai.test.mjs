import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const {outputFiles}=await build({
  stdin:{contents:'export * from "./ai";export * from "./roles";export * from "./plan"',resolveDir:fileURLToPath(new URL('../src/',import.meta.url))},
  bundle:true,format:'iife',globalName:'ai',write:false,
});
const {suggestRoles,fieldsFor,prepare}=runInNewContext(outputFiles[0].text+';ai',{performance,atob,setTimeout});
const infer=(fields)=>suggestRoles(fields,new AbortController().signal);
const frame=(name,labels)=>({name,id:name,amounts:labels.map((label,i)=>({label,layerId:String(i),start:0,end:5,kopecks:50000,raw:'500 ₽'}))});

test('release bundles local RuBERT and no cloud suggestion endpoint',()=>{
  const html=read('dist/ui.html');
  assert.ok(html.includes('RuBERT-tiny2 weights'));
  assert.ok(!html.includes('/suggest')&&!html.includes('api.openai.com')&&!html.includes('AI_API_KEY'));
});
test('recognition is offline and cancellable, keeps edits and disambiguates by context', async()=>{
  const fields=fieldsFor([frame('Ввод',['Сумма','Комиссия','Баланс','Лимит на день']),
    frame('Подтверждение',['Сумма','Комиссия','Всего','После перевода']),
    frame('Чек',['Перевод выполнен','Без подписи','Списано за операцию']),
    frame('Ошибка',['Ваш баланс меньше необходимого на','Комиссия']),
    frame('Баланс после перевода',['Баланс'])]);
  fields[5].manual=true;
  const hints=await infer(fields);
  assert.deepEqual(Array.from(hints,h=>h.role),['amount','fee','balance','ignore','amount','fee','debit','remaining','amount','unknown','debit','shortfall','fee','remaining']);
  assert.equal(hints[5].source,'manual');
  assert.equal(hints[8].source,'model');
  assert.deepEqual(Array.from(hints[6].dependsOn),[fields[4].key,fields[5].key]);
  assert.deepEqual(Array.from(hints[4].dependsOn),[fields[0].key]);
  assert.equal(hints[9].doubt,true);
  await assert.rejects(suggestRoles(fields,AbortSignal.abort()),/отменена/);
});
test('identical sums do not create links, manual and negative amounts stay safe',async()=>{
  const fields=fieldsFor([frame('Ввод',['Сумма','Сумма','Комиссия','Получателю','Списание','Баланс бонусного счёта'])]);
  fields[2].manual=true;
  fields[2].role='ignore';
  fields[3].kopecks=-50000;
  fields[4].kopecks=-50000;
  const hints=await infer(fields);
  assert.deepEqual(Array.from(hints,h=>h.role),['unknown','unknown','ignore','unknown','debit','ignore']);
  assert.ok(hints.every(h=>!h.dependsOn.length));
});
test('accepted roles only drive the confirmed copy plan, not the originals',async()=>{
  const frames=[frame('Ввод',['Сумма','Стоимость услуги','Списание','Лимит','Баланс','Остаток'])];
  const before=JSON.stringify(frames);
  const fields=fieldsFor(frames);
  const hints=await infer(fields);
  const plan={fields:hints.map(({role,key})=>({role,key})),sourceId:'',balanceId:'',
    request:{amount:10000,balance:50000,fee:{kind:'fixed',value:500}}};
  const edits=prepare(frames,plan);
  assert.deepEqual(Array.from(edits,e=>e.layerId),['0','1','2','5']);
  assert.equal(JSON.stringify(frames),before);
});
test('full scanner and hybrid on context regression scenarios',async t=>{
  const code=read('dist/code.js');
  const groups=JSON.parse(read('tests/fixtures/context-blind.json'));
  let ok=0,bad=0,unset=0;
  const mismatches=[];
  for(const [g,{frames}] of groups.entries()){
    const selection=frames.map(({name,fields},i)=>{
      const frame={type:'FRAME',name,id:String(i)};
      frame.findAllWithCriteria=()=>fields.map(({label,kopecks},j)=>({
        type:'TEXT',id:i+':'+j,name:'Значение',parent:frame,
        characters:label+' · '+(kopecks/100).toFixed(2)+' ₽'
      }));
      return frame;
    });
    let scan;
    const figma={showUI(){},on(){},ui:{postMessage:m=>scan=m},currentPage:{selection}};
    runInNewContext(code,{figma,__html__:''});
    const expected=frames.flatMap(f=>f.fields);
    const fields=fieldsFor(scan.frames);
    assert.equal(fields.length,expected.length);
    const hints=await infer(fields);
    hints.forEach((h,i)=>{
      if(h.role==='unknown') unset++;
      else if(h.role===expected[i].role) ok++;
      else {bad++;mismatches.push([g,expected[i].label,fields[i].label,h.role]);}
    });
  }
  t.diagnostic(JSON.stringify({ok,bad,unset,mismatches}));
  assert.equal(bad,0);
  assert.ok(ok>=125);
});
test('receipt status requires corroborating fields and cannot overwrite a separate amount',async()=>{
  for(const [name,labels,expected] of [
    ['Чек',['Деньги отправлены','Комиссия','Всего списано'],'amount'],
    ['Чек',['Деньги отправлены'],'unknown'],
    ['Чек',['Деньги отправлены','Перевод','Комиссия','Всего списано'],'unknown'],
    ['Детали',['Деньги отправлены','Комиссия','Всего списано'],'unknown'],
  ]) {
    const [status]=await infer(fieldsFor([frame(name,labels)]));
    assert.equal(status.role,expected);
  }
});
