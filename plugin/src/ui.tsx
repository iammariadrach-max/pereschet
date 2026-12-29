import { count } from './count';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './ui.css';

import { readScan, type Scan } from './messages';
import { Transfer } from './Transfer';
const session = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
type Action = { type: 'refresh' | 'clearHighlight' | 'overview' }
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
  const [scan, setScan] = React.useState<Scan | null>(null);
  React.useEffect(() => {
    if (scan !== null) return;
    const timer = window.setTimeout(() => setScan(current => current ?? {
      frames: [], error: 'Figma не ответила. Обновите выделение или перезапустите плагин.'
    }), 8000);
    return () => window.clearTimeout(timer);
  }, [scan]);
  function refresh() {
    setScan(null);
    send({ type: 'clearHighlight' });
    send({ type: 'refresh' });
  }
  React.useEffect(() => {
    function receive(event: MessageEvent) {
      const next = readScan(event, session);
      if (next) setScan(next);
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
        <span>Только чтение</span>
        <button onClick={refresh} aria-label="Обновить выделение" title="Обновить выделение">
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
          <Transfer key={JSON.stringify(scan.frames)} frames={scan.frames} send={send} />}
      </main>

    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
