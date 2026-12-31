import { predict } from '../embedded/bert';
import { roles, suggest, type Role, type Field } from './roles';

type Source = 'manual' | 'rule' | 'context' | 'model' | 'uncertain';
export type Suggestion = {
  key:string; role:Role; dependsOn:string[]; doubt:boolean; source:Source;
};
type Candidate = Field & {manual?:boolean};
type Decision = Pick<Suggestion,'role'|'source'>;
type Screen = 'input'|'confirmation'|'receipt'|'error'|'other';

function screen(frame:string):Screen {
  if (/не хватает|не удалось отправить/i.test(frame)) return 'error';
  const tokens=frame.toLowerCase().split(/[^а-яёa-z]+/);
  if(tokens.some(w=>['недостаточно','нехватка','ошибка','error'].includes(w))) return 'error';
  if(tokens.some(w=>['чек','квитанция','успех','receipt'].includes(w))) return 'receipt';
  if(tokens.some(w=>['проверка','подтверждение','подтвердите','проверьте','проверить','confirmation'].includes(w))) return 'confirmation';
  if(tokens.some(w=>['ввод','получателю','input'].includes(w))) return 'input';
  return 'other';
}

const normalize=(text:string)=>text.toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z]+/g,' ').trim();
const unsure:Decision={role:'unknown',source:'uncertain'};
const context=(role:Role):Decision=>({role,source:'context'});

// The model sees one caption. Check modifiers before assigning its role:
// "баланс после ..." and "баланс бонусного счёта" must not become starting balances.
function classify(f:Candidate,infer:(label:string)=>Decision):Decision {
  if(f.manual) return {role:f.role,source:'manual'};
  const s=normalize(f.label);
  if(!s || s==='без подписи') return unsure;
  const page=screen(f.frame);
  if(/лимит|бонус|к[еэ]шб[еэ]к|скидк|экономи|накоплен|предыдущ|прошл|вчера|шаблон|за месяц|за сутки|последн(ее|ий|яя) |обслуживание карт|максимальн|минимальная сумма/.test(s) ||
      /без комиссии/.test(s) && /еще|до конца|доступно|осталось/.test(s)) return context('ignore');
  if(/не хват|нехват|недоста|дефицит|меньше необходим|пополните|нужно (добавить|внести|пополнить)/.test(s) ||
     (page==='error' && /разница между списанием и .*баланс|еще (нужно|понадобится)/.test(s))) return context('shortfall');
  // Resolve generic captions in a second pass with neighbouring roles.
  if(/^(деньги отправлены|сумма платежа|остаток на счете|сумма|итог|всего|осталось|нужно|сумма операции|платеж|значение|разница|детали перевода)$/.test(s)) return unsure;
  if(/^(баланс|остаток|доступно)( |$)/.test(s)) {
    if(/ после$/.test(s) || (s==='баланс' && /баланс после/.test(normalize(f.frame)))) return context('remaining');
    if(/ до$/.test(s) || (s==='остаток' && /остаток до/.test(normalize(f.frame)))) return context('balance');
  }
  const exact=suggest(s,f.frame);
  if(exact!=='unknown') return {role:exact,source:'rule'};
  if(/после (перевода|списания|платежа|оплаты|операции|отправки)|останется|останутся|новый баланс|будущий баланс|исходящий остаток|стало на|будет на|на (счете|карте) будет/.test(s)) return context('remaining');
  if(/до (перевода|списания|операции)|перед (переводом|операцией)|входящий остаток|начальн.*баланс|на начало|доступно (для|к) (перевод|списан)/.test(s)) return context('balance');
  if(/^(средства (на карте|на счете)|доступно на (карте|счете)|с карты доступно|было на (карте|счете))$/.test(s)) return context('balance');
  if(/с комиссией|с учетом комиссии|со сбором|плюс комисси|к списанию|необходимо списать|спишем|спишется|спишут|вы заплатите/.test(s) ||
    /^(списано|снято|всего списано|с карты снято|общая сумма списания)( |$)/.test(s)) return context('debit');
  if(/^(комиссия|размер комиссии|сбор за|стоимость (услуги|перевода)|плата за|вознаграждение банка|сервисный сбор|из них комиссия|в том числе комиссия)( |$)/.test(s)) return context('fee');
  if(/зачисл|получатель получ|получит адресат|дойдет получателю|к получению|перевести на карту|переведено|сумма (для )?отправки|сумма перевода без комиссии/.test(s)) return context('amount');
  return infer(s);
}

