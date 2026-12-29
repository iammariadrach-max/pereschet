import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: "export * from './plan'; export * from './roles'; export * from './money';",
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)) },
  bundle:true, write:false, format:'esm', target:'es2017',
});
const { prepare, fieldsFor, findAmounts } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

function frame(id, entries, name='Ввод') {
  return { id, name, textCount:entries.length, amounts: entries.map(([label,raw],i)=>
    ({label, layerId:id+'-'+i, ...findAmounts(raw)[0]})) };
}
function planFor(frames, balance=5000000) {
  return {request:{amount:2500000,balance,fee:{kind:'percent',value:100}},
    fields:fieldsFor(frames).map(({key,role})=>({key,role})), sourceId:'', balanceId:''};
}
const frames = [
  frame('A',[['Сумма','10 000 ₽'],['Комиссия','100 ₽'],['Баланс','50 000 ₽'],['Лимит','10 000 ₽']]),
  frame('B',[['Сумма','10 000 ₽'],['Списано','−10 100 ₽'],['Остаток','39 900 ₽']], 'Чек'),
];

test('plan uses trusted scan ranges, keeps balance, limit and negative debit sign', () => {
  const plan=planFor(frames);
  plan.fields[0].replacement='чужой текст';
  plan.fields[0].layerId='A-2';
  const edits=prepare(frames, plan);
  assert.deepEqual(edits.map(e=>[e.layerId,e.replacement.replaceAll('\u00a0',' ')]),
    [['A-0','25 000 ₽'],['A-1','250 ₽'],['B-0','25 000 ₽'],['B-1','−25 250 ₽'],['B-2','24 750 ₽']]);
  assert.equal(edits[0].start,0);
  assert.equal(edits[0].end,8);
});

test('rejects no-op, insufficient balance, mismatched balance and unresolved, stale or foreign fields', () => {
  const plan=planFor(frames);
  for (const change of [
    p=>p.request.amount=1000000, p=>p.request.amount=5000000, p=>p.request.balance=null,
    p=>p.fields[0].role='unknown', p=>p.fields[0].role='constructor',
    p=>p.fields.pop(), p=>p.fields[1].key=p.fields[0].key, p=>p.fields[0].key='other',
    p=>p.request.fee.value=-1,
  ]) {
    const next=structuredClone(plan);
    change(next);
    assert.throws(()=>prepare(frames,next));
  }
  plan.request.amount=5000000;
  plan.request.fee={kind:'none',value:0};
  assert.equal(prepare(frames,plan).at(-1).replacement,'0 ₽');
});

test('stale receipt must have a selected source, error state cannot become a successful receipt', () => {
  const conflicting = [...frames,frame('C',[['Перевод','5 000 ₽']], 'Чек')];
  const plan=planFor(conflicting);
  assert.throws(()=>prepare(conflicting,plan),/исходную/);
  plan.sourceId=plan.fields[0].key;
  assert.equal(prepare(conflicting,plan).at(-1).replacement,'25 000 ₽');
  const error=[...frames,frame('D',[['Не хватает','500 ₽']])];
  assert.throws(()=>prepare(error,planFor(error)),/нехватки/);
});

test('unknown funds allow only calculable edits and conflicting balances require manual review', () => {
  const inputs=[frame('A',[['Перевод','10 000 ₽'],['Остаток','10 ₽']])];
  const plan=planFor(inputs,null);
  assert.throws(()=>prepare(inputs,plan),/баланс/);
  plan.fields[1].role='ignore';
  assert.equal(prepare(inputs,plan).length,1);
  const two=[...frames,frame('C',[['Баланс','80 ₽']])];
  const conflict=planFor(two);
  assert.throws(()=>prepare(two,conflict),/баланс/);
  conflict.balanceId=conflict.fields[2].key;
  assert.deepEqual(prepare(two,conflict).map(e=>e.layerId),['A-0','A-1','B-0','B-1','B-2']);
});

function start() {
  const events={}, replies=[], copies=[];
  const page={type:'PAGE',id:'page', children:[]};
  const layer={type:'TEXT',id:'layer',name:'Перевод',characters:'100 ₽',visible:true,
    getRangeAllFontNames:()=>[{family:'Inter',style:'Regular'}],
    insertCharacters(at,v){this.characters=this.characters.slice(0,at)+v+this.characters.slice(at)},
    deleteCharacters(l,r){this.characters=this.characters.slice(0,l)+this.characters.slice(r)}};
  const root={type:'FRAME', name:'Ввод',id:'f',parent:page,visible:true,children:[layer],
    absoluteTransform:[[1,0,20],[0,1,30]],absoluteBoundingBox:{x:20,y:30,width:320,height:680},
    findAllWithCriteria(){return this.children},
    clone(){
      const copy={...root,id:'clone',children:[{...layer,id:'nested'}],remove(){this.removed=true}};
      copy.children[0].parent=copy;
      copies.push(copy);
      return copy;
    }};
  layer.parent=root;
  page.children=[root];page.selection=[root];
  const figma={ currentPage:page, showUI(){}, on(k,f){events[k]=f},
    ui:{postMessage(m){replies.push(structuredClone(m))}},
    viewport:{scrollAndZoomIntoView(){}}, commitUndo(){}, async loadFontAsync(){} };
  runInNewContext(readFileSync(new URL('../dist/code.js',import.meta.url),'utf8'),{figma,setTimeout,clearTimeout,__html__:''});
  const send=figma.ui.onmessage;
  send({type:'refresh',session:'test'});
  const scan=replies.at(-1);
  const msg={type:'apply',session:'test',requestId:1,revision:scan.revision,
    confirmed:true,plan:planFor(scan.frames,null)};
  return {figma, events, layer, send, copies, replies, msg};
}

test('built plugin only applies the same confirmed request once in the current session',async()=>{
  const {send, copies, layer, replies, msg}=start();
  await send({...msg,confirmed:false});
  await send({...msg,session:'another'});
  assert.equal(copies.length,0);
  await Promise.all([send(msg),send(msg)]);
  await send(msg);
  assert.equal(copies.length,1);
  assert.equal(layer.characters,'100 ₽');
  assert.equal(copies[0].children[0].characters,'25 000 ₽');
  assert.equal(replies.at(-1).status,'success');
  assert.equal(replies.at(-1).changes,1);
});

test('built plugin rejects stale review, changed layer, selection switch and close while fonts load',async()=>{
  for (const tamper of [
    x=>x.send({type:'refresh',session:'test'}),
    x=>x.layer.characters='200 ₽',
    x=>x.figma.loadFontAsync=async()=>{x.figma.currentPage.selection=[];x.events.selectionchange()},
    x=>x.figma.loadFontAsync=async()=>{x.events.close()},
  ]) {
    const x=start();tamper(x);await x.send(x.msg);
    assert.equal(x.copies.length,0);
    assert.equal(x.replies.some(m=>m.status==='success'),false);
  }
});
