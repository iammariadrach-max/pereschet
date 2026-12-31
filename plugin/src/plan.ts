import { calculate, formatMoney, type RequestData } from './calc';
import type { Frame } from './messages';
import { fieldsFor, proposed, replacementText, resolve, roles, type Role } from './roles';

export type ApplyPlan = {
  request: RequestData;
  fields: { key: string; role: Role }[];
  sourceId: string;
  balanceId: string;
};
export type CopyState =
  | { status: 'idle' | 'pending' }
  | { status: 'error'; message: string }
  | { status: 'success'; frames: number; changes: number; view?: 'copies' | 'originals' };
export type Edit = {
  frameId: string; layerId: string; start: number; end: number;
  raw: string; replacement: string;
};

// Both the UI and the plugin run this check. Only the plugin's own scan
// determines the target IDs, ranges, original text and replacement values.
export function prepare(frames: Frame[], plan: ApplyPlan): Edit[] {
  const fields = fieldsFor(frames);
  if (!plan || !Array.isArray(plan.fields) || plan.fields.length !== fields.length) {
    throw new Error('Список полей изменился. Обновите выделение.');
  }
  for (let i = 0; i < fields.length; i++) {
    const choice = plan.fields[i];
    if (!choice || choice.key !== fields[i].key || typeof choice.role !== 'string'
      || !Object.prototype.hasOwnProperty.call(roles, choice.role) || choice.role === 'unknown') {
      throw new Error('Уточните роли полей во вкладке «Поля».');
    }
    fields[i].role = choice.role;
  }
  const transfer = resolve(fields, 'amount', plan.sourceId);
  const account = resolve(fields, 'balance', plan.balanceId);
  if (!transfer.source || transfer.source.kopecks <= 0) {
    throw new Error('Выберите исходную сумму перевода.');
  }
  if (account.conflict && !account.source) {
    throw new Error('Выберите исходный баланс.');
  }
  const result = calculate(plan.request);
  if (plan.request.balance !== (account.source?.kopecks ?? null)) {
    throw new Error('Баланс изменился. Обновите выделение.');
  }
  if (result.status === 'insufficient') {
    throw new Error('Не хватает ' + formatMoney(result.shortfall!) + '. Уменьшите сумму или комиссию.');
  }
  if (fields.some(field => field.role === 'shortfall')
    || frames.some(frame => /недостаточно средств|не хватает|нехватка/i.test(frame.name))) {
    throw new Error('Для успешного перевода уберите экран нехватки средств из выделения.');
  }
  const edits: Edit[] = [];
  for (const field of fields) {
    const value = proposed(field, result);
    if (value === null && (field.role === 'remaining' || field.role === 'shortfall')) {
      throw new Error('Для проверки остатка и нехватки укажите баланс или пропустите эти поля.');
    }
    if (value === null || value === field.kopecks) continue;
    const { frameId, layerId, start, end, raw } = field;
    edits.push({ frameId, layerId, start, end, raw, replacement: replacementText(field,value) });
  }
  if (!edits.length) throw new Error('Нет изменений для копии. Измените сумму или комиссию.');
  return edits;
}
