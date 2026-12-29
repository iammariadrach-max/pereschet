import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './ui.css';

type Frame = { id: string; name: string; textCount: number };
type Connection = 'checking' | 'online' | 'offline';

function isFrame(value: unknown): value is Frame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<Frame>;
  return typeof frame.id === 'string' && typeof frame.name === 'string' &&
    typeof frame.textCount === 'number' && Number.isSafeInteger(frame.textCount) && frame.textCount >= 0;
}

const plural = new Intl.PluralRules('ru');
function layers(count: number) {
  const form = plural.select(count);
  return count + (form === 'one' ? ' слой' : form === 'few' ? ' слоя' : ' слоёв');
}

function refresh() {
  window.parent.postMessage({ pluginMessage: { type: 'refresh' } }, '*');
}

function ServerStatus() {
  const [connection, setConnection] = React.useState<Connection>('checking');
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
          connection === 'online' ? 'Сервер подключён' : 'Сервер недоступен'}
      </span>
      {connection === 'offline' &&
        <button onClick={() => { setConnection('checking'); retry(); }}>Повторить</button>}
    </footer>
  );
}

function App() {
  const [frames, setFrames] = React.useState<Frame[] | null>(null);
  React.useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== window.parent) return;
      const msg = event.data?.pluginMessage;
      if (msg?.type === 'selection' && Array.isArray(msg.frames) && msg.frames.every(isFrame)) {
        setFrames(msg.frames);
      }
    }
    window.addEventListener('message', receive);
    refresh();
    return () => window.removeEventListener('message', receive);
  }, []);

  const total = frames?.reduce((sum, frame) => sum + frame.textCount, 0) ?? 0;
  return (
    <>
      <header>
        <svg className="logo" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
          <path d="M7 12h17l-5-5M25 20H8l5 5" />
        </svg>
        <h1>Пересчёт</h1>
        <button onClick={refresh} aria-label="Обновить выделение" title="Обновить выделение">
          <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M17 3v5h-5M17 8a7 7 0 1 0-.5 5" />
          </svg>
        </button>
      </header>
      <main>
        {!frames ? <p className="empty" role="status">Читаем выделение…</p> :
          !frames.length ? (
            <section className="empty">
              <svg width="96" height="82" viewBox="0 0 96 82" aria-hidden="true">
                <rect x="11" y="12" width="44" height="54" rx="6" fill="#f3f4f7" stroke="#d8dce2" />
                <path d="M20 24h18M20 32h10" stroke="#b3bac5" />
                <rect x="36" y="5" width="44" height="54" fill="white" stroke="#ed1435" />
                <path stroke="#ed1435" fill="white" d="M33 2h6v6h-6zM77 2h6v6h-6zM33 56h6v6h-6zM77 56h6v6h-6z" />
                <path d="M46 18h15M46 27h24M46 35h18" stroke="#c4c9d2" />
                <path d="m60 45 8 26 5-10 11-2z" fill="#21242b" stroke="white" strokeWidth="2" />
              </svg>
              <h2>Выделите фреймы в Figma</h2>
              <p>Выберите экраны одного перевода.<br />Они появятся здесь автоматически.</p>
            </section>
          ) : (
            <>
              <section className="summary" aria-live="polite">
                <h2>Выбрано фреймов · {frames.length}</h2>
                <p>{total ? 'Текстовых слоёв · ' + total : 'Нет текстовых слоёв. Выберите фреймы с текстом.'}</p>
              </section>
              <ul tabIndex={0} aria-label="Фреймы и количество текстовых слоёв">
                {frames.map(frame => (
                  <li key={frame.id}>
                    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 1v14m8-14v14M1 4h14M1 12h14" />
                    </svg>
                    <bdi title={frame.name}>{frame.name || 'Без названия'}</bdi>
                    <small>{layers(frame.textCount)}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
      </main>
      <ServerStatus />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
