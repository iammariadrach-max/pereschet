import { displayName } from './displayName';
import {formatMoney,type Result} from './calc';
import {proposed,type Field} from './roles';

export function groupedSources(options:Field[],chosen?:string) {
  const groups=new Map<number,{key:string;names:Set<string>}>();
  for (const f of options) {
    const group=groups.get(f.kopecks)??{key:f.key,names:new Set<string>()};
    if (f.key===chosen) group.key=f.key;
    group.names.add(displayName(f.frame)||'Без названия');
    groups.set(f.kopecks,group);
  }
  return [...groups].map(([value,{key,names}])=>({key,label:formatMoney(value)+' ('+[...names].join(', ')+')'}));
}

export function changedField(field:Field,result:Result) {
  const next=proposed(field,result);
  return next!==null && next!==field.kopecks;
}

export function differenceNote(fields:Field[],differences:Map<string,number>,old:number,rule:string) {
  const fee=fields.find(f=>f.role==='fee' && differences.has(f.key));
  if(fee) return 'При сумме '+formatMoney(old)+' и условии «'+rule+'» комиссия составит '+
    formatMoney(differences.get(fee.key)!)+'. В макете '+formatMoney(fee.kopecks)+'.';
  if(fields.some(f=>(f.role==='amount'||f.role==='balance') && differences.has(f.key)))
    return 'Часть полей отличается от выбранного источника.';
  return 'При выбранной комиссии расчёт для исходной суммы отличается от макета.';
}
