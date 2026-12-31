import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const outfile=fileURLToPath(new URL('../../.cache/context.cjs',import.meta.url));
await build({stdin:{contents:'export * from "./src/roles";export * from "./src/ai";import {predict} from "./embedded/bert"; export function bert(row){const hit=predict(row.label);return hit.score>=.8 && hit.margin>=.03 ? hit.role : "unknown"}',resolveDir:process.cwd()},platform:'node',bundle:true,outfile});
const {fieldsFor,suggestRoles,bert}=createRequire(import.meta.url)(outfile);
const groups=JSON.parse(readFileSync('tests/fixtures/context-blind.json'));
const train=JSON.parse(readFileSync('embedded/train.json'));
const normalize=s=>s.toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z]+/g,' ').trim();
const seen=new Set(train.map(f=>normalize(f.label)));
const rows=[];
for(const [g,{frames}] of groups.entries()){
  const data=frames.map(({name,fields},i)=>({id:String(i),name,amounts:fields.map(({label,kopecks},j)=>({label,kopecks,layerId:String(j),start:0,end:1,raw:''}))}));
  const truth=frames.flatMap(f=>f.fields.map(t=>t.role));
  const fields=fieldsFor(data);
  const suggestions=await suggestRoles(fields,new AbortController().signal);
  fields.forEach((f,i)=>{
    const hint=suggestions[i];
    rows.push({g,label:f.label,frame:f.frame,expected:truth[i],rules:f.role,bert:bert(f),hybrid:hint.role,source:hint.source});
  });
}
for(const data of [rows,rows.filter(f=>!seen.has(normalize(f.label)))]) {
  for(const name of ['rules','bert','hybrid']){
    const assigned=data.filter(r=>r[name]!=='unknown');
    const correct=assigned.filter(r=>r[name]===r.expected);
    console.log({n:data.length,name,correct:correct.length,wrong:assigned.length-correct.length,unsure:data.length-assigned.length});
  }
}
if(process.argv.includes('--details')) console.table(rows.filter(r=>r.hybrid!==r.expected));