function resolveGeneric(f:Candidate,peers:Candidate[],initial:Map<string,Decision>):Decision {
  const label=normalize(f.label);
  const page=screen(f.frame);
  const has=(role:Role)=>peers.some(p=>p.key!==f.key && initial.get(p.key)?.role===role);
  const total=/^(всего|итог|нужно всего)$/;
  const unique=(caption:string)=>peers.filter(p=>normalize(p.label)===caption).length===1;
  if(label==='деньги отправлены' && page==='receipt' && unique(label) &&
    has('debit') && has('fee') && !has('amount') &&
    !peers.some(p=>normalize(p.label)==='сумма')) return context('amount');
  // A payment may include a service fee. Require a single input and an
  // account balance, with no competing amount or total on the same screen.
  if(label==='сумма платежа' && page==='input' && unique(label) && has('balance') &&
      !has('amount') && !has('debit') && !peers.some(p=>normalize(p.label)==='сумма')) return context('amount');
  // On an input screen the account residue may be the starting balance.
  // A receipt with a payment and a debit supplies the timing information.
  if(label==='остаток на счете' && page==='receipt' && unique(label) && has('debit') &&
      has('amount') && !has('remaining')) return context('remaining');
  const oneSum=unique('сумма');
  const oneTotal=peers.filter(p=>total.test(normalize(p.label))).length===1;
  const paired=page==='confirmation' && oneTotal && oneSum && has('fee') &&
    !has('debit') && !has('amount');
  if(label==='сумма' && !has('amount') && oneSum) {
    if(page==='input' || page==='receipt' || paired ||
      (page==='error' && has('shortfall') && has('fee')) ||
      (page==='confirmation' && has('debit') && has('fee'))) return context('amount');
  }
  if(total.test(label) && oneTotal && (paired || (has('fee') && has('amount') && !has('debit')))) return context('debit');
  if(label==='остаток на карте' && has('debit') && /выписка|чек|детали операции/i.test(f.frame)) return context('remaining');
  if(label==='осталось' && !has('remaining') && (has('debit') || has('balance')) && page!=='error') return context('remaining');
  return unsure;
}

function dependencies(fields:Candidate[],hints:Suggestion[]) {
  // Edges only point to earlier calculation stages. Repeated inputs can
  // reference one canonical input, which never links back to a copy.
  const source=(role:Role,frameId?:string)=>{
    const matches=hints.filter((h,i)=>h.role===role &&
      (frameId ? fields[i].frameId===frameId : screen(fields[i].frame)==='input'));
    return matches.length===1 ? matches[0].key : undefined;
  };
  for(const [i,hint] of hints.entries()){
    const id=fields[i].frameId;
    const add=(key:string|undefined)=>{if(key && key!==hint.key) hint.dependsOn.push(key);};
    if(hint.role==='amount'||hint.role==='balance') {
      if(screen(fields[i].frame)!=='input') add(source(hint.role));
    } else if(hint.role==='debit') {
      add(source('amount',id));
      add(source('fee',id));
    } else if(hint.role==='remaining'||hint.role==='shortfall') {
      const localBalance=hints.some((h,j)=>h.role==='balance' && fields[j].frameId===id);
      add(localBalance ? source('balance',id) : source('balance'));
      add(source('debit',id));
    }
  }
}

export async function suggestRoles(fields:Candidate[],signal:AbortSignal):Promise<Suggestion[]> {
  const groups=new Map<string,Candidate[]>();
  const initial=new Map<string,Decision>();
  const cache=new Map<string,Decision>();
  function infer(s:string):Decision {
    const cached=cache.get(s);
    if(cached) return cached;
    const result=predict(s);
    const valid=Object.prototype.hasOwnProperty.call(roles,result.role) && result.role!=='unknown' &&
      result.score>=.8 && result.margin>=.03;
    const decision:Decision=valid ? {role:result.role as Role,source:'model'} : unsure;
    cache.set(s,decision);
    return decision;
  }
  let last=performance.now();
  for(const f of fields) {
    if(performance.now()-last>16) {
      await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    }
    if(signal.aborted) throw new Error('Проверка отменена.');
    if(initial.has(f.key)) throw new Error('Обновите выделение.');
    const peers=groups.get(f.frameId)??[];
    peers.push(f);
    groups.set(f.frameId,peers);
    const decision=classify(f,infer);
    const unsupportedSign=!f.manual && f.kopecks<0 && decision.role!=='debit' && decision.role!=='ignore';
    initial.set(f.key,unsupportedSign ? unsure : decision);
  }
  const hints=fields.map(f=>{
    let choice=initial.get(f.key)!;
    if(!f.manual && choice.role==='unknown') choice=resolveGeneric(f,groups.get(f.frameId)!,initial);
    // Only a debit has defined signed writing semantics.
    if(!f.manual && f.kopecks<0 && choice.role!=='debit' && choice.role!=='ignore') choice=unsure;
    return {key:f.key,...choice,doubt:choice.role==='unknown',dependsOn:[] as string[]};
  });
  dependencies(fields,hints);
  return hints;
}
