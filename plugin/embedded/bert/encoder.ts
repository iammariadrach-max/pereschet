/*!
RuBERT-tiny2 weights and vocabulary
https://huggingface.co/cointegrated/rubert-tiny2
Copyright (c) cointegrated and contributors
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// Adapted weights of cointegrated/rubert-tiny2, MIT. See LICENSE.
import data from './model.json';

const D=312, head=26;
const tokens = new Map(data.tokens.map((token, index) => [token,index]));
const cache = new Map<string,Float32Array>();

function bytes(encoded:string) {
  const decoded=atob(encoded);
  const buffer=new ArrayBuffer(decoded.length);
  const uint=new Uint8Array(buffer);
  for (let i=0;i<uint.length;i++) uint[i]=decoded.charCodeAt(i);
  return buffer;
}

// Decode once. Row scales are float32, matrix values are signed int8.
function load(name:string) {
  const loaded=cache.get(name);
  if (loaded) return loaded;
  const [values, scale]=(data.weights as Record<string,string[]>)[name];
  const raw=bytes(values);
  if (!scale) {
    const vector=new Float32Array(raw);
    cache.set(name,vector);
    return vector;
  }
  const quantized=new Int8Array(raw);
  const scales=new Float32Array(bytes(scale));
  const width=raw.byteLength/scales.length;
  const matrix=new Float32Array(raw.byteLength);
  for (let row=0; row<scales.length; row++) {
    for(let i=row*width;i<(row+1)*width;i++) matrix[i]=quantized[i]*scales[row];
  }
  cache.set(name,matrix);
  return matrix;
}

function tokenize(text:string) {
  const ids=[tokens.get('[CLS]')!];
  for(const word of text.toLowerCase().replace(/ё/g,'е').match(/[а-я]+/g)??[]) {
    let a=0;
    while(a<word.length) {
      if(ids.length>=31) return [];
      let b=word.length;
      while(b>a && !tokens.has((a?'##':'')+word.slice(a,b))) b--;
      if (b===a) return [];
      ids.push(tokens.get((a?'##':'')+word.slice(a,b))!);
      a=b;
    }
  }
  if(ids.length===1)return [];
  ids.push(tokens.get('[SEP]')!);
  return ids;
}

function dense(x:Float32Array,key:string) {
  const w=load(key+'.weight'), y=load(key+'.bias').slice();
  let idx=0;
  for(let i=0;i<y.length;i++) {
    let sum=y[i];
    for(let j=0;j<x.length;j++) sum+=x[j]*w[idx++];
    y[i]=sum;
  }
  return y;
}

function normalize(x:Float32Array, key:string, skip?:Float32Array) {
  const w=load(key+'.LayerNorm.weight'), b=load(key+'.LayerNorm.bias');
  let avg=0,variance=0;
  for(let i=0;i<D;i++){
    if(skip)x[i]+=skip[i];
    avg+=x[i];
  }
  avg/=D;
  for(let i=0;i<D;i++)variance+=(x[i]-avg)**2;
  const stdev=Math.sqrt(variance/D+1e-12);
  for(let i=0;i<D;i++)x[i]=w[i]*(x[i]-avg)/stdev+b[i];
  return x;
}

function gelu(x:number) {
  return 0.5*x*(1+Math.tanh(Math.sqrt(2/Math.PI)*(x+0.044715*x*x*x)));
}

function attend(query:Float32Array,keys:Float32Array[],values:Float32Array[]){
  const scores=new Float32Array(keys.length), result=new Float32Array(D);
  for(let start=0;start<D;start+=head){
    let max=-Infinity,total=0;
    for(let j=0;j<keys.length;j++){
      let dot=0;
      for(let i=start;i<start+head;i++)dot+=keys[j][i]*query[i];
      scores[j]=dot/Math.sqrt(head);
      max=Math.max(max,scores[j]);
    }
    for(let j=0;j<keys.length;j++)total+=scores[j]=Math.exp(scores[j]-max);
    for(let j=0;j<keys.length;j++){
      const p=scores[j]/total;
      for(let i=start;i<start+head;i++)result[i]+=values[j][i]*p;
    }
  }
  return result;
}

export function embed(label:string){
  const ids=tokenize(label);
  if(!ids.length)return new Float32Array(D);
  const word=load('embeddings.word_embeddings.weight');
  const pos=load('embeddings.position_embeddings.weight');
  const seg=load('embeddings.token_type_embeddings.weight');
  let rows=ids.map((id,j)=>{
    const x=new Float32Array(D);
    for(let i=0;i<D;i++)x[i]=word[id*D+i]+pos[j*D+i]+seg[i];
    return normalize(x,'embeddings');
  });
  for(let layer=0;layer<3;layer++){
    const block='encoder.layer.'+layer;
    const att=block+'.attention';
    const keys=rows.map(x=>dense(x,att+'.self.key'));
    const values=rows.map(x=>dense(x,att+'.self.value'));
    // Only the CLS output is used after the final attention block.
    if(layer===2) rows=rows.slice(0,1);
    rows=rows.map(x=>{
      const context=attend(dense(x,att+'.self.query'),keys,values);
      const h=normalize(dense(context,att+'.output.dense'),att+'.output',x);
      const hidden=dense(h,block+'.intermediate.dense').map(gelu);
      return normalize(dense(hidden,block+'.output.dense'),block+'.output',h);
    });
  }
  const cls=rows[0], norm=Math.hypot(...cls);
  return cls.map(x=>x/norm);
}
