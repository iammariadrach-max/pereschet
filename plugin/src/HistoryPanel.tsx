import * as React from 'react';
import {post,standalone} from './api';
import {formatMoney} from './calc';
import {mergeRows,restoreFields,sameCheck,valid,type Check,type Context,type Row} from './history';
import type {Field} from './roles';
import './history.css';

const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');

function host(session:string, revision:number, action:'open'|'fresh'|'put',row?:Row,scenario?:string) {
  return new Promise<Context>((resolve,reject)=>{
    const id=token();
    const finish=()=>{window.removeEventListener('message',receive); clearTimeout(timeout);};
    const receive=(event:MessageEvent)=>{
      const msg=event.data?.pluginMessage;
      if (msg?.type!=='historyReply' || msg.session!==session || msg.revision!==revision || msg.token!==id) return;
      finish();
      if (msg.error) reject(new Error(msg.error));
      else resolve(msg);
    };
    const timeout=setTimeout(()=>{finish();reject(new Error('timeout'));},4000);
    window.addEventListener('message',receive);
    window.parent.postMessage({pluginMessage:{type:'history',session,revision,token:id,action,row,scenario}},'*');
  });
}

export function useHistory(session:string,revision:number) {
  const [context,setContext]=React.useState<Context>();
  const [rows,setRows]=React.useState<Row[]>([]);
  const [offline,setOffline]=React.useState(false);
  const [warning,warn]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  const [writes,setWrites]=React.useState(0);
  const [volatile,setVolatile]=React.useState<string[]>([]);
  const [stale,setStale]=React.useState(false);
  const [attempt,retry]=React.useState(0);
  const call=(action:'open'|'fresh'|'put',row?:Row)=>host(session,revision,action,row);
  const cache=async(scenario:string,row:Row)=>{
    setRows(prev=>mergeRows(prev,[row]));
    try { await host(session,revision,'put',row,scenario); return true; } catch { return false; }
  };
  async function upload(scenario:string,entry:Check) {
    const reply=await post('history/save',JSON.stringify({scenario,entry}));
    if (!reply.ok || !sameCheck(entry,reply.data)) {
      throw new Error('save');
    }
    await cache(scenario,{entry,pending:false});
    setVolatile(ids=>ids.filter(id=>id!==entry.id));
  }
  async function sync(ctx:Context,pending:Row[]) {
    if (standalone) {
      // Retry local writes only. A successful local record is never queued for upload.
      for (const row of pending) {
        if (volatile.includes(row.entry.id) && await cache(ctx.scenario,row)) {
          setVolatile(ids=>ids.filter(id=>id!==row.entry.id));
        }
      }
      return;
    }
    setBusy(true);
    try {
      const response=await post('history/list',JSON.stringify({scenario:ctx.scenario}));
      if (!response.ok || !Array.isArray(response.data) || !response.data.every(valid)) throw new Error('list');
      const remote=response.data.map((entry:Check)=>({entry,pending:false}));
      setRows(prev=>mergeRows(prev,remote));
      for (const row of pending) {
        if (row.pending) await upload(ctx.scenario,row.entry);
      }
      setOffline(false);
      warn('');
    } catch { setOffline(true); }
    finally { setBusy(false); }
  }
  React.useEffect(()=>{
    let active=true;
    call('open').then(ctx=>{
      if (!active) return;
      warn('');
      setContext(ctx);
      setRows(ctx.rows);
      if (!standalone) void sync(ctx,ctx.rows);
    }).catch(e=>{if(active) warn(e.message==='no-id'?'Обновите манифест плагина для доступа к истории.':'Хранилище Figma недоступно. Повторите загрузку истории.');});
    return ()=>{active=false;};
  },[session,revision,attempt]);

  async function save(entry:Check) {
    if (!context || !valid(entry)) {warn('Не удалось сохранить расчёт. Проверьте поля.');return;}
    setWrites(n=>n+1);
    warn('');
    const local=await cache(context.scenario,{entry,pending:!standalone});
    try {
      if (standalone) {
        if (!local) setVolatile(ids=>[...ids,entry.id]);
        return;
      }
      await upload(context.scenario,entry);
      setOffline(false);
    } catch {
      setOffline(true);
      if (!local) setVolatile(ids=>[...ids,entry.id]);
    } finally {setWrites(n=>n-1);}
  }
  async function fresh() {
    try {await call('fresh'); return true;}
    catch {setStale(true);return false;}
  }
  return {context,rows,offline,stale,busy,saving:writes>0,save,fresh,volatile,
    warning:volatile.length?'Есть несохранённые расчёты. Нажмите «Обновить» в истории до смены выделения или закрытия плагина.':warning,
    refresh:()=>context?sync(context,rows):retry(n=>n+1)};
}

