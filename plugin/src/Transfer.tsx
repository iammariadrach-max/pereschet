import { displayName } from './displayName';
import {groupedSources,changedField,differenceNote} from './review';
import {post,standalone} from './api';
import {HistoryPanel,useHistory,token} from './HistoryPanel';
import {makeCheck,restoreFields,type Check} from './history';
import { count } from './count';
import * as React from 'react';
import { calculate, formatMoney, normalizeUnitInput, parseInput, sameResult, type RequestData, type Result } from './calc';
import { fieldsFor, proposed, replacementText, compare, requestFor, resolve, roles, type Field, type Role } from './roles';
import { RoleAssistant, draftFields, suggestionNote, type Choice, type Draft } from './RoleAssistant';
import type { Frame } from './messages';
import { prepare, type ApplyPlan, type CopyState } from './plan';
import './transfer.css';
import './resultView.css';

type Kind = RequestData['fee']['kind'];
type Send = (action:{type:'overview'|'clearHighlight'|'refresh'}|{type:'highlight'|'locate';layerId:string})=>void;
const options: ReadonlyArray<[Kind,string]> = [['none','Без комиссии'],['percent','Процент'],['fixed','Фикс. сумма']];
const MAX = 9000000000000;
const moneyInput = (k:number) => formatMoney(k).replace(/\s*₽$/, '');

// A single-line input silently joins digits from separate clipboard rows.
function rejectMultipleRows(e:React.ClipboardEvent<HTMLInputElement>) {
  if (/[\r\n]/.test(e.clipboardData.getData('text/plain').trim())) e.preventDefault();
}

function useServerCheck(data:RequestData|null, expected:Result|null, retry:number) {
  const [check,setCheck] = React.useState({key:'',state:'',retry:0});
  const key = JSON.stringify(data);
  React.useEffect(() => {
    if (standalone || !data || !expected) return;
    let active = true;
    const controller = new AbortController();
    const update = (state:string) => { if (active) setCheck({ key, state, retry }); };
    update('pending');
    const start = window.setTimeout(async () => {
      try {
        const response=await post('preview',key,controller.signal);
        if (!response.ok) return update(response.status === 422 ? 'invalid' : 'offline');
        update(sameResult(response.data,expected) ? 'verified' : 'mismatch');
      } catch { update('offline'); }
    }, 350);
    return () => { active=false; window.clearTimeout(start); controller.abort(); };
  },[key,retry]);
  return !data ? 'idle' : standalone ? 'offline' : check.key === key && check.retry === retry ? check.state : 'pending';
}

function Source({data,label,choose}:{data:ReturnType<typeof resolve>;label:string;choose:(v:string)=>void}) {
  if (!data.conflict) return null;
  return <label className="source">{label}
    <small>{data.options[0]?.role==='balance'?'Выберите баланс для расчёта. В копии он не изменится.':'На экранах разные суммы. Новую укажите в «Расчёте».'}</small>
    <select value={data.source?.key ?? ''} onChange={e=>choose(e.target.value)}>
      <option value="">Выберите верное значение</option>
      {groupedSources(data.options,data.source?.key).map(f=><option key={f.key} value={f.key}>{f.label}</option>)}
    </select>
  </label>;
}

function LayerButton({f,send}:{f:Field;send:Send}) {
  const show=()=>send({type:'highlight',layerId:f.layerId});
  const clear=()=>send({type:'clearHighlight'});
  return <button className="layer" aria-label={'Показать на холсте. '+displayName(f.label)+', '+f.raw}
    onMouseEnter={show} onMouseLeave={clear} onFocus={show} onBlur={clear}
    onClick={()=>send({type:'locate',layerId:f.layerId})} title="Показать на холсте">
    <bdi>{displayName(f.label)}</bdi><strong>{f.raw}</strong>
  </button>;
}

