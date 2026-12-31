import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import {build} from 'esbuild';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const manifest=JSON.parse(read('manifest.json'));
const hostCode=read(manifest.main);
const bundle=await build({stdin:{contents:"export * from './src/history';export * from './src/api'",resolveDir:process.cwd()},
  bundle:true,format:'esm',write:false});
const {makeCheck,valid,mergeRows,restoreFields,sameCheck,post}=await import('data:text/javascript;base64,'+
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const fields=[
  {key:'private-c',role:'amount',kopecks:500},
  {key:'private-d',role:'amount',kopecks:700},
  {key:'private-a',role:'balance',kopecks:600},
  {key:'private-b',role:'balance',kopecks:800},
  {key:'private-x',role:'ignore',kopecks:500},
];
const request={amount:750,balance:800,fee:{kind:'percent',value:125}};
const signature='c'.repeat(64);
const check=makeCheck(signature,'a'.repeat(32),fields,'private-d','private-b',request);

test('restores both conflict choices, exact fee and ignored roles by stable keys without saving layer IDs',()=>{
  assert.equal(valid(check),true);
  assert.doesNotMatch(JSON.stringify(check),/private/);
  const input=fields.slice().reverse().map(f=>({...f,role:'unknown'}));
  const restored=restoreFields(check,signature,input);
  assert.equal(restored.sourceId,'private-d');
  assert.equal(restored.balanceId,'private-b');
  assert.deepEqual(restored.fields.map(f=>f.role),fields.slice().reverse().map(f=>f.role));
  assert.ok(restored.fields.every(f=>f.manual && f.restored));
  assert.ok(!JSON.stringify(check).includes("restored"));
  assert.equal(check.result.debit,759);
  assert.equal(input[0].role,'unknown');
});

test('rejects stale snapshot, changed balances, incomplete fields and unknown rule versions',()=>{
  assert.equal(restoreFields(check,'0'.repeat(64),fields),undefined);
  assert.equal(restoreFields(check,signature,fields.slice(1)),undefined);
  assert.equal(restoreFields(check,signature,fields.map(f=>({...f,kopecks:525}))),undefined);
  for (const patch of [{version:2},{id:'test'},{source:0},{balanceSource:null},{raw:'sensitive'},
    {result:{...check.result,fee:8}},{roles:['unknown']},{request:{...request,name:'private'}}]) {
    assert.equal(valid({...check,...patch}),false);
  }
  assert.equal(valid(null),false);
});

test('history includes insufficient funds and missing balance without allowing invalid sources',()=>{
  const entry=makeCheck(signature,check.id,fields,'private-d','private-a',{...request,balance:600});
  assert.equal(entry.result.shortfall,159);
  assert.ok(valid(entry));
  const partial=makeCheck(signature,check.id,fields.slice(0,2),'private-d',undefined,
    {...request,balance:null,fee:{kind:'none',value:0}});
  assert.equal(partial.result.status,'unknown');
  assert.ok(valid(partial));
  assert.equal(valid({...partial,balanceSource:0}),false);
});

test('merges by check ID, keeps 20 recent saved records and never evicts an outstanding write',()=>{
  const entries=Array.from({length:25},(_,n)=>({pending:n===0,entry:{
    ...check,id:n.toString(16).padStart(32,'0'),checkedAt:100+n}}));
  const rows=mergeRows(entries,[...entries,{entry:null,pending:true}]);
  assert.equal(rows.length,21);
  assert.equal(rows[0].entry.checkedAt,124);
  assert.equal(rows.at(-1).pending,true);
  const acknowledged=mergeRows(rows,[{...entries[0],pending:false}]);
  assert.equal(acknowledged.length,20);
  assert.ok(acknowledged.every(r=>!r.pending));
});

test('a different server record with the same ID cannot acknowledge a pending check',()=>{
  const pending={entry:check,pending:true};
  const reordered={...check,request:{fee:request.fee,balance:request.balance,amount:request.amount}};
  assert.ok(sameCheck(check,reordered));
  const other={...check,roles:[...check.roles.slice(0,-1),'fee']};
  assert.ok(valid(other));
  assert.equal(sameCheck(check,other),false);
  assert.deepEqual(mergeRows([pending],[{entry:other,pending:false}]),[pending]);
});

test('transient responses retry twice using the same body, permanent errors and cancellations stop',async t=>{
  const body=JSON.stringify({scenario:'a'.repeat(64),entry:check});
  const calls=[];
  const statuses=[503,429,200,422,409];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options]);
    return Response.json(check,{status:statuses.shift()});
  });
  const result=await post('history/save',body);
  assert.equal(result.ok,true);
  assert.equal(calls.length,3);
  assert.ok(calls.every(([url,o])=>url==='http://localhost:8000/history/save' && o.body===body
    && o.credentials==='omit' && o.headers['X-Pereschet']==='history'));
  assert.equal((await post('history/save',body)).status,422);
  assert.equal((await post('history/save',body)).status,409);
  await assert.rejects(post('preview','{}',AbortSignal.abort()));
  assert.equal(calls.length,5);
});

test('network failures are bounded even if the server never returns a response',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw new Error('offline');});
  await assert.rejects(post('history/list','{}'),/offline/);
  assert.equal(fetch.mock.callCount(),3);
});

