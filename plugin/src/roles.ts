import { calculate, formatMoney, type RequestData, type Result } from './calc';
import type { Amount, Frame } from './messages';

export const roles = {
  unknown: 'Уточнить', amount: 'Перевод', fee: 'Комиссия', debit: 'Списание',
  balance: 'Баланс', remaining: 'Остаток', shortfall: 'Нехватка', ignore: 'Пропустить',
} as const;
export type Role = keyof typeof roles;
export type Field = Amount & { key:string; frame:string; frameId:string; role:Role };
type Rule = RequestData['fee'];

export function suggest(label: string, frame: string): Role {
  switch (label.trim().toLowerCase()) {
    case 'перевод': case 'сумма перевода': case 'получателю': case 'к зачислению': case 'зачислено': return 'amount';
    case 'сумма': return /(?:^|[^а-яёa-z])(?:ввод|чек|получателю)(?:[^а-яёa-z]|$)/i.test(frame) ? 'amount' : 'unknown';
    case 'комиссия': case 'размер комиссии': case 'сбор': return 'fee';
    case 'к списанию': case 'списание': case 'списано': case 'всего списано': case 'итого': return 'debit';
    case 'баланс': return /баланс после/i.test(frame) ? 'remaining' : 'balance';
    case 'доступно': case 'на счёте': case 'на счете': return 'balance';
    case 'остаток': case 'осталось': case 'после перевода': return 'remaining';
    case 'нехватка': case 'не хватает': return 'shortfall';
    case 'лимит': return 'ignore';
    default: return 'unknown';
  }
}

export function fieldsFor(frames:Frame[]): Field[] {
  const fields: Field[] = [];
  for (const frame of frames) {
    const multiple=frame.amounts.filter(a=>a.label.trim().toLowerCase()==='сумма').length>1;
    for (const a of frame.amounts) {
      const role=suggest(a.label,frame.name);
      const ambiguous=multiple && a.label.trim().toLowerCase()==='сумма';
      // Match the model's sign policy even when the assistant is skipped.
      const unsupportedSign=a.kopecks<0 && role!=='debit' && role!=='ignore';
      fields.push({
        ...a, key: JSON.stringify([frame.id, a.layerId, a.start, a.end]),
        frame: frame.name, frameId: frame.id,
        role: ambiguous || unsupportedSign ? 'unknown' : role,
      });
    }
  }
  return fields;
}

// An explicit source is needed only if copies disagree. Equal values are
// compared within a role, never used to bind unrelated fields.
export function resolve(fields:Field[], role:'amount'|'balance', chosen:string) {
  const options = fields.filter(f => f.role === role);
  const conflict = new Set(options.map(f => f.kopecks)).size > 1;
  const source = conflict ? options.find(f => f.key === chosen) : options[0];
  return {options, source, conflict};
}

export function proposed(field: Field, result: Result): number | null {
  const role = field.role;
  if (role === 'balance' || role === 'ignore' || role === 'unknown') return null;
  const value = result[role];
  if (value === null) return null;
  // A negative transaction in the statement is the same debit with a minus.
  return (role === 'debit' && field.kopecks < 0 && value) ? -value : value;
}

export function replacementText(field:Field,value:number):string {
  const plus=value>=0 ? /^\+\s*/.exec(field.raw)?.[0] ?? '' : '';
  return plus+formatMoney(value);
}

export function compare(fields:Field[], amount:number, balance:number|null, fee:Rule) {
  const reference = calculate({ amount, balance, fee });
  const conflicts = new Map<string,number>();
  for (const field of fields) {
    const expected = field.role === 'balance' ? balance : proposed(field, reference);
    if (expected !== null && expected !== field.kopecks) conflicts.set(field.key, expected);
  }
  return conflicts;
}

export function requestFor(amount:number, balance:number|null, fee:Rule):RequestData {
  // Construct explicitly so that no layer names, text or IDs leave the plugin.
  return { amount, balance, fee: { kind: fee.kind, value: fee.value } };
}
