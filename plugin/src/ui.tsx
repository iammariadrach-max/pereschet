import { count } from './count';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './ui.css';
import { screens, marks } from './iris';
import { formatMoney } from './calc';

import { readScan, type Scan } from './messages';
import type { ApplyPlan, CopyState } from './plan';
import { Transfer } from './Transfer';
const session = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
type Action = { type:'demo'; confirmed:true; revision:number }
  | { type:'refresh'; keepDraft?:boolean }
  | { type: 'clearHighlight' | 'overview' }
  | { type:'resultView'; target:'copies'|'originals'|'return'; revision:number }
  | { type: 'apply'; confirmed:true; requestId:number; revision:number; plan:ApplyPlan }
  | { type: 'highlight' | 'locate'; layerId: string };

function send(pluginMessage: Action) {
  window.parent.postMessage({ pluginMessage: { ...pluginMessage, session } }, '*');
}

function EmptySelection({revision}:{revision?:number}) {
  const [busy,setBusy]=React.useState(false);
  if (revision!==undefined) return (
    <section className="empty welcome iris">
      <div className="iris-preview" aria-hidden="true">
        {screens.map((screen,i)=>{
          const [background,stroke,path]=marks[i];
          return <div key={screen.name}>
            <div className="iris-screen">
              <div className="iris-brand">Ирис<span>{i+1} / 3</span></div>
              <div className="iris-amount">
                <svg width="16" height="16" viewBox="0 0 24 24" style={{background,stroke}}>
                  <path d={path}/>
                </svg>
                {formatMoney(screen.rows[0][1])}
              </div>
              <div className="iris-details"><i/><i/><i/></div>
            </div>
            {screen.name}
          </div>
        })}
      </div>
      <h2>Ирис · Перевод</h2>
      <p>Плагин добавит на страницу три экрана<br/>и найдёт связанные суммы.</p>
      <button className="primary" disabled={busy} onClick={()=>{
        setBusy(true);
        send({type:'demo',confirmed:true,revision});
      }}>{busy?'Создаём экраны…':'Создать три демо-экрана'}</button>
    </section>
  );
  return (
    <section className="empty welcome">
      <svg width="126" height="94" viewBox="0 0 126 94" aria-hidden="true">
        <g transform="rotate(-12 39 48)">
          <rect x="17" y="17" width="43" height="63" rx="9" fill="#e1d8ef" stroke="white"/>
          <path d="M26 30h18M26 37h10" stroke="#9e90ae"/>
        </g>
        <g transform="rotate(12 87 48)">
          <rect x="66" y="17" width="43" height="63" rx="9" fill="#ffd7b1" stroke="white"/>
          <path d="M76 30h24M76 37h13" stroke="#bd856b"/>
        </g>
        <rect x="39" y="8" width="48" height="68" rx="8" fill="white"/>
        <path d="M36 5h6v6h-6zM84 5h6v6h-6zM36 73h6v6h-6zM84 73h6v6h-6z" fill="white"/>
        <circle cx="63" cy="33" r="13" fill="currentColor" stroke="none"/>
        <path d="M56 30h13l-4-4" stroke="white"/>
        <path d="M70 36H57l4 4" stroke="#ffbe82"/>
        <path d="M51 55h24M51 62h11" stroke="#c1b9b8" strokeWidth="2.5"/>
        <path d="m72 56 10 32 6-13 13-4z" fill="currentColor" stroke="white" strokeWidth="2"/>
      </svg>
      <h2>Выберите экраны перевода</h2>
      <p>Выделите фреймы или одну секцию.<br />Плагин найдёт суммы в рублях.</p>
    </section>
  );
}