function Row({f,send,preview,result,expected,change,note}:{
  note?:string;
  f:Field; send:Send; preview:boolean; result:Result|null; expected:number|undefined; change:(role:Role)=>void
}) {
  const next = result ? proposed(f,result) : null;
  const after = !result ? '—'
    : result.status==='insufficient' && f.role==='remaining' ? 'Не хватает средств'
    : next===null && f.role!=='balance' && f.role!=='ignore' ? 'Нет данных'
    : next===null || next===f.kopecks ? 'Без изменений' : replacementText(f,next);
  return <li className={'mapping'+(expected!==undefined?' conflict':'')}>
    <div><LayerButton f={f} send={send}/>
      {preview ? <span className="after" data-changed={next!==null && next!==f.kopecks}>{after}</span>
      : <select className={f.role==='unknown'?'warning':''} aria-label={'Роль поля '+displayName(f.label)+' '+f.raw+' на экране '+displayName(f.frame)}
          value={f.role} onChange={e=>change(e.target.value as Role)}>
          {(Object.keys(roles) as Role[]).map(r=><option key={r} value={r}>{roles[r]}</option>)}
        </select>}
    </div>
    {note && <p className="role-note">{note}</p>}
    {expected!==undefined && <p>Для исходной суммы по выбранным условиям — {formatMoney(expected)}</p>}
  </li>;
}

type TransferProps = {
  session:string; revision:number;
  frames: Frame[];
  send: Send;
  apply: (plan: ApplyPlan) => void;
  copy: CopyState;
  showResult: (target:'copies'|'originals'|'return') => void;
  resetCopy: () => void;
};

const screens = (n:number) => count(n,'экран','экрана','экранов');
const changes = (n:number) => count(n,'изменение','изменения','изменений');

function review(frames:Frame[], plan:ApplyPlan) {
  try {
    return { total: prepare(frames,plan).length, reason: '' };
  } catch (error) {
    return { total: 0, reason: error instanceof Error ? error.message : 'Проверьте поля и повторите расчёт.' };
  }
}

function Totals({result,full,hasErrorFrame}:{result:Result;full:boolean;hasErrorFrame:boolean}) {
  return <section className="totals" aria-live="polite">
    {full && <div>Получателю<strong>{formatMoney(result.amount)}</strong></div>}
    <div>Комиссия<strong>{formatMoney(result.fee)}</strong></div>
    <div className="debit">К списанию<strong>{formatMoney(result.debit)}</strong></div>
    {result.status==='insufficient' ? <>
      <div className="danger" role="alert">Не хватает {formatMoney(result.shortfall!)}</div>
      <p>Уменьшите сумму или комиссию.{!hasErrorFrame && ' Для сценария ошибки добавьте экран «Недостаточно средств».'}</p>
    </> : result.remaining===null ? <p>Баланс неизвестен. Средства не проверены.</p>
      : <div>Остаток<strong>{formatMoney(result.remaining)}</strong></div>}
  </section>;
}

