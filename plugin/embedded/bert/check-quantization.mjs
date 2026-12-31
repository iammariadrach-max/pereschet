// Use the same forward pass to isolate the effect of matrix quantization.
// Full precision weights exist only in the build tool. Nothing is downloaded.
import { readFileSync,writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const require=createRequire(import.meta.url);
const train=JSON.parse(readFileSync('../train.json','utf-8'));
const model=JSON.parse(readFileSync('model.json','utf-8'));
const cache='../../../.cache/bert/';
const pieces=readFileSync(cache+'vocab.txt','utf8').trimEnd().split('\n');
const ids=model.tokens.map(t=>pieces.indexOf(t));
const raw=readFileSync(cache+'model.safetensors');
const start=Number(raw.readBigUInt64LE(0))+8;
const tensors=JSON.parse(raw.subarray(8,start).toString('utf8'));
for(const [key,weights] of Object.entries(model.weights)){
  if(weights.length===1)continue;
  const {data_offsets:[a,b],shape:[,dim]}=tensors['bert.'+key];
  const data=raw.subarray(a+start,b+start);
  const bytes=key.includes('word_embeddings') ? Buffer.concat(ids.map(i=>data.subarray(i*dim*4,(i+1)*dim*4))) :
    data.subarray(0,Buffer.from(weights[0],'base64').length*4);
  model.weights[key]=[bytes.toString('base64')];
}
writeFileSync(cache+'float.json',JSON.stringify(model));
await build({entryPoints:['encoder.ts'],bundle:true,platform:'node',outfile:cache+'float.cjs',plugins:[{
  name:'float',setup(b){b.onResolve({filter:/model\.json$/},()=>({path:fileURLToPath(new URL(cache+'float.json',import.meta.url))}));},
}]});
const {embed}=require(cache+'float.cjs');
const ref=JSON.parse(readFileSync('references.json','utf8'));
const values=Buffer.from(ref.values,'base64');
const vectors=new Float32Array(values.buffer,values.byteOffset,values.byteLength/4);
const similarities=train.map(({label},i)=>embed(label).reduce((sum,x,j)=>sum+x*vectors[312*i+j],0));
console.log('Reference vectors',similarities.length,'mean cosine',similarities.reduce((a,b)=>a+b)/similarities.length,'min',Math.min(...similarities));
