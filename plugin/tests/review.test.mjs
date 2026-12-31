import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
const {outputFiles}=await build({entryPoints:[fileURLToPath(new URL('../src/review.ts',import.meta.url))],bundle:true,format:'esm',write:false});
const {groupedSources,changedField,differenceNote}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const fields=['Ввод','Подтверждение','Чек'].map((frame,i)=>({frame,key:String(i),role:'amount',kopecks:i===2?790000:800000}));
test('equal sources grouped by value preserve the exact restored key',()=>{
 const groups=groupedSources(fields,'1');
 assert.equal(groups.length,2);
 assert.equal(groups[0].key,'1');
 assert.match(groups[0].label,/Ввод, Подтверждение/);
 assert.equal(groups[1].key,'2');
});
test('preview filters signed debit by the actual replacement, never changes balance or ignored amounts',()=>{
 const result={amount:900000,debit:905000};
 for(const [role,kopecks,expected] of [['debit',-905000,false],['debit',-900000,true],['amount',900000,false],['amount',100,true],['ignore',200,false],['balance',200,false]])
   assert.equal(changedField({role,kopecks},result),expected);
});
test('fee difference names both amounts without classifying the original as wrong',()=>{
 const fee={role:'fee',key:'fee',kopecks:6000};
 const note=differenceNote([fee],new Map([['fee',8000]]),800000,'ставка 1%');
 assert.match(note,/1%.*80.*60/);
});

test('source names lose visual separators without modifying scan data',()=>{
 const field={...fields[0],frame:'Клевер · Ввод'};
 const [entry]=groupedSources([field]);
 assert.match(entry.label,/Клевер Ввод/);
 assert.doesNotMatch(entry.label,/[·•∙⋅]/);
 assert.equal(field.frame,'Клевер · Ввод');
});
