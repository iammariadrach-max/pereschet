// Offline only. Generate normalized reference vectors and leave-one-out scores.
import { readFileSync,writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const require=createRequire(import.meta.url);
const train=JSON.parse(readFileSync('../train.json','utf-8'));
async function compile(file) {
  const dest='../../../.cache/bert/'+file+'.cjs';
  await build({entryPoints:[file+'.ts'],platform:'node',bundle:true,outfile:dest});
  return require(dest);
}
const {embed}=await compile('encoder');
const vectors=train.map(({label})=>embed(label));
const binary=new Float32Array(vectors.length*312);
vectors.forEach((v,i)=>binary.set(v,312*i));
writeFileSync('references.json',JSON.stringify({roles:train.map(t=>t.role),values:Buffer.from(binary.buffer).toString('base64')})+'\n');
const {nearest}=await compile('index');
const out=vectors.map((v,i)=>({...nearest(v,i),truth:train[i].role}));
for(const score of [0,.5,.6,.65,.7,.75,.8,.85])for(const margin of [0,.03,.06,.09,.12]){
  const choices=out.filter(r=>r.score>=score && r.margin>=margin && r.role!=='unknown');
  const ok=choices.filter(r=>r.truth===r.role).length;
  console.log(score,margin,ok,'/',choices.length, 'of',train.length);
}
