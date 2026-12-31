import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';

const host=readFileSync('dist/code.js','utf8');
const lib=await build({stdin:{contents:'export * from "./src/roles";export * from "./src/ai";export * from "./src/plan"',resolveDir:process.cwd()},platform:'node',bundle:true,format:'esm',write:false});
const {fieldsFor,suggestRoles,prepare}=await import('data:text/javascript;base64,'+Buffer.from(lib.outputFiles[0].contents).toString('base64'));

function boot() {
  let id=0;
  const page={id:'p',type:'PAGE',selection:[],children:[]};
  const replies=[],warnings=[];
  function make(type) {
    const n={type,id:String(++id),children:[],parent:page,x:0,y:0,
      resize(w,h){this.width=w;this.height=h;},
      appendChild(c){c.remove();c.parent=this;this.children.push(c);},
      remove(){const a=this.parent.children;a.splice(a.indexOf(this),1);},
      get absoluteBoundingBox(){const b=this.parent.absoluteBoundingBox;return {x:this.x+(b?.x??0),y:this.y+(b?.y??0),width:this.width??125,height:this.height??20};},
      findAllWithCriteria(){return this.children.flatMap(c=>c.type==='TEXT'?[c]:c.findAllWithCriteria());}
    };
    page.children.push(n);
    return n;
  }
  const figma={currentPage:page,on(){},showUI(){},commitUndo(){},notify:m=>warnings.push(m),
    viewport:{scrollAndZoomIntoView(){}},util:{rgb:s=>s},loadFontAsync:async()=>{},
    createText:()=>Object.assign(make('TEXT'),{height:20,width:125}),createFrame:()=>make('FRAME'),
    ui:{postMessage:m=>replies.push(structuredClone(m))}};
  runInNewContext(host,{figma,__html__:''});
  const send=figma.ui.onmessage;
  send({type:'refresh',session:'test'});
  const request={type:'demo',revision:replies.at(-1).revision,session:'test',confirmed:true};
  return {page,figma,send,request,replies,warnings};
}

test('demo scans as a real transfer with a stale receipt and an independent identical amount',async()=>{
  const {page,send,request,replies}=boot();
  assert.equal(replies.at(-1).canDemo,true);
  await Promise.all([send(request),send(request)]);
  assert.equal(page.children.length,3);
  assert.equal(page.selection.length,3);
  const {frames,canDemo}=replies.at(-1);
  assert.equal(canDemo,undefined);
  const fields=fieldsFor(frames);
  assert.deepEqual(fields.map(f=>f.kopecks),[1000000,5000000,10000,1000000,1000000,10000,1010000,3990000,800000,10000,-1010000,3990000]);
  const hints=await suggestRoles(fields,new AbortController().signal);
  assert.deepEqual(hints.map(h=>h.role),['amount','balance','fee','ignore','amount','fee','debit','remaining','amount','fee','debit','remaining']);
  assert.ok(hints.some(h=>h.source==='model'));
  const plan={fields:hints,sourceId:'',balanceId:'',request:{amount:2500000,balance:5000000,fee:{kind:'percent',value:100}}};
  assert.throws(()=>prepare(frames,plan),/исходную сумму/);
  plan.sourceId=fields[0].key;
  const edits=prepare(frames,plan);
  assert.equal(edits.length,10);
  assert.ok(edits.every(e=>![fields[1].layerId,fields[3].layerId].includes(e.layerId)));
  plan.request.amount=5000000;
  assert.throws(()=>prepare(frames,plan),/Не хватает 500/);
});

test('demo requires explicit confirmation, matching scan and empty page even after fonts load',async()=>{
  const {page,send,request,figma}=boot();
  for(const change of [{confirmed:false},{session:'other'},{revision:0}])await send({...request,...change});
  assert.equal(page.children.length,0);
  const pending=send(request);
  const existing=figma.createFrame();
  await pending;
  await send(request);
  assert.deepEqual(page.children,[existing]);
  existing.remove();
  const next=send({...request,revision:request.revision+1});
  figma.currentPage={...page,id:'new'};
  await next;
  assert.equal(page.children.length,0);
});

test('demo removes partial objects after an editor error and allows retry',async()=>{
  const {page,send,request,figma,replies,warnings}=boot();
  const create=figma.createText;
  let left=6;
  figma.createText=()=>{if (!--left)throw Error('interrupted');return create()};
  await send(request);
  assert.equal(page.children.length,0);
  assert.equal(warnings.length,1);
  await send({...request,revision:replies.at(-1).revision});
  assert.equal(page.children.length,3);
});
