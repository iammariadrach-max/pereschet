/** All amounts use integer kopecks, percentage rates use basis points (1% = 100). */
export type RequestData = {
  amount: number;
  balance: number | null;
  fee: { kind: 'none' | 'fixed' | 'percent'; value: number };
};

export type Result = {
  amount: number;
  fee: number;
  debit: number;
  remaining: number | null;
  shortfall: number | null;
  status: 'ok' | 'insufficient' | 'unknown';
};

const MAX_INPUT = 9_000_000_000_000;
const BASIS = 10_000;

function exactKeys(value: unknown, keys: readonly string[]): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

function inRange(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

export function calculate(data: RequestData): Result {
  if (!exactKeys(data, ['amount', 'balance', 'fee'])
      || !exactKeys(data.fee, ['kind', 'value'])) {
    throw new TypeError('Неверный формат данных перевода.');
  }
  const { amount, balance, fee: rule } = data;
  if (!inRange(amount, 1, MAX_INPUT)) throw new RangeError('Проверьте сумму перевода.');
  if (balance !== null && !inRange(balance, 0, MAX_INPUT)) {
    throw new RangeError('Проверьте начальный баланс.');
  }

  let fee: number;
  if (rule.kind === 'none' && rule.value === 0) {
    fee = 0;
  } else if (rule.kind === 'fixed' && inRange(rule.value, 0, MAX_INPUT)) {
    fee = rule.value;
  } else if (rule.kind === 'percent' && inRange(rule.value, 0, BASIS)) {
    // Multiplying the full amount by the rate can exceed Number.MAX_SAFE_INTEGER.
    // Split off complete groups of 10,000, then round only the remainder half up.
    const groups = Math.floor(amount / BASIS);
    const rest = amount % BASIS;
    fee = groups * rule.value + Math.floor((rest * rule.value + BASIS / 2) / BASIS);
  } else {
    throw new RangeError('Проверьте условия комиссии.');
  }

  const debit = amount + fee;
  const remaining = balance === null ? null : balance - debit;
  return {
    amount, fee, debit, remaining,
    shortfall: remaining === null ? null : Math.max(0, -remaining),
    status: remaining === null ? 'unknown' : remaining < 0 ? 'insufficient' : 'ok',
  };
}

/** Parse a unitless numeric input. The form supplies ₽ or % separately. */
export function parseInput(text: string): number | null {
  // Validate the entire input instead of truncating a paste to a valid prefix.
  if (typeof text !== 'string' || text.length > 24) return null;
  const parts = /^(\d+|\d{1,3}(?:[ \u00a0\u2000-\u200a\u202f\u205f\u3000]\d{3})+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!parts) return null;
  const value = Number(parts[1].replace(/\s/g, '') + (parts[2] || '').padEnd(2, '0'));
  return inRange(value, 0, MAX_INPUT) ? value : null;
}

/** Only remove the suffix already printed by this field. Keep invalid text editable. */
export function normalizeUnitInput(text: string, unit: '₽' | '%'): string {
  const trimmed = text.trim();
  if (!trimmed.endsWith(unit)) return text;
  const digits = trimmed.slice(0, -1).trim();
  return parseInput(digits) === null ? text : digits;
}

export function formatMoney(value: number): string {
  if (!Number.isSafeInteger(value)) throw new TypeError('Сумму нужно указать в целых копейках.');
  const digits = String(Math.abs(value)).padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const fraction = digits.slice(-2);
  return (value < 0 ? '−' : '') + whole + (fraction === '00' ? '' : ',' + fraction) + '\u00a0₽';
}

/** The local result, not a server-provided schema, is the reference. */
export function sameResult(value: unknown, expected: Result): boolean {
  const keys: (keyof Result)[] = ['amount', 'fee', 'debit', 'remaining', 'shortfall', 'status'];
  return exactKeys(value, keys) && keys.every(k => (value as Result)[k] === expected[k]);
}
