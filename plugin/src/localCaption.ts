import words from '../../backend/vocabulary.json';
import examples from '../embedded/train.json';
import { safeLabel } from './labels';

// Keep additional words for the embedded model only. The API vocabulary stays
// unchanged. Reconstruct the caption from known terms, never copy free text.
const allowed = new Set(words);
for (const example of examples) {
  for (const word of example.label.toLowerCase().replace(/ё/g,'е').split(' ')) allowed.add(word);
}
const modifiers = `
  сутки получателем запрошено необходимо списать отправлен отправлены выполнен переведены переведен зачислены поступило получил отправки
  будущий предстоящий исходный входящий исходящий итоговая перед после начальный конечный
  последний последнее последняя последнего прошлый прошлого прошлая предыдущий вчера ранее
  недостаток меньше необходимого достаточно потребуется понадобится проведения проведение
  разница между списанием балансом списали снято доступным удержания зачислят зачислится поступление
  бонусного бонусном бонусная бонусных баллам превышение ежемесячный доступных собственные
  адресата отправителю можно получаете сбором вашего вашем ваши хотите вашей
  суточного оставшийся лимиты лимиту лимитом лимитов расходный дневного бесплатных
  начисленный начислено кешбэка кэшбэка шаблон шаблона пополнении пополнением возврат
  пополнение пополнения пополняем пополнен расчетный пополнить удержание депозит накоплений
  платежей покупок комиссиями списаний регулярный автоплатеж кредит задолженности
`;
for (const word of modifiers.trim().split(/\s+/)) allowed.add(word);
const anchors = new Set([
  'списать','было','стало','запрошено','зачисление','комиссионные','дефицит','пополните','списываем','баллы','бонус','накопления',
  'задолженность','вклад','адресату','перевожу','отправляем','пополнение','начислено','шаблон',
  'понадобится','переводы','переводов','пополняем','снято','списали','возврат','лимиты','разница',
]);
export function localCaption(source:string):string {
  const clean=source.trim().replace(/\s*[·/|]\s*(значение|value)$/i, '');
  if (!clean || clean.length>120) return '';
  const tokens=clean.toLowerCase().replace(/ё/g,'е').split(/[^а-яa-z0-9_]+/);
  const known=tokens.filter(w=>allowed.has(w));
  if (!known.length || known.length>12) return '';
  const label=known.join(' ');
  if (!safeLabel(clean) && !known.some(w=>anchors.has(w)) &&
      !['на карте','по карте','на карте сейчас','сейчас на карте'].includes(label)) return '';
  // Never turn a qualified amount (e.g. a loan or deposit) into an
  // unqualified transfer when filtering removed its only distinguishing word.
  if (known.length===1 && ['сумма','баланс','остаток','перевод'].includes(known[0]) &&
      tokens.some(w=>/[а-яa-z]/.test(w) && !allowed.has(w))) return 'Без подписи';
  return label[0].toUpperCase()+label.slice(1);
}

type Candidate={node:TextNode; label:string; box:Rect};

export function labelCandidate(node:TextNode):Candidate[] {
  const box=node.absoluteBoundingBox;
  if (!box) return [];
  const label=localCaption(node.characters);
  return label ? [{node,label,box}] : [];
}

function nearby(node:TextNode,labels:Candidate[],named:boolean):string {
  const box=node.absoluteBoundingBox;
  if (!box) return '';
  let closest='', best=Infinity;
  for (const other of labels) {
    const b=other.box;
    const dy=Math.abs(b.y+b.height/2-box.y-box.height/2);
    const gap=box.y-b.y-b.height;
    const left=box.x-b.x-b.width;
    const dx=Math.min(Math.abs(b.x-box.x),Math.abs(b.x+b.width/2-box.x-box.width/2),
      Math.abs(b.x+b.width-box.x-box.width));
    // Row labels, then labels aligned above the value. Prefer siblings in the
    // same nested row over labels from an adjacent group at a similar distance.
    const sameRow=dy<10 && left>=-1 && left<350;
    // Duplicated values can retain a previous row's layer name. Only a
    // visible sibling on this row may override a specific name. A caption
    // above the value may belong to the previous row or another card.
    if (named && (!sameRow || other.node.parent!==node.parent || other.label==='Сумма')) continue;
    const distance=sameRow ? dy+left/25
      : gap>=-2 && gap<34 && dx<55 ? 20+dx/3+gap : Infinity;
    if (!Number.isFinite(distance)) continue;
    const score=distance+(other.node.parent===node.parent ? 0 : 16);
    if (score<best) {
      best=score;
      closest=other.label;
    } else if (score===best && closest!==other.label) {
      closest='Без подписи';
    }
  }
  return closest;
}

export function caption(node:TextNode,prefix:string,labels:Candidate[],single:boolean):string {
  const inline=localCaption(prefix);
  if (inline) return inline;
  // A shared text node can contain an unrelated second amount. Do not copy
  // either the first caption or the auto-generated layer name to every range.
  if (!single) return 'Без подписи';
  const name=localCaption(node.name);
  return nearby(node,labels,!!name && name!=='Сумма') || name || 'Без подписи';
}