function App() {
  const [copy,setCopy] = React.useState<CopyState>({status:'idle'});
  const request = React.useRef<{id:number; revision:number} | null>(null);
  const nextId = React.useRef(0);
  const [scan, setScan] = React.useState<Scan | null>(null);
  const [refreshing,setRefreshing] = React.useState(false);
  const [notice,setNotice] = React.useState('');
  const currentRevision = React.useRef(0);
  React.useEffect(()=>{
    if (!refreshing && !notice) return;
    const timer=window.setTimeout(()=>{
      if (refreshing) {
        setRefreshing(false);
        setNotice('Нет ответа Figma. Повторите обновление.');
      } else setNotice('');
    },refreshing?8000:5000);
    return ()=>window.clearTimeout(timer);
  },[refreshing,notice]);
  React.useEffect(() => {
    if (scan !== null) return;
    const timer = window.setTimeout(() => setScan(current => current ?? {
      frames: [], error: 'Figma не ответила. Обновите выделение или перезапустите плагин.'
    }), 8000);
    return () => window.clearTimeout(timer);
  }, [scan]);
  function apply(plan:ApplyPlan) {
    if (request.current || scan?.revision === undefined) return;
    const id = ++nextId.current;
    request.current = {id, revision:scan.revision};
    setCopy({status:'pending'});
    send({type:'apply', confirmed:true, requestId:id, revision:scan.revision, plan});
  }
  function refresh() {
    if (request.current || refreshing) return;
    setRefreshing(true);
    setNotice('');
    // The host restores a temporary layer highlight before comparing snapshots.
    send({ type:'refresh', keepDraft:copy.status==='idle' && !!scan?.frames.some(f=>f.amounts.length) });
  }
  React.useEffect(() => {
    function receive(event: MessageEvent) {
      const next = readScan(event, session);
      if (next) {
        if (next.revision!==undefined) {
          if (next.revision<=currentRevision.current) return;
          currentRevision.current=next.revision;
        }
        setRefreshing(false);
        setNotice(next.draftRevision===undefined ? '' :
          next.draftRevision===next.revision ? 'Слои изменились. Проверьте поля заново.' : 'Настройки сохранены в панели.');
        request.current = null;
        setCopy({status:'idle'});
        setScan(next);
        return;
      }
      const msg = event.data?.pluginMessage;
      if (msg?.type==='resultView' && msg.session===session && msg.revision===currentRevision.current &&
          ['copies','originals','return'].includes(msg.target)) {
        if (msg.target==='return') setCopy({status:'idle'});
        else setCopy(prev=>prev.status==='success'?{...prev,view:msg.target}:prev);
        return;
      }
      const active = request.current;
      if (!active || msg?.type !== 'copyResult' || msg.session !== session
        || msg.requestId !== active.id || msg.revision !== active.revision) return;
      if (msg.status === 'success' && Number.isSafeInteger(msg.frames) && msg.frames > 0
        && Number.isSafeInteger(msg.changes) && msg.changes > 0) {
        setCopy({status:'success', frames:msg.frames, changes:msg.changes});
      } else {
        setCopy({status:'error',message:typeof msg.message === 'string' ? msg.message :
          'Проверьте результат на холсте и обновите выделение.'});
      }
      request.current = null;
    }
    window.addEventListener('message', receive);
    send({ type: 'refresh' });
    return () => window.removeEventListener('message', receive);
  }, []);

  return (
    <>
      <header>
        <h1>Пересчёт</h1>
        <span role="status" title={refreshing?'Обновляем выделение':'Оригиналы защищены'}
          aria-label={refreshing?'Обновляем выделение':'Оригиналы защищены'}>
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 1.5 14 4v3q0 5-6 7.5Q2 12 2 7V4zM5.5 7.5l1.7 1.7 3.4-3.4"/>
          </svg>
          {refreshing?'Обновляем…':'Только копии'}
        </span>
        <button disabled={refreshing || copy.status==='pending'} onClick={refresh} aria-label="Обновить выделение" title="Обновить выделение">
          <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M17 3v5h-5M17 8a7 7 0 1 0-.5 5" />
          </svg>
        </button>
      </header>
      {notice && <p className="notice" role="status">{notice}</p>}
      <main inert={refreshing}>
        {!scan ? <p className="empty" role="status">Ищем суммы…</p> :
          scan.error ? <section className="empty" role="alert">
            <h2>Поиск прерван</h2><p>{scan.error}</p>
            <button onClick={refresh}>Повторить поиск</button>
          </section> :
          !scan.frames.length ? <EmptySelection key={scan.revision} revision={scan.canDemo?scan.revision:undefined}/> :
          !scan.frames.some(f => f.amounts.length) ?
            <section className="empty">
              <h2>Суммы не найдены</h2>
              <p>{count(scan.frames.length,'фрейм','фрейма','фреймов')}, {count(scan.frames.reduce((n,f)=>n+f.textCount,0),'текстовый слой','текстовых слоя','текстовых слоёв')}</p>
              <p>Проверьте, что число и валюта в одном текстовом слое, например «10 000 ₽».</p>
              <button onClick={()=>send({type:'overview'})}>Все экраны</button>
            </section> :
          <Transfer key={scan.draftRevision??scan.revision} session={session} revision={scan.draftRevision??scan.revision!} frames={scan.frames} send={send} copy={copy}
            apply={apply} showResult={target=>send({type:'resultView',target,revision:currentRevision.current})}
            resetCopy={()=>setCopy({status:'idle'})} />}
      </main>

    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
