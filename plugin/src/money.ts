export type Amount = {
  raw: string;
  kopecks: number;
  /** UTF-16 offsets in TextNode.characters, end exclusive. */
  start: number;
  end: number;
};

const space = /[ \u00a0\u2000-\u200a\u202f\u205f\u3000]/;
const unsupportedSeparator = /['’ʼ\u200b\u2060\ufeff\t]/;
const sign = /[+−-]/;
const word = /[a-zа-яё0-9_]/i;
const numberFormat = /^(\d+|\d{1,3}(?:\s\d{3})+)(?:[.,](\d{1,2}))?$/;
// Capture invalid fractions as well, so "1 руб. 100 коп." is not read as 1 ruble.
const coins = /^[.,]?[^\S\r\n]*((?:[+−-][^\S\r\n]*)?\d+(?:[., \u00a0\u202f\u2000-\u200a]+\d+)*?)[^\S\r\n]*коп(?:еек|ейки|ейка|\.)?(?![а-яёa-z0-9_])/i;

function skipSpaces(text: string, index: number): number {
  while (index > 0 && space.test(text[index - 1])) index--;
  return index;
}

/** Only explicit ruble amounts are candidates. A match does not imply a field role. */
export function findAmounts(text: string): Amount[] {
  const results: Amount[] = [];
  const currency = /(?:₽|руб(?:лей|ля|ль|\.)?|rub)(?![a-zа-яё0-9_])/gi;
  let match: RegExpExecArray | null;
  while ((match = currency.exec(text))) {
    const numberEnd = skipSpaces(text, match.index);
    if (!numberEnd || !/\d/.test(text[numberEnd - 1])) continue;

    // Read the entire numeric token before validation, so that malformed input
    // such as "1 23 456 ₽" cannot silently turn into "23 456 ₽".
    let numberStart = numberEnd;
    for (let i = numberEnd - 1; i >= 0; i--) {
      const ch = text[i];
      if (/\d/.test(ch)) numberStart = i;
      else if (ch !== ',' && ch !== '.' && !space.test(ch)) break;
    }

    const parts = numberFormat.exec(text.slice(numberStart, numberEnd));
    if (!parts) continue;
    const beforeNumber = skipSpaces(text, numberStart);
    const signed = beforeNumber > 0 && sign.test(text[beforeNumber - 1]);
    const start = signed ? beforeNumber - 1 : numberStart;
    const previous = text.charAt(start - 1);
    if (word.test(previous) || /[.+−-]/.test(previous)) continue;
    if (unsupportedSeparator.test(text.charAt(beforeNumber - 1))) continue;
    if (previous === ',' && (!results.length || results[results.length - 1].end !== start - 1)) continue;
    // Do not mistake the tail of a time or a date for an amount.
    if (/[:/]/.test(previous) && /\d/.test(text.charAt(start - 2))) continue;
    if (signed && sign.test(text.charAt(skipSpaces(text, start) - 1))) continue;

    // Concatenate digits before converting, without floating-point multiplication.
    const suffix = coins.exec(text.slice(currency.lastIndex));
    if (suffix && (parts[2] || !/^\d{1,2}$/.test(suffix[1]))) continue;
    const fraction = suffix ? ('0' + suffix[1]).slice(-2) : ((parts[2] || '') + '00').slice(0, 2);
    const digits = parts[1].replace(/\s/g, '') + fraction;
    const value = Number(digits);
    if (!Number.isSafeInteger(value)) continue;
    const kopecks = value && /[−-]/.test(text[start]) ? -value : value;
    const end = currency.lastIndex + (suffix ? suffix[0].length : 0);
    results.push({ raw: text.slice(start, end), kopecks, start, end });
  }
  return results;
}
