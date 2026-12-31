import { displayName } from './displayName';
import * as React from 'react';
import { suggestRoles, type Suggestion } from './ai';
import { roles, type Field, type Role } from './roles';

export type Choice = Field & { manual?: boolean; restored?:boolean };
export type Draft = {
  suggestions: Map<string, Suggestion>;
  edits: Map<string, Role>;
};

export function draftFields(fields:Choice[], draft:Draft):Choice[] {
  return fields.map(field => {
    const edit = draft.edits.get(field.key);
    if (edit) return {...field,role:edit,manual:true,restored:false};
    if (field.manual) return field;
    const hint = draft.suggestions.get(field.key);
    return {...field,role:!hint || hint.doubt ? 'unknown' : hint.role};
  });
}

export function suggestionNote(field:Choice, fields:Choice[], draft:Draft) {
  if (field.restored) return 'Из истории';
  if (field.manual && field.role!=='unknown') return 'Выбрано вручную';
  const hint = draft.suggestions.get(field.key);
  if (!hint || hint.role==='unknown') return 'ИИ не смог определить роль';
  const parts:string[] = [];
  if (hint.source==='model') parts.push('Подсказка RuBERT');
  if (hint.source==='context') parts.push('По контексту');
  if (hint.doubt) parts.push('Возможно, «'+roles[hint.role]+'»');
  const links:string[] = [];
  for (const key of hint.dependsOn) {
    const item = fields.find(f=>f.key===key);
    if (!item || item.role!==draft.suggestions.get(key)?.role) return parts.join('. ');
    links.push('«'+displayName(item.label)+'» ('+displayName(item.frame)+')');
  }
  if (links.length) parts.push('Связано с '+links.join(', '));
  return parts.join('. ');
}

// Mounted only in the fields tab. A new scan remounts Transfer with a new key.
export function RoleAssistant({fields,review,autoStart=false}:{fields:Choice[];autoStart?:boolean;review:(draft:Draft)=>void}) {
  const request = React.useRef<AbortController|null>(null);
  const [pending,setPending] = React.useState(false);
  const [error,setError] = React.useState('');
  function abort() {
    request.current?.abort();
    request.current=null;
  }
  React.useLayoutEffect(()=>abort,[]);
  async function run() {
    if (request.current) return;
    const controller = new AbortController();
    request.current=controller;
    setError('');
    setPending(true);
    const timer=window.setTimeout(()=>{
      if (request.current!==controller) return;
      abort();
      setError('ИИ не ответил за 30 секунд.');
      setPending(false);
    },30000);
    try {
      const results=await suggestRoles(fields,controller.signal);
      if (!controller.signal.aborted) {
        review({suggestions:new Map(results.map(item=>[item.key,item])), edits:new Map()});
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Не удалось проверить роли на устройстве.');
      }
    } finally {
      window.clearTimeout(timer);
      if (request.current===controller) {
        request.current=null;
        setPending(false);
      }
    }
  }
  React.useEffect(()=>{ if(autoStart) void run(); },[]);
  const protectedCount=fields.filter(f=>f.manual).length;
  if(protectedCount===fields.length) return <p className="explain">Роли закреплены. Чтобы проверить поле с ИИ, выберите для него «Уточнить».</p>;
  return <section className="assistant"  aria-live="polite">
    {pending ? <>
      <div className="waiting"><span className="spinner" aria-hidden="true"/>ИИ определяет роли…</div>
      <button onClick={()=>{abort();setPending(false);}}>Отмена</button>
    </> : <>
      <p>{error ? error+' Выберите роли вручную.' :
        protectedCount?'ИИ проверит только незакреплённые поля.':'Проверка на устройстве. Суммы останутся в макете.'}</p>
      <button onClick={run}>{error?'Повторить':'Предложить роли с ИИ'}</button>
    </>}
  </section>;
}
