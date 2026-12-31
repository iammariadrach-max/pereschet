import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// Model the state just after a successful write without adding a test API to the release.
const src=new URL('../src/',import.meta.url);
const {outputFiles}=await build({
  stdin:{contents:readFileSync(new URL('code.ts',src),'utf8')+'\nsession = "test";previousCopies = figma.testCopies;',
    loader:'ts',resolveDir:fileURLToPath(src)},bundle:true,format:'iife',target:'es2017',write:false
});
function setup(){
  const events={},messages=[],sizes=[],zooms=[],notices=[];
  const page={id:'p',type:'PAGE'};
  const frame=id=>({id,name:id,parent:page,type:'FRAME',findAllWithCriteria:()=>[]});
  const originals=[frame('a'),frame('b')],copies=[frame('c'),frame('d')];
  page.selection=originals;
  const figma={currentPage:page,testCopies:copies,showUI(){},on:(name,fn)=>events[name]=fn,
    notify:s=>notices.push(s),viewport:{scrollAndZoomIntoView:ns=>zooms.push(ns.map(n=>n.id))},
    ui:{postMessage:m=>messages.push(m),resize:(w,h)=>sizes.push([w,h])}};
  runInNewContext(outputFiles[0].text,{figma,__html__:''});
  const view=(target,extra={})=>figma.ui.onmessage({type:'resultView',session:'test',revision:1,target,...extra});
  return {events,messages,sizes,zooms,notices,page,originals,copies,figma,view};
}
test('compact inspection highlights either set without rescanning, restores original selection on return',()=>{
  const h=setup();
  for(const target of ['copies','originals','copies','return']){
    h.view(target);
    h.events.selectionchange();
    assert.equal(h.messages.at(-1).target,target);
    assert.deepEqual(Array.from(h.page.selection,n=>n.id),target==='copies'?['c','d']:['a','b']);
    assert.deepEqual(h.sizes.at(-1),[390,target==='return'?590:100]);
  }
  assert.equal(h.messages.filter(m=>m.type==='selection').length,1);
});
test('manual selection exits compact mode and ignores delayed result clicks',()=>{
  const h=setup();
  h.view('copies');
  h.page.selection=[h.originals[0]];
  h.events.selectionchange();
  h.view('return');
  assert.equal(h.messages.at(-1).type,'selection');
  assert.deepEqual(h.page.selection,[h.originals[0]]);
  assert.deepEqual(h.sizes.at(-1),[390,590]);
});
test('wrong revision, foreign session and missing copies cannot redirect the canvas',()=>{
  const h=setup();
  h.view('copies',{revision:2});
  h.view('copies',{session:'other'});
  h.copies[1].removed=true;
  h.view('copies');
  assert.equal(h.notices.length,1);
  assert.deepEqual(h.zooms,[]);
  assert.deepEqual(h.page.selection,h.originals);
});
test('closing after explicit selection keeps the copies selected',()=>{
  const h=setup();
  h.view('copies');
  h.events.close();
  assert.deepEqual(h.page.selection,h.copies);
});
