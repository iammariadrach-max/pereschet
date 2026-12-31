import {calculate, sameResult, type RequestData, type Result} from './calc';
import {roles, resolve, type Field, type Role} from './roles';

export type Check = {
  id:string; checkedAt:number; version:number; snapshot:string;
  roles:Role[]; source:number; balanceSource:number|null; request:RequestData; result:Result;
};
export type Row = {entry:Check; pending:boolean};
export type Context = {scenario:string; snapshot:string; rows:Row[]};

const byKey = (a:Field,b:Field) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
export function makeCheck(snapshot:string,id:string,fields:Field[],source:string,balance:string|undefined,request:RequestData):Check {
  const sorted = fields.slice().sort(byKey);
  return {id,checkedAt:Date.now(),version:1,snapshot,roles:sorted.map(f=>f.role),
    source:sorted.findIndex(f=>f.key===source),
    balanceSource:balance===undefined ? null : sorted.findIndex(f=>f.key===balance),
    request,result:calculate(request)};
}

// Only allow the numeric transfer contract, opaque fingerprints and role indices.
// Check both local storage and HTTP replies before displaying or resending them.
export function valid(entry:Check):boolean {
  try {
    const {id,checkedAt,version,snapshot,roles:list,source,balanceSource,request,result}=entry;
    return Object.keys(entry).length===9 && version===1 && typeof id==='string' && /^[a-f0-9]{32}$/.test(id)
      && typeof snapshot==='string' && /^[a-f0-9]{64}$/.test(snapshot)
      && Number.isSafeInteger(checkedAt) && checkedAt>0 && checkedAt<=253402300799999
      && Array.isArray(list) && list.length<=1000 && list.every(r=>typeof r==='string' && r!=='unknown'
        && Object.prototype.hasOwnProperty.call(roles,r))
      && Number.isSafeInteger(source) && list[source]==='amount'
      && (balanceSource===null ? !list.includes('balance') && request.balance===null :
        Number.isSafeInteger(balanceSource) && list[balanceSource]==='balance' && request.balance!==null)
      && sameResult(result,calculate(request));
  } catch { return false; }
}

// Acknowledgement must match the entire check even when JSONB reorders keys.
export function sameCheck(a:Check,b:Check):boolean {
  return valid(a) && valid(b) && a.id===b.id && a.checkedAt===b.checkedAt && a.snapshot===b.snapshot
    && a.source===b.source && a.balanceSource===b.balanceSource && a.version===b.version
    && a.request.balance===b.request.balance && a.request.fee.kind===b.request.fee.kind
    && a.request.fee.value===b.request.fee.value && sameResult(a.result,b.result)
    && a.roles.length===b.roles.length && a.roles.every((r,i)=>r===b.roles[i]);
}

export function restoreFields(entry:Check,snapshot:string,fields:Field[]) {
  if (!valid(entry) || entry.snapshot!==snapshot || entry.roles.length!==fields.length) return;
  const sorted=fields.slice().sort(byKey);
  const positions=new Map(sorted.map((f,i)=>[f.key,i]));
  if (positions.size!==fields.length) return;
  const next=fields.map(f=>({...f,role:entry.roles[positions.get(f.key)!],manual:true,restored:true}));
  const sourceId=sorted[entry.source].key;
  const balanceId=entry.balanceSource===null?'':sorted[entry.balanceSource].key;
  const amount=resolve(next,'amount',sourceId);
  const balance=resolve(next,'balance',balanceId);
  if (!amount.source || amount.source.kopecks<=0 || amount.source.kopecks>9000000000000
      || (balance.source?.kopecks??null)!==entry.request.balance) return;
  return {fields:next,sourceId:amount.conflict?sourceId:'',balanceId:balance.conflict?balanceId:''};
}

export function mergeRows(rows:Row[],incoming:Row[]):Row[] {
  const map=new Map<string,Row>();
  for (const row of rows.concat(incoming)) {
    if (!row || typeof row.pending!=='boolean' || !valid(row.entry)) continue;
    const prev=map.get(row.entry.id);
    if (!prev || (prev.pending && !row.pending && sameCheck(prev.entry,row.entry))) map.set(row.entry.id,{entry:row.entry,pending:row.pending});
  }
  let kept=0;
  return Array.from(map.values()).sort((a,b)=>b.entry.checkedAt-a.entry.checkedAt || b.entry.id.localeCompare(a.entry.id))
    .filter(row=>row.pending || ++kept<=20);
}
