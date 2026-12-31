import {embed} from './encoder';
import references from './references.json';

let vectors: Float32Array | undefined;
export function nearest(vector:Float32Array,exclude=-1){
  if (!vectors) {
    const raw=atob(references.values);
    const bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    vectors=new Float32Array(bytes.buffer);
  }
  const byRole=new Map<string,number>();
  for(let r=0;r<references.roles.length;r++){
    if(r===exclude)continue;
    const role=references.roles[r];
    let cosine=0;
    for(let j=0;j<312;j++)cosine+=vectors[r*312+j]*vector[j];
    if(cosine>(byRole.get(role)??-Infinity))byRole.set(role,cosine);
  }
  const [[role,score],[,second]]=[...byRole].sort((a,b)=>b[1]-a[1]);
  return {role,score:Math.min(1,score),margin:score-second};
}

export function predict(label:string){
  const v=embed(label);
  return v.some(x=>x!==0)?nearest(v):{role:'unknown',score:0,margin:0};
}
