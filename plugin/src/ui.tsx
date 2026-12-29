import { count } from './count';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './ui.css';

import { readScan, type Scan } from './messages';
import type { ApplyPlan, CopyState } from './plan';
import { Transfer } from './Transfer';
const session = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
type Action = { type: 'refresh' | 'clearHighlight' | 'overview' | 'showCopies' }
  | { type: 'apply'; confirmed:true; requestId:number; revision:number; plan:ApplyPlan }
  | { type: 'highlight' | 'locate'; layerId: string };

function send(pluginMessage: Action) {
  window.parent.postMessage({ pluginMessage: { ...pluginMessage, session } }, '*');
}

function EmptySelection() {
  return (
    <section className="empty">
      <svg width="96" height="82" viewBox="0 0 96 82" aria-hidden="true">
        <rect x="11" y="12" width="44" height="54" rx="6" fill="#f3f4f7" stroke="#d8dce2" />
        <path d="M20 24h18M20 32h10" stroke="#b3bac5" />
        <rect x="36" y="5" width="44" height="54" fill="white" stroke="#ed1435" />
        <path stroke="#ed1435" fill="white" d="M33 2h6v6h-6zM77 2h6v6h-6zM33 56h6v6h-6zM77 56h6v6h-6z" />
        <path d="M46 18h15M46 27h24M46 35h18" stroke="#c4c9d2" />
        <path d="m60 45 8 26 5-10 11-2z" fill="#21242b" stroke="white" strokeWidth="2" />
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
    if (request.current) return;
    setScan(null);
    send({ type: 'clearHighlight' });
    send({ type: 'refresh' });
  }
  React.useEffect(() => {
    function receive(event: MessageEvent) {
      const next = readScan(event, session);
      if (next) {
        request.current = null;
        setCopy({status:'idle'});
        setScan(next);
        return;
      }
      const msg = event.data?.pluginMessage;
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
        <svg className="logo" viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
          <path d="M7 12h17l-5-5M25 20H8l5 5" />
        </svg>
        <h1>Пересчёт</h1>
        <span>Оригиналы защищены</span>
        <button disabled={copy.status==='pending'} onClick={refresh} aria-label="Обновить выделение" title="Обновить выделение">
          <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M17 3v5h-5M17 8a7 7 0 1 0-.5 5" />
          </svg>
        </button>
      </header>
      <main>
        {!scan ? <p className="empty" role="status">Ищем суммы…</p> :
          scan.error ? <section className="empty" role="alert">
            <h2>Поиск прерван</h2><p>{scan.error}</p>
            <button onClick={refresh}>Повторить поиск</button>
          </section> :
          !scan.frames.length ? <EmptySelection /> :
          !scan.frames.some(f => f.amounts.length) ?
            <section className="empty">
              <h2>Суммы не найдены</h2>
              <p>{count(scan.frames.length,'фрейм','фрейма','фреймов')} · {count(scan.frames.reduce((n,f)=>n+f.textCount,0),'текстовый слой','текстовых слоя','текстовых слоёв')}</p>
              <p>Проверьте, что число и валюта в одном текстовом слое, например «10 000 ₽».</p>
              <button onClick={()=>send({type:'overview'})}>Все экраны</button>
            </section> :
          <Transfer key={scan.revision} frames={scan.frames} send={send} copy={copy}
            apply={apply} showCopies={()=>send({type:'showCopies'})}
            resetCopy={()=>setCopy({status:'idle'})} />}
      </main>

    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