type History = ReturnType<typeof useHistory>;
export function HistoryPanel({history,fields,onRestore,back,refresh}:{
  history:History; fields:Field[]; onRestore:(entry:Check)=>void; back:()=>void; refresh:()=>void;
}) {
  const {context,rows,busy,saving,stale,offline,warning,volatile}=history;
  return <section className="transfer history-panel" aria-labelledby="history-title"
      onKeyDown={e=>{if(e.key==='Escape')back();}}>
    <div className="history-nav">
      <button autoFocus onClick={back}>← Назад</button>
      <h2 id="history-title">История расчётов</h2>
      <button disabled={busy||saving} onClick={history.refresh}>Обновить</button>
    </div>
    <div className="work">
      {warning && <p className="alert" role="alert">{warning}</p>}
      {stale && <button className="alert" onClick={refresh}>Макет изменился. Обновить выделение →</button>}
      {!standalone && offline && !busy && <p className="hint" role="status">Локальная история. Для сверки с сервером нажмите «Обновить».</p>}
      {busy && <p className="hint" role="status">Синхронизация…</p>}
      {!context && !warning && <p className="hint" role="status">Загружаем историю…</p>}
      {!rows.length && context && !busy && <div className="history-empty">
        <strong>{offline?'Нет локальных расчётов':'Для выбранных экранов пока нет расчётов'}</strong>
        <p>Вернитесь в «Расчёт» и нажмите «Сравнить суммы».</p>
      </div>}
      {rows.map(({entry,pending})=>{
        const {id,checkedAt,request:{fee},result}=entry;
        const eligible=context && !!restoreFields(entry,context.snapshot,fields);
        const date=new Date(checkedAt);
        const feeLabel=fee.kind==='percent'?'Комиссия '+(fee.value/100).toLocaleString('ru-RU')+'%':
          fee.kind==='fixed'?'Фиксированная комиссия':'Без комиссии';
        const status=standalone && volatile.includes(id)?'Только в памяти':!pending?'Расчёт сохранён':volatile.includes(id)?'Только в памяти':
          saving?'Сохраняем расчёт…':'Ожидает отправки';
        return <article className="history-entry" key={id}>
          <div className="history-meta">
            <time dateTime={date.toISOString()}>{date.toLocaleString('ru-RU')}</time>
          </div>
          <dl>
            <div className="history-amount"><dt>Перевод</dt><dd>{formatMoney(result.amount)}</dd></div>
            <div><dt>{feeLabel}</dt><dd>{formatMoney(result.fee)}</dd></div>
            <div><dt>К списанию</dt><dd>{formatMoney(result.debit)}</dd></div>
            {result.status==='insufficient'?
              <div className="history-shortfall"><dt>Не хватает</dt><dd>{formatMoney(result.shortfall!)}</dd></div>:
              <div><dt>Остаток</dt><dd>{result.remaining===null?'Баланс неизвестен':formatMoney(result.remaining)}</dd></div>}
          </dl>
          {!eligible && <p className="history-mismatch">Слои изменились. Проверьте роли заново.</p>}
          <div className="history-actions">
            <span>{status}</span>
            {eligible && <button disabled={stale} onClick={()=>onRestore(entry)}>Восстановить настройки</button>}
          </div>
        </article>;
      })}
    </div>
  </section>;
}
export {token};
