import { safeLabel } from './labels';
import { roles, type Role, type Field } from './roles';

export type Suggestion = {key:string; role:Role; dependsOn:string[]; doubt:boolean};

function screen(name:string) {
  const words = name.toLowerCase().split(/[^а-яёa-z]+/);
  if (words.some(w=>['ошибка','нехватка','недостаточно','error'].includes(w))) return 'error';
  if (words.some(w=>['чек','квитанция','успех','receipt'].includes(w))) return 'receipt';
  if (words.some(w=>['подтверждение','проверка','confirmation'].includes(w))) return 'confirmation';
  if (words.some(w=>['ввод','input'].includes(w))) return 'input';
  return 'other';
}

function encode(fields:Field[]) {
  const frames = new Map<string,string>();
  return fields.map((f,i)=>{
    if (!frames.has(f.frameId)) frames.set(f.frameId,'s'+(frames.size+1));
    return { id:'f'+(i+1), frame:frames.get(f.frameId)!, screen:screen(f.frame),
      label:safeLabel(f.label), kind:f.kopecks<0?'negative_rub':'rub' };
  });
}

function decode(data:unknown, fields:Field[]):Suggestion[] {
  const keys = new Map(fields.map((f,i)=>['f'+(i+1),f.key]));
  const invalid = new Error('Не удалось проверить подсказки ИИ.');
  const keyFor = (id:unknown) => {
    if (typeof id!=='string' || !keys.has(id)) throw invalid;
    return keys.get(id)!;
  };
  const ids = (value:unknown):string[] => {
    if (!Array.isArray(value) || new Set(value).size!==value.length) throw invalid;
    return value.map(keyFor);
  };
  const reply = data as {fields?:unknown; doubts?:unknown}|null;
  if (!Array.isArray(reply?.fields) || reply.fields.length!==fields.length) throw invalid;
  const doubts = new Set(ids(reply.doubts));
  const result = new Map<string,Suggestion>();
  for (const row of reply.fields) {
    const key = keyFor(row?.id);
    if (result.has(key) || typeof row.role!=='string' ||
        !Object.prototype.hasOwnProperty.call(roles,row.role)) throw invalid;
    result.set(key,{ key,role:row.role,dependsOn:ids(row.dependsOn),
      doubt:doubts.has(key) || row.role==='unknown' });
  }
  return fields.map(f=>result.get(f.key)!);
}

export async function suggestRoles(fields:Field[],signal:AbortSignal):Promise<Suggestion[]> {
  if (!fields.length || fields.length>32) throw new Error('Для ИИ выберите от 1 до 32 полей.');
  const payload = encode(fields);
  if (!payload.some(f=>f.label && f.label!=='сумма')) throw new Error('Недостаточно подписей для ИИ.');
  const response = await fetch('http://localhost:8000/suggest',{
    method:'POST', headers:{'Content-Type':'application/json','X-Pereschet':'roles'},
    body:JSON.stringify({fields:payload}), credentials:'omit',cache:'no-store',redirect:'error',signal,
  }).catch(()=>null);
  if (!response) throw new Error('Нет связи с сервером.');
  if (response.status===429) throw new Error('Слишком много запросов. Повторите через минуту.');
  if (response.status===503) {
    const error = await response.json().catch(()=>null);
    if (error?.detail==='model_quota') throw new Error('Исчерпан баланс OpenAI API.');
    throw new Error('Сервис ИИ недоступен.');
  }
  if (!response.ok) throw new Error('Не удалось проверить подсказки ИИ.');
  return decode(await response.json().catch(()=>null),fields);
}
