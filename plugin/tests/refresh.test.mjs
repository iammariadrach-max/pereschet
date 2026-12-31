import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const {outputFiles}=await build({
  stdin:{contents:"import './code'; export {readScan} from './messages';",resolveDir:fileURLToPath(new URL('../src/',import.meta.url))},
  bundle:true,write:false,format:'iife',globalName:'api',target:'es2017',
});

function launch(){
  const page={type:'PAGE',name:'Demo',id:'1'};
  const frame={type:'FRAME',id:'2',name:'Ввод',parent:page,findAllWithCriteria:()=>[amount,title]};
  const amount={type:'TEXT',id:'3',name:'Перевод',characters:'100 ₽',parent:frame};
  const title={type:'TEXT',id:'4',name:'Label',characters:'Первый заголовок',parent:frame};
  page.selection=[frame];
  const events={},messages=[];
  const figma={pluginId:'local',root:{name:'Demo'},currentPage:page,
    clientStorage:{async getAsync(){},async setAsync(){}},
    showUI(){},on(type,fn){events[type]=fn;},ui:{postMessage(msg){messages.push(structuredClone(msg));}}};
  const {readScan}=runInNewContext(outputFiles[0].text+';api',{figma,__html__:''});
  const send=msg=>figma.ui.onmessage({session:'a',...msg});
  function refresh(keepDraft=true){
    send({type:'refresh',keepDraft});
    return readScan({data:{pluginMessage:messages.at(-1)}},'a');
  }
  const first=refresh(false);
  return {page,frame,title,amount,events,messages,send,refresh,first,figma};
}

test('repeated refresh retains the form key and history even during highlight, invalidates a prior confirmation',async()=>{
  const {refresh,first,page,frame,send,events,messages}=launch();
  const open=()=>send({type:'history',revision:first.revision,action:'open',token:'f'.repeat(32)});
  await open();
  const original=messages.at(-1).snapshot;
  assert.ok(original);
  send({type:'highlight',layerId:'3'});
  events.selectionchange();
  assert.equal(page.selection[0].id,'3');
  const second=refresh();
  assert.equal(page.selection[0],frame);
  assert.equal(second.draftRevision,first.revision);
  assert.equal(second.revision,first.revision+1);
  assert.equal(refresh().draftRevision,first.revision);
  await open();
  assert.equal(messages.at(-1).snapshot,original);
  await send({type:'apply',revision:first.revision,requestId:1,confirmed:true,plan:{}});
  assert.equal(messages.at(-1).status,'error');
  assert.match(messages.at(-1).message,/изменились/);
});

test('different source text, metadata or selection forces a clean form and rejects the old history channel',async()=>{
  for(const change of [
    h=>h.title.characters='Новая подпись',
    h=>h.amount.characters='200 ₽',
    h=>h.title.visible=false,
    h=>h.frame.name='Другой экран',
    h=>h.page.name='Новая страница',
    h=>h.figma.root.name='Новый документ',
    h=>h.page.selection=[{...h.frame,id:'5'}],
  ]){
    const h=launch();
    change(h);
    const next=h.refresh();
    assert.equal(next.draftRevision,next.revision);
    assert.notEqual(next.draftRevision,h.first.revision);
    await h.send({type:'history',revision:h.first.revision,action:'open',token:'f'.repeat(32)});
    assert.equal(h.messages.at(-1).error,'stale');
  }
});

test('explicit recovery after a failed copy remounts even for identical frames',()=>{
  const h=launch();
  const recovery=h.refresh(false);
  assert.equal(recovery.draftRevision,undefined);
  assert.notEqual(recovery.revision,h.first.revision);
  assert.equal(h.refresh().draftRevision,recovery.revision);
});
