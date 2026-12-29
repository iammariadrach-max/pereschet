import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './ui.css';

import { readScan, type Scan, type Amount, type Frame } from './messages';
const session = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
type Action = { type: 'refresh' | 'clearHighlight' | 'overview' }
  | { type: 'highlight' | 'locate'; layerId: string };

function send(pluginMessage: Action) {
  window.parent.postMessage({ pluginMessage: { ...pluginMessage, session } }, '*');
}

const plural = new Intl.PluralRules('ru');
function count(n: number, one: string, few: string, many: string) {
  const form = plural.select(n);
  return n + ' ' + (form === 'one' ? one : form === 'few' ? few : many);
}

function ServerStatus() {
  const [connection, setConnection] = React.useState<'checking' | 'online' | 'offline'>('checking');
  const [attempt, retry] = React.useReducer((i: number) => i + 1, 0);

  React.useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    async function check() {
      try {
        const response = await fetch('http://localhost:8000/health', {
          signal: controller.signal, credentials: 'omit', cache: 'no-store',
        });
        const ok = response.ok && (await response.json())?.status === 'ok';
        if (active) setConnection(ok ? 'online' : 'offline');
      } catch {
        if (active) setConnection('offline');
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void check();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  return (
    <footer>
      <span className={connection} role="status">
        {connection === 'checking' ? 'Проверяем сервер…' :
          connection === 'online' ? 'Сервер подключён' : 'Поиск работает без сервера'}
      </span>
      {connection === 'offline' &&
        <button onClick={() => { setConnection('checking'); retry(); }}
          aria-label="Повторить подключение к серверу">Повторить</button>}
    </footer>
  );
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

function AmountRow({ amount }: { amount: Amount }) {
  const { layerId, raw } = amount;
  const label = amount.label.trim() || 'Сумма';
  const show = () => send({ type: 'highlight', layerId });
  const hide = () => send({ type: 'clearHighlight' });
  return (
    <li>
      <button className="amount" title={label + ' · ' + raw + ' — показать на холсте'}
        aria-label={'Показать на холсте. ' + label + ', ' + raw}
        onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}
        onClick={() => send({ type: 'locate', layerId })}>
        <bdi>{label}</bdi>
        <strong dir="ltr">{raw}</strong>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="5" />
          <path d="M8 1v3m0 8v3M1 8h3m8 0h3" />
        </svg>
      </button>
    </li>
  );
}

function Results({ frames }: { frames: Frame[] }) {
  const total = frames.reduce((sum, frame) => sum + frame.amounts.length, 0);
  const layers = frames.reduce((sum, frame) => sum + frame.textCount, 0);
  return (
    <>
      <section className="summary" aria-live="polite">
        <div>
          <h2>{total ? count(total, 'сумма', 'суммы', 'сумм') : 'Суммы не найдены'}</h2>
          <button onClick={() => send({ type: 'overview' })} title="Показать все выбранные фреймы">
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" />
            </svg>
            Все экраны
          </button>
        </div>
        <p>{count(frames.length, 'фрейм', 'фрейма', 'фреймов')} · {count(layers,
          'текстовый слой', 'текстовых слоя', 'текстовых слоёв')}</p>
        {!total && <p className="tip">{layers
          ? 'Выберите фреймы, где сумма и валюта в одном слое, например «10 000 ₽».'
          : 'Выберите фреймы с текстом. На картинках поиск не работает.'}</p>}
      </section>
      <div className="results" role="region" aria-label="Суммы по фреймам" tabIndex={0}>
        {frames.map(frame => (
          <section className="frame" key={frame.id}>
            <h3>
              <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 1v14m8-14v14M1 4h14M1 12h14" />
              </svg>
              <bdi title={frame.name}>{frame.name || 'Без названия'}</bdi>
              <small>{frame.amounts.length ? count(frame.amounts.length, 'сумма', 'суммы', 'сумм')
                : frame.textCount ? 'Нет сумм' : 'Нет текста'}</small>
            </h3>
            {frame.amounts.length > 0 && <ul>
              {frame.amounts.map(a => <AmountRow key={a.layerId + '/' + a.start} amount={a} />)}
            </ul>}
          </section>
        ))}
      </div>
    </>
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
          <Results key={JSON.stringify(scan.frames.map(frame => frame.id))} frames={scan.frames} />}
      </main>
      <ServerStatus />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
