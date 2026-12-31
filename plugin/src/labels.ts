import words from '../../backend/vocabulary.json';

const allowed = new Set(words);
const context = new Set('вам ваш у вас вы мы от по до после с со для в к на за без и из вместе сверх плюс не будет будут сейчас день сегодня месяц карта карты карте карту банк банка'.split(' '));

// Rebuild captions from known banking terms only. Never copy arbitrary text,
// even if a layer name or an adjacent caption contains a plausible label.
export function safeLabel(text: string): string {
  const tokens = text.toLowerCase().replace(/ё/g, 'е').split(/[^а-яa-z0-9_]+/);
  const known = tokens.filter(word => allowed.has(word));
  if (known.length > 12 || !known.some(word => !context.has(word))) return '';
  return known.join(' ');
}