function start(storage=new Map(),frameId='private-frame') {
  const page={id:'private-page',name:'Demo',type:'PAGE'};
  const frame={id:frameId,name:'Demo transfer',type:'FRAME',parent:page,findAllWithCriteria:()=>[amount,title]};
  const amount={id:'private-amount',name:'Перевод',characters:'100 ₽',type:'TEXT',parent:frame};
  const title={id:'private-label',name:'Заголовок',characters:'private-caption',type:'TEXT',parent:frame};
  page.selection=[frame];
  const messages=[];
  const figma={pluginId:manifest.id,currentPage:page,root:{name:'private-document'},showUI(){},on(){},
    clientStorage:{async getAsync(k){return structuredClone(storage.get(k));},
      async setAsync(k,v){storage.set(k,structuredClone(v));}},
    ui:{postMessage(msg){messages.push(structuredClone(msg));}}};
  runInNewContext(hostCode,{figma,__html__:''},{timeout:1000});
  figma.ui.onmessage({type:'refresh',session:'ui'});
  const scan=messages.at(-1);
  assert.equal(scan.frames[0].amounts.length,1);
  let sequence=1;
  async function send(action,props={}) {
    const token=(sequence++).toString(16).padStart(32,'0');
    await figma.ui.onmessage({type:'history',session:'ui',token,revision:scan.revision,action,...props});
    return messages.find(msg=>msg.token===token);
  }
  return {send,figma,title,amount,storage};
}

test('actual built host persists across restarts without saving layer text, scopes history by selection',async()=>{
  assert.ok(manifest.id);
  const first=start();
  const ctx=await first.send('open');
  assert.match(ctx.scenario,/^[a-f0-9]{64}$/);
  const entry=makeCheck(ctx.snapshot,check.id,[fields[0]],fields[0].key,undefined,{...request,balance:null});
  const put={scenario:ctx.scenario,row:{entry,pending:true}};
  assert.ok((await first.send('put',put)).ok);
  assert.doesNotMatch(JSON.stringify([...first.storage]),/private|100 ₽/);
  const second=start(first.storage);
  const loaded=await second.send('open');
  assert.equal(loaded.snapshot,ctx.snapshot);
  assert.deepEqual(loaded.rows,[put.row]);
  assert.ok((await second.send('fresh')).ok);
  const other=await start(first.storage,'other-frame').send('open');
  assert.notEqual(other.scenario,ctx.scenario);
  assert.deepEqual(other.rows,[]);
  assert.equal((await second.send('put',{...put,scenario:other.scenario})).error,'invalid');
});

test('freshness covers non-money text, amount, renamed file, session and selection revision',async()=>{
  const host=start();
  const ctx=await host.send('open');
  assert.equal(await host.send('open',{session:'different'}),undefined);
  assert.equal((await host.send('fresh',{revision:-1})).error,'stale');
  host.title.characters='other-caption';
  assert.equal((await host.send('fresh')).error,'stale');
  const reboot=start(host.storage);
  reboot.title.characters='other-caption';
  reboot.figma.ui.onmessage({type:'refresh',session:'ui'});
  const next=await reboot.send('open',{revision:3});
  assert.equal(next.scenario,ctx.scenario);
  assert.notEqual(next.snapshot,ctx.snapshot);
  host.title.characters='private-caption';
  host.amount.characters='200 ₽';
  assert.equal((await host.send('fresh')).error,'stale');
  host.amount.characters='100 ₽';
  host.figma.root.name='Different file';
  assert.equal((await host.send('fresh')).error,'stale');
});

test('storage quota failures are reported without exposing storage errors or overwriting saved data',async()=>{
  const host=start();
  const ctx=await host.send('open');
  host.figma.clientStorage.setAsync=async()=>{throw new Error('private-error');};
  const result=await host.send('put',{scenario:ctx.scenario,row:{entry:{...check,snapshot:ctx.snapshot},pending:true}});
  assert.equal(result.error,'storage');
  assert.doesNotMatch(JSON.stringify(result),/private-error/);
  assert.deepEqual((await host.send('open')).rows,[]);
});

test('history distinguishes saved calculations from copies and protects stale records',async()=>{
  const {createRequire}=await import('node:module');
  const require=createRequire(import.meta.url);
  const {renderToStaticMarkup}=require('react-dom/server');
  const React=require('react');
  const buildPanel=await build({entryPoints:['src/HistoryPanel.tsx'],write:false,bundle:true,
    platform:'node',format:'cjs',packages:'external',loader:{'.css':'empty'}});
  const mod={exports:{}};
  runInNewContext(buildPanel.outputFiles[0].text,{module:mod,require});
  function render(snapshot, pending, volatile=[]) {
    const history={context:{snapshot},rows:[{entry:check,pending}],volatile};
    return renderToStaticMarkup(React.createElement(mod.exports.HistoryPanel,{fields,history}));
  }
  const saved=render(signature,false);
  assert.match(saved,/Расчёт сохранён/);
  assert.match(saved,/Восстановить настройки/);
  assert.doesNotMatch(saved,/Копия создана|Копия готова/);
  assert.match(render(signature,true),/Ожидает отправки/);
  assert.match(render(signature,true,[check.id]),/Только в памяти/);
  const stale=render('0'.repeat(64),false);
  assert.match(stale,/Слои изменились/);
  assert.doesNotMatch(stale,/Восстановить настройки/);
});