export function Transfer({session,revision,frames,send,apply,copy,showResult,resetCopy}:TransferProps) {
  const history=useHistory(session,revision);
  const [showHistory,setShowHistory]=React.useState(false);
  const [restored,setRestored]=React.useState(false);
  const saved=React.useRef(false);
  const [reviewed,setReviewed]=React.useState(false);
  const [autoStart,setAutoStart]=React.useState(false);
  const [onlyChanges,setOnlyChanges]=React.useState(false);
  const [defaultRate,setDefaultRate]=React.useState(true);
  const [jump,setJump]=React.useState<'unknown'|'difference'|null>(null);
  const [fields,setFields]=React.useState<Choice[]>(()=>fieldsFor(frames));
  const [draft,setDraft]=React.useState<Draft|null>(null);
  const visibleFields=draft ? draftFields(fields,draft) : fields;
  const [sourceId,setSourceId]=React.useState('');
  const [balanceId,setBalanceId]=React.useState('');
  const [input,setInput]=React.useState<string|null>(null);
  const [kind,setKind]=React.useState<Kind>('percent');
  const [rate,setRate]=React.useState('1');
  const [fixed,setFixed]=React.useState('');
  const [view,setView]=React.useState<'edit'|'roles'|'preview'>('edit');
  const [confirming,setConfirming]=React.useState(false);
  const submitted=React.useRef(false);
  const [retry,setRetry]=React.useState(0);
  const scroll = React.useRef<HTMLDivElement>(null);
  const transfer=resolve(fields,'amount',sourceId);
  const account=resolve(fields,'balance',balanceId);
  const old = transfer.source?.kopecks;
  const balance=account.source?.kopecks ?? null;
  const current = input ?? (old!==undefined ? moneyInput(old) : '');
  const amount=parseInput(current);
  const value=kind==='none'?0:parseInput(kind==='percent'?rate:fixed);
  const unknown=visibleFields.filter(f=>f.role==='unknown').length;
  const invalidSource = old!==undefined && (old<=0 || old>MAX);
  const invalidBalance = balance!==null && (balance<0 || balance>MAX);
  const missing = !transfer.options.length ? 'Назначьте роль «Перевод» хотя бы одному полю.' :
    invalidSource ? 'Проверьте исходную сумму перевода.' : invalidBalance ? 'Проверьте исходный баланс.' : '';
  const inputError=current.includes('%') ? 'Введите сумму в рублях. Процент указывается в поле «Ставка».' :
    amount===null || amount<=0 || amount>MAX ? 'Введите сумму от 0,01 до 90 000 000 000 ₽.' : '';
  const feeError=kind==='fixed' && fixed.includes('%') ? 'Для комиссии в процентах выберите «Процент».' :
    kind==='percent' && rate.includes('₽') ? 'Для комиссии в рублях выберите «Фикс. сумма».' :
    value===null || value>(kind==='percent'?10000:MAX)
    ? kind==='percent'?'Введите ставку от 0 до 100%.':'Введите комиссию от 0 до 90 000 000 000 ₽.' : '';
  const fee = {kind,value:value??0};
  const sourceReady=old!==undefined && !missing && !(account.conflict && !account.source);
  const conflicts = sourceReady && !feeError ? compare(fields,old!,balance,fee) : new Map<string,number>();
  const request = !draft && sourceReady && !inputError && !feeError && !unknown ? requestFor(amount!,balance,fee) : null;
  const result=request ? calculate(request) : null;
  const state=useServerCheck(request,result,retry);
  const blocked=state==='invalid'||state==='mismatch';
  const display=blocked ? null : result;
  const preview=view==='preview';
  const hasErrorFrame=fields.some(f=>f.role==='shortfall') ||
    frames.some(f=>/недостаточно средств|не хватает|нехватка/i.test(f.name));
  const plan:ApplyPlan|null = preview && request && display ? {
    request, fields:fields.map(({key,role})=>({key,role})), sourceId, balanceId,
  } : null;
  const details=plan && review(frames,plan);
  const changedFilter=!!details?.total && display?.status!=='insufficient';
  const ready=!!details?.total && (state==='verified' || state==='offline');
  React.useEffect(()=>{
    if (!preview) { saved.current=false; return; }
    if (saved.current || !request || !transfer.source || !history.context ||
        (state!=='verified' && state!=='offline')) return;
    saved.current=true;
    void history.save(makeCheck(history.context.snapshot,token(),fields,transfer.source.key,account.source?.key,request));
  },[preview,state,history.context]);
  const ruleLabel=kind==='percent'?'ставка '+rate+'%':kind==='fixed'?'комиссия '+formatMoney(value??0):'без комиссии';
  const needRoles=!!unknown;
  const startAI=()=>{go('roles');setAutoStart(true);};
  React.useLayoutEffect(()=>{
    if(!jump || !scroll.current) return;
    const target=scroll.current.querySelector<HTMLElement>(jump==='unknown'?'select.warning':'.conflict select');
    target?.scrollIntoView({block:'center'});
    target?.focus({preventScroll:true});
    setJump(null);
  },[jump,view]);
  const go=(next:typeof view)=>{
    send({type:'clearHighlight'});
    setConfirming(false);
    setAutoStart(false);
    setOnlyChanges(false);
    setView(next);
    if (scroll.current) scroll.current.scrollTop=0;
  };
  const resetSource=(field:Field,role:Role)=>{
    if (role==='balance'||field.role==='balance') setBalanceId('');
    if (role==='amount'||field.role==='amount') setSourceId('');
  };
  const change=(field:Field,role:Role)=>{
    if (draft) {
      setDraft({...draft,edits:new Map(draft.edits).set(field.key,role)});
      return;
    }
    setFields(all=>all.map(f=>f.key===field.key?{...f,role,manual:role!=='unknown',restored:false}:f));
    resetSource(field,role);
  };
  const accept=()=>{
    if (!draft || unknown) return;
    fields.forEach((f,i)=>{
      if (f.role!==visibleFields[i].role) resetSource(f,visibleFields[i].role);
    });
    setReviewed(true);
    setFields(visibleFields);
    setDraft(null);
    go('edit');
  };
  const back=()=>{
    submitted.current=false;
    resetCopy();
    go('edit');
  };
  // The compact viewer can return directly to the form without going through back().
  React.useEffect(()=>{
    if (copy.status==='success') {
      submitted.current=false;
      setConfirming(false);
      setView('edit');
      setOnlyChanges(false);
    }
  },[copy.status]);
  const restoreAttempt=React.useRef(0);
  const restoreCheck=async(entry:Check)=>{
    const attempt=++restoreAttempt.current;
    if (!history.context) return;
    const data=restoreFields(entry,history.context.snapshot,fields);
    if (!data || !await history.fresh() || attempt!==restoreAttempt.current) return;
    setFields(data.fields);
    setSourceId(data.sourceId);
    setBalanceId(data.balanceId);
    setInput(moneyInput(entry.request.amount));
    const rule=entry.request.fee;
    setKind(rule.kind);
    setDefaultRate(false);
    setRate(rule.kind==='percent'?moneyInput(rule.value):'1');
    setFixed(rule.kind==='fixed'?moneyInput(rule.value):'');
    setRetry(x=>x+1);
    setRestored(true);
    setShowHistory(false);
    go('edit');
  };
  const openHistory=()=>{send({type:'clearHighlight'});setShowHistory(true);};
  if (showHistory) return <HistoryPanel history={history} fields={fields} onRestore={restoreCheck}
    back={()=>{restoreAttempt.current++;setShowHistory(false);}} refresh={()=>send({type:'refresh'})}/>;
  if (copy.status==='pending') return <section className="copy-screen centered" role="status">
    <span className="spinner" aria-hidden="true"/>
    <h2>Создаём копию</h2>
    <p>Проверяем слои, шрифты и новые суммы.</p>
  </section>;
  if (copy.status==='error') return <section className="copy-screen centered">
    <div role="alert">
      <h2>Не удалось создать копию</h2>
      <p>{copy.message}</p>
    </div>
    <div className="copy-actions">
      <button className="primary" onClick={()=>send({type:'refresh'})}>Обновить выделение</button>
      <button onClick={back}>К расчёту</button>
    </div>
  </section>;
  if (copy.status==='success' && copy.view) return <section className="inspect-result" aria-label="Просмотр на холсте">
    <strong role="status">{copy.view==='copies'?'Выделены копии':'Выделены оригиналы'} ({screens(copy.frames)})</strong>
    <div>
      <button aria-pressed={copy.view==='copies'} onClick={()=>showResult('copies')}>Копии</button>
      <button aria-pressed={copy.view==='originals'} onClick={()=>showResult('originals')}>Оригиналы</button>
      <button onClick={()=>showResult('return')}>К расчёту ↗</button>
    </div>
  </section>;
  if (copy.status==='success') return <section className="copy-screen centered">
    <svg className="done" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M14 24l7 7 13-14"/>
    </svg>
    <div role="status">
      <h2>Копия готова</h2>
      <p>{screens(copy.frames)}, {changes(copy.changes)}</p>
      <p>Суммы проверены. Оригиналы сохранены.</p>
    </div>
    <div className="copy-actions">
      <button className="primary" onClick={()=>showResult('copies')}>Показать копии</button>
      <button onClick={()=>showResult('originals')}>Показать оригиналы</button>
      <button className="quiet" onClick={back}>К расчёту</button>
    </div>
  </section>;
  if (confirming && plan && details && display && ready) {
    const submit=()=>{
      if (submitted.current) return;
      submitted.current=true;
      apply(plan);
    };
    const cancel=()=>setConfirming(false);
    return <section className="copy-screen" aria-labelledby="confirm-title"
        onKeyDown={e=>{ if (e.key==='Escape') cancel(); }}>
      <h2 id="confirm-title">Создать копию экранов?</h2>
      <p>{screens(frames.length)}, {changes(details.total)}. {kind==='percent' ? 'Комиссия '+rate+'%' :
        kind==='fixed' ? 'Фиксированная комиссия' : 'Без комиссии'}</p>
      <Totals result={display} full hasErrorFrame={hasErrorFrame}/>
      {!standalone && state==='offline' && <p className="local-info">Суммы рассчитаны на устройстве. Копию можно создать без сверки с сервером.</p>}
      {account.conflict && <p className="alert">Для расчёта выбран баланс {formatMoney(balance!)}. В копиях все начальные балансы останутся как в исходнике.</p>}
      {conflicts.size>0 && <p className="alert">Есть отличия от расчёта по выбранным условиям. Проверьте их в «До и после». Проценты в подписях останутся прежними.</p>}
      <p>Плагин обновит суммы в копии и проверит результат. Исходные экраны останутся без изменений.</p>
      <div className="copy-actions">
        <button className="primary" onClick={submit}>Создать копию</button>
        <button autoFocus onClick={cancel}>Отмена</button>
      </div>
    </section>;
  }
  return <div className="transfer">
    <div className="topline">
      <span className="scope"><span>{screens(frames.length)}</span>
        <span>{preview && details?.total ? changes(details.total) : count(fields.length,'поле','поля','полей')}</span></span>
      <button disabled={!!draft} onClick={openHistory}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 7a6 6 0 1 1 1.2 4.7M2 3.5V7h3.5M8 5v3l2 1.5"/></svg>
        История
      </button>
      <button onClick={()=>send({type:'overview'})}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2H2v3m9-3h3v3M5 14H2v-3m9 3h3v-3"/></svg>
        Все экраны
      </button>
    </div>
    <div className="tabs" aria-label="Разделы пересчёта">
      <button aria-pressed={view==='edit'} disabled={!!draft} onClick={()=>go('edit')}>Расчёт</button>
      <button aria-pressed={view==='roles'} onClick={()=>go('roles')}>Поля{unknown>0 && <span className="pending-count">{unknown}</span>}</button>
      <button aria-pressed={preview} disabled={!display} onClick={()=>go('preview')}>До и после</button>
    </div>
    <div className="work" ref={scroll}>
      {history.warning && <button className="alert" onClick={openHistory}>{history.warning}</button>}
      {preview && !history.warning && <div className="save-state">
        <span role="status">{history.saving || state==='pending' || !history.context ? 'Сохраняем расчёт…' :
          blocked ? 'Проверка не сохранена' : history.rows[0]?.pending ? 'Сохранено в Figma' : 'Расчёт сохранён'}</span>
        <button className="history-info" onClick={openHistory}>Открыть историю →</button>
      </div>}
      {view==='edit' && restored && <p className="explain" role="status">Настройки восстановлены. Проверьте сумму и роли.</p>}
      {view==='edit' && needRoles && <section className="guide">
        <strong>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 3c0 3.5-2 5.5-5.5 5.5C4.5 8.5 6.5 11 6.5 14 6.5 11 9 8.5 12 8.5 9 8.5 6.5 6.5 6.5 3ZM12.5 1v4m-2-2h4"/></svg>
          Уточните {count(unknown,'поле','поля','полей')}
        </strong>
      </section>}
      {draft ? <section className="assistant" role="status">
        <strong>Проверьте роли</strong><span>{visibleFields.length-unknown} из {visibleFields.length}</span>
        {unknown>0 && <p>Осталось уточнить {count(unknown,'поле','поля','полей')}</p>}
      </section> : <>
      {view==='roles' && <RoleAssistant autoStart={autoStart} fields={fields} review={next=>{setDraft(next);go('roles');}}/>}
      <Source data={transfer} label="Выберите исходную сумму перевода" choose={v=>{setSourceId(v);if(preview)go('edit');}}/>
      <Source data={account} label="Выберите исходный баланс" choose={v=>{setBalanceId(v);if(preview)go('edit');}}/>
      {missing && (!unknown || view==='roles') && <p className="alert" role="alert">{missing}</p>}
      {view==='edit' && <>
        <div className="amount-card">
          <label className="entry">Новая сумма перевода
            <span className="number" style={{fontSize:current.length>13?22:current.length>10?28:34}}>
              <input aria-label="Новая сумма перевода" type="text" inputMode="decimal"
                style={{width:(Math.min(current.length,20)+0.3)+'ch'}}
                value={current} placeholder="0" onPaste={rejectMultipleRows} onChange={e=>setInput(normalizeUnitInput(e.target.value,'₽'))}
                onFocus={e=>e.target.select()}/>
              ₽
              <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m3 17 1-4L14.2 2.8a2.1 2.1 0 0 1 3 3L7 16zM12.5 4.5l3 3"/>
              </svg>
            </span>
          </label>
          {inputError && (input!==null || old!==undefined) && <p className="bad" role="alert">{inputError}</p>}
          <div className="hint">
            <span>В макете {old===undefined?'—':formatMoney(old)}</span>
            <span>Баланс {account.conflict && !account.source?'выберите источник':balance===null?(unknown?'не определён':'не указан'):formatMoney(balance)}</span>
          </div>
        </div>
        <div className="feeheading"><div id="fee-title">Комиссия сверх суммы</div>{kind==='percent' && defaultRate && <span>1% по умолчанию</span>}</div>
        <div className="switch" role="group" aria-labelledby="fee-title">{options.map(([k,label])=><button key={k} aria-pressed={kind===k}
          onClick={()=>setKind(k)}>{label}</button>)}</div>
        {kind!=='none' && <label className="inline">{kind==='percent'?'Ставка':'Размер комиссии'}
          <span className="number"><input aria-label={kind==='percent'?'Ставка':'Размер комиссии'}
            inputMode="decimal" placeholder="0" value={kind==='percent'?rate:fixed} onPaste={rejectMultipleRows}
            onChange={e=>{
              if(kind==='percent'){setRate(normalizeUnitInput(e.target.value,'%'));setDefaultRate(false);}
              else setFixed(normalizeUnitInput(e.target.value,'₽'));
            }}
            onFocus={e=>e.target.select()}/>{kind==='percent'?'%':'₽'}</span>
        </label>}
        {feeError && <p className="bad" role="alert">{feeError}</p>}
      </>}
      {display && (view==='edit'||preview) && <Totals result={display} full={preview} hasErrorFrame={hasErrorFrame}/>}
      {details?.reason && display?.status!=='insufficient' && <p className="alert" role="status">{details.reason}</p>}
      {!!conflicts.size && !unknown && <div className="difference">
        {differenceNote(fields,conflicts,old!,ruleLabel)}
        <button onClick={()=>{go('roles');setJump('difference');}}>Показать отличия ({conflicts.size})</button>
      </div>}
      {blocked && <p className="bad" role="alert">Сервер не подтвердил расчёт. Проверьте данные и повторите запрос.</p>}
      {view==='edit' && <div className="edit-tools">
        {!needRoles && !reviewed && !restored && fields.some(f=>!f.manual) &&
          <button className="history-info" onClick={startAI}>Проверить роли с ИИ →</button>}
        {!restored && history.rows.length>0 && <button className="history-info" onClick={openHistory}>
          {history.rows.some(r=>r.entry.snapshot===history.context?.snapshot)?'Восстановить из истории →':'Посмотреть прошлые расчёты →'}
        </button>}
      </div>}
      </>}
      {view!=='edit' && <>
        {!draft && <p className="explain">{preview?'Слева данные макета, справа результат расчёта. Исходные слои не изменятся.'
          :'Проверьте роли. Выберите «Пропустить» для независимых сумм.'}</p>}
        {preview && display && display.status!=='insufficient' && !!details?.total &&
          <label className="filter"><input type="checkbox" checked={onlyChanges}
            onChange={e=>setOnlyChanges(e.target.checked)}/>Только изменения ({details.total})</label>}
        {frames.map(frame=>{
          const rows=visibleFields.filter(f=>f.frameId===frame.id &&
            (!preview || !onlyChanges || !display || !changedFilter || changedField(f,display)));
          if(!rows.length) return null;
          return <section className="frame" key={frame.id}>
          <h3><bdi>{displayName(frame.name)||'Без названия'}</bdi><small>{rows.length}</small></h3>
          <ul>{rows.map(f=><Row key={f.key} f={f} preview={preview}
              note={draft?suggestionNote(f,visibleFields,draft):!preview && f.restored?'Из истории':undefined}
              result={display} send={send} change={role=>change(f,role)} expected={draft?undefined:conflicts.get(f.key)}/>)}</ul>
        </section>;})}
      </>}
    </div>
    <div className="flow">
      {draft ? <>
        <button onClick={()=>{setDraft(null);go('roles');}}>Отмена</button>
        {unknown?<button className="primary" onClick={()=>setJump('unknown')}>К уточнению ({unknown})</button>
          :<button className="primary" onClick={accept}>Принять роли</button>}
      </> : view==='edit' && needRoles ? <>
        <button className="manual" onClick={()=>{go('roles');if(unknown)setJump('unknown');}}>Назначить вручную</button>
        <button className="primary" onClick={startAI}>Предложить роли с ИИ</button>
      </> : view==='roles' && !!unknown ? <>
        <button onClick={()=>go('edit')}>К расчёту</button>
        <button className="primary" onClick={()=>setJump('unknown')}>К уточнению ({unknown})</button>
      </> : <>
      <div className="sync"  role="status">{state==='verified'?'Сверено с сервером':state==='pending'?'Сверяем…':
        state==='offline'?'Локальный расчёт':blocked?'Ошибка сверки':'Проверьте данные'}
        {!standalone && (state==='offline'||blocked)&&<button aria-label="Повторить сверку" onClick={()=>setRetry(x=>x+1)}>↻</button>}
      </div>
      {preview && display?.status==='insufficient' ? <button className="primary" onClick={()=>go('edit')}>Изменить сумму</button>
        : preview ? <button className="primary" disabled={!ready}
        onClick={()=>{send({type:'clearHighlight'});setConfirming(true);}}>Проверить итог</button>
        : view==='roles' ? <button className="primary" onClick={()=>go('edit')}>К расчёту</button>
        : unknown || missing ? <button className="primary" onClick={()=>go('roles')}>Проверить поля</button>
        : <button className="primary" disabled={!display} onClick={()=>go('preview')}>Сравнить суммы</button>}
      </>}
    </div>
  </div>;
}
