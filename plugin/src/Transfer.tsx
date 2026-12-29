import { count } from './count';
import * as React from 'react';
import { calculate, formatMoney, parseInput, sameResult, type RequestData, type Result } from './calc';
import { fieldsFor, proposed, compare, requestFor, resolve, roles, type Field, type Role } from './roles';
import type { Frame } from './messages';
import { prepare, type ApplyPlan, type CopyState } from './plan';
import './transfer.css';

type Kind = RequestData['fee']['kind'];
type Send = (action:{type:'overview'|'clearHighlight'|'refresh'}|{type:'highlight'|'locate';layerId:string})=>void;
const options: ReadonlyArray<[Kind,string]> = [['none','Без комиссии'],['percent','Процент'],['fixed','Фикс. сумма']];
const MAX = 9000000000000;
const moneyInput = (k:number) => formatMoney(k).replace(/\s*₽$/, '');

function useServerCheck(data:RequestData|null, expected:Result|null, retry:number) {
  const [check,setCheck] = React.useState({key:'',state:'',retry:0});
  const key = JSON.stringify(data);
  React.useEffect(() => {
    if (!data || !expected) return;
    let active = true;
    const controller = new AbortController();
    const update = (state:string) => { if (active) setCheck({ key, state, retry }); };
    update('pending');
    const start = window.setTimeout(async () => {
      const timeout = window.setTimeout(() => controller.abort(), 4500);
      try {
        const response = await fetch('http://localhost:8000/preview', {
          method:'POST', headers:{'Content-Type':'application/json'}, body:key,
          signal:controller.signal, credentials:'omit', cache:'no-store', redirect:'error',
        });
        if (!response.ok) return update(response.status === 422 ? 'invalid' : 'offline');
        const reply = await response.json().catch(() => null);
        update(sameResult(reply,expected) ? 'verified' : 'mismatch');
      } catch { update('offline'); }
      finally { window.clearTimeout(timeout); }
    }, 350);
    return () => { active=false; window.clearTimeout(start); controller.abort(); };
  },[key,retry]);
  return !data ? 'idle' : check.key === key && check.retry === retry ? check.state : 'pending';
}

function Source({data,label,choose}:{data:ReturnType<typeof resolve>;label:string;choose:(v:string)=>void}) {
  if (!data.conflict) return null;
  return <label className="source">{label}
    <select value={data.source?.key ?? ''} onChange={e=>choose(e.target.value)}>
      <option value="">Выберите верное значение</option>
      {data.options.map((f,i)=><option key={f.key} value={f.key}>{i+1}. {f.frame} · {f.raw}</option>)}
    </select>
  </label>;
}

function LayerButton({f,send}:{f:Field;send:Send}) {
  const show=()=>send({type:'highlight',layerId:f.layerId});
  const clear=()=>send({type:'clearHighlight'});
  return <button className="layer" aria-label={'Показать на холсте. '+f.label+', '+f.raw}
    onMouseEnter={show} onMouseLeave={clear} onFocus={show} onBlur={clear}
    onClick={()=>send({type:'locate',layerId:f.layerId})} title="Показать на холсте">
    <bdi>{f.label}</bdi><strong>{f.raw}</strong>
  </button>;
}

function Row({f,send,preview,result,expected,change}:{
  f:Field; send:Send; preview:boolean; result:Result|null; expected:number|undefined; change:(role:Role)=>void
}) {
  const next = result ? proposed(f,result) : null;
  const after = !result ? '—'
    : result.status==='insufficient' && f.role==='remaining' ? 'Не хватает средств'
    : next===null && f.role!=='balance' && f.role!=='ignore' ? 'Нет данных'
    : next===null || next===f.kopecks ? 'Без изменений' : formatMoney(next);
  return <li className={'mapping'+(expected!==undefined?' conflict':'')}>
    <div><LayerButton f={f} send={send}/>
      {preview ? <span className="after">{after}</span>
      : <select className={f.role==='unknown'?'warning':''} aria-label={'Роль поля '+f.label+' '+f.raw+' на экране '+f.frame}
          value={f.role} onChange={e=>change(e.target.value as Role)}>
          {(Object.keys(roles) as Role[]).map(r=><option key={r} value={r}>{roles[r]}</option>)}
        </select>}
    </div>
    {expected!==undefined && <p>В исходнике ожидается {formatMoney(expected)}</p>}
  </li>;
}

