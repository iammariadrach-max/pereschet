import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../../',import.meta.url)));
const outfile=fileURLToPath(new URL('../../../.cache/scan-bench.cjs',import.meta.url));
await build({stdin:{contents:'export * from "./src/roles";export * from "./src/ai";export * from "./src/calc";export * from "./src/plan"',resolveDir:process.cwd()},platform:'node',bundle:true,outfile});
export const {fieldsFor,suggestRoles,formatMoney,prepare,calculate}=createRequire(import.meta.url)(outfile);
export const groups=JSON.parse(readFileSync('tests/fixtures/transfers.json'));
const host=readFileSync('dist/code.js','utf8');
export async function inspect(group) {
  const page={type:'PAGE'};
  page.selection=group.frames.map(({name,rows},i)=>{
    const frame={type:'FRAME',id:'frame'+i,name,parent:page};
    const children=rows.flatMap(({label,value},j)=>[label,formatMoney(value)].map((characters,k)=>({
      id:[i,j,k].join('-'),type:'TEXT',characters,parent:frame,name:k?'Value':'Label',
      absoluteBoundingBox:{x:i*420+(k?240:20),y:j*60,width:150,height:18}
    })));
    return Object.assign(frame,{findAllWithCriteria:()=>children});
  });
  let frames;
  runInNewContext(host,{__html__:'',figma:{currentPage:page,on(){},showUI(){},ui:{postMessage(msg){frames=structuredClone(msg.frames)}}}});
  const fields=fieldsFor(frames);
  const hints=await suggestRoles(fields,new AbortController().signal);
  const expected=group.frames.flatMap(f=>f.rows);
  return {fields,frames,hints,expected};
}
if(process.argv[1]===fileURLToPath(import.meta.url)) for(const group of groups){
  const {fields,hints,expected}=await inspect(group);
  console.log(group.name,fields.length);
  for (const [i,h] of hints.entries()) console.log(expected[i].label,fields[i].label,expected[i].role,h.role,h.source);
}