type TransferProps = {
  frames: Frame[];
  send: Send;
  apply: (plan: ApplyPlan) => void;
  copy: CopyState;
  showCopies: () => void;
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

export function Transfer({frames,send,apply,copy,showCopies,resetCopy}:TransferProps) {
  const [fields,setFields]=React.useState(()=>fieldsFor(frames));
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
  const unknown=fields.filter(f=>f.role==='unknown').length;
  const invalidSource = old!==undefined && (old<=0 || old>MAX);
  const invalidBalance = balance!==null && (balance<0 || balance>MAX);
  const missing = !transfer.options.length ? 'Назначьте роль «Перевод» хотя бы одному полю.' :
    invalidSource ? 'Проверьте исходную сумму перевода.' : invalidBalance ? 'Проверьте исходный баланс.' : '';
  const inputError=amount===null || amount<=0 || amount>MAX ? 'Введите сумму от 0,01 до 90 000 000 000 ₽.' : '';
  const feeError=value===null || value>(kind==='percent'?10000:MAX)
    ? kind==='percent'?'Введите ставку от 0 до 100%.':'Введите комиссию от 0 до 90 000 000 000 ₽.' : '';
  const fee = {kind,value:value??0};
  const sourceReady=old!==undefined && !missing && !(account.conflict && !account.source);
  const conflicts = sourceReady && !feeError ? compare(fields,old!,balance,fee) : new Map<string,number>();
  const request = sourceReady && !inputError && !feeError && !unknown ? requestFor(amount!,balance,fee) : null;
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
  const ready=!!details?.total && (state==='verified' || state==='offline');
  const go=(next:typeof view)=>{
    send({type:'clearHighlight'});
    setConfirming(false);
    setView(next);
    if (scroll.current) scroll.current.scrollTop=0;
  };
  const change=(field:Field,role:Role)=>{
    setFields(all=>all.map(f=>f.key===field.key?{...f,role}:f));
    if (role==='balance'||field.role==='balance') setBalanceId('');
    if (role==='amount'||field.role==='amount') setSourceId('');
  };
  const back=()=>{
    submitted.current=false;
    resetCopy();
    go('edit');
  };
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
  if (copy.status==='success') return <section className="copy-screen centered">
    <svg className="done" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M14 24l7 7 13-14"/>
    </svg>
    <div role="status">
      <h2>Копия готова</h2>
      <p>{screens(copy.frames)} · {changes(copy.changes)}</p>
      <p>Суммы проверены. Оригиналы сохранены.</p>
    </div>
    <div className="copy-actions">
      <button className="primary" onClick={showCopies}>Показать копии</button>
      <button onClick={()=>send({type:'overview'})}>Показать оригиналы</button>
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
      <p>{screens(frames.length)} · {changes(details.total)} · {kind==='percent' ? 'Комиссия '+rate+'%' :
        kind==='fixed' ? 'Фиксированная комиссия' : 'Без комиссии'}</p>
      <Totals result={display} full hasErrorFrame={hasErrorFrame}/>
      {state==='offline' && <p className="alert">Сервер недоступен. Суммы рассчитаны локально без сверки с сервером.</p>}
      {account.conflict && <p className="alert">Для расчёта выбран баланс {formatMoney(balance!)}. В копиях все начальные балансы останутся как в исходнике.</p>}
      {conflicts.size>0 && <p className="alert">Проверьте расхождения во вкладке «До и после». Плагин меняет только суммы в рублях. Проценты в подписях сохранятся.</p>}
      <p>Плагин обновит суммы в копии и проверит результат. Исходные экраны останутся без изменений.</p>
      <div className="copy-actions">
        <button className="primary" onClick={submit}>Создать копию</button>
        <button autoFocus onClick={cancel}>Отмена</button>
      </div>
    </section>;
  }
  return <div className="transfer">
    <div className="topline">
      <span>{screens(frames.length)} · {preview && details?.total ? changes(details.total) : count(fields.length,'поле','поля','полей')}</span>
      <button onClick={()=>send({type:'overview'})}>Все экраны</button>
    </div>
    <div className="tabs" aria-label="Разделы пересчёта">
      <button aria-pressed={view==='edit'} onClick={()=>go('edit')}>Расчёт</button>
      <button aria-pressed={view==='roles'} onClick={()=>go('roles')}>Поля{unknown?' · '+unknown:''}</button>
      <button aria-pressed={preview} disabled={!display} onClick={()=>go('preview')}>До и после</button>
    </div>
    <div className="work" ref={scroll}>
      <Source data={transfer} label="Суммы перевода не совпадают" choose={setSourceId}/>
      <Source data={account} label="Балансы не совпадают" choose={setBalanceId}/>
      {missing && <p className="alert" role="alert">{missing}</p>}
      {unknown>0 && <button className="alert" onClick={()=>go('roles')}>Уточните роли полей ({unknown}) или пропустите их</button>}
      {view==='edit' && <>
        <label className="entry">Новая сумма перевода
          <span className="number"><input aria-label="Новая сумма перевода" type="text" inputMode="decimal" maxLength={24}
            value={current} placeholder="0" onChange={e=>setInput(e.target.value)} onFocus={e=>e.target.select()}/>₽</span>
        </label>
        {inputError && (input!==null || old!==undefined) && <p className="bad">{inputError}</p>}
        <div className="hint">В макете {old===undefined?'—':formatMoney(old)} · Баланс {balance===null?'не указан':formatMoney(balance)}</div>
        <div className="feeheading">Комиссия сверх суммы</div>
        <div className="switch">{options.map(([k,label])=><button key={k} aria-pressed={kind===k}
          onClick={()=>setKind(k)}>{label}</button>)}</div>
        {kind!=='none' && <label className="inline">{kind==='percent'?'Ставка':'Размер комиссии'}
          <span className="number"><input aria-label={kind==='percent'?'Ставка':'Размер комиссии'}
            inputMode="decimal" maxLength={24} placeholder="0" value={kind==='percent'?rate:fixed}
            onChange={e=>kind==='percent'?setRate(e.target.value):setFixed(e.target.value)}
            onFocus={e=>e.target.select()}/>{kind==='percent'?'%':'₽'}</span>
        </label>}
        {feeError && <p className="bad">{feeError}</p>}
      </>}
      {display && (view==='edit'||preview) && <Totals result={display} full={preview} hasErrorFrame={hasErrorFrame}/>}
      {details?.reason && display?.status!=='insufficient' && <p className="alert" role="status">{details.reason}</p>}
      {conflicts.size>0 && <button className="alert" onClick={()=>go('roles')}>
        Расхождения в исходнике по этому правилу · {conflicts.size}</button>}
      {blocked && <p className="bad" role="alert">Сервер не подтвердил расчёт. Проверьте данные и повторите запрос.</p>}
      {view!=='edit' && <>
        <p className="explain">{preview?'Слева данные макета, справа результат расчёта. Исходные слои не изменятся.'
          :'Проверьте роли, предложенные по подписям. Выберите «Пропустить» для независимых сумм.'}</p>
        {frames.map(frame=><section className="frame" key={frame.id}>
          <h3><bdi>{frame.name||'Без названия'}</bdi><small>{frame.amounts.length}</small></h3>
          <ul>{fields.filter(f=>f.frameId===frame.id).map(f=><Row key={f.key} f={f} preview={preview}
              result={display} send={send} change={role=>change(f,role)} expected={conflicts.get(f.key)}/>)}</ul>
        </section>)}
      </>}
    </div>
    <div className="flow">
      <div className="sync" role="status">{state==='verified'?'Сверено с сервером':state==='pending'?'Сверяем…':
        state==='offline'?'Локальный расчёт':blocked?'Ошибка сверки':'Проверьте данные'}
        {(state==='offline'||blocked)&&<button aria-label="Повторить сверку" onClick={()=>setRetry(x=>x+1)}>↻</button>}
      </div>
      {preview ? <button className="primary" disabled={!ready}
        onClick={()=>{send({type:'clearHighlight'});setConfirming(true);}}>К подтверждению</button>
        : view==='roles' ? <button className="primary" onClick={()=>go('edit')}>К расчёту</button>
        : unknown || missing ? <button className="primary" onClick={()=>go('roles')}>Проверить поля</button>
        : <button className="primary" disabled={!display} onClick={()=>go('preview')}>Сравнить суммы</button>}
    </div>
  </div>;
}
