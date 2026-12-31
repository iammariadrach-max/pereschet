import { displayName } from './displayName';
import { findAmounts } from './money';
import type { Edit } from './plan';
export type { Edit } from './plan';

const changed = 'Состав экранов или текст изменился. Обновите выделение и проверьте поля заново.';
const missingFont = 'Не удалось загрузить шрифт. Проверьте шрифты в макете и повторите проверку.';
const failed = 'Не удалось записать и проверить копии. Проверьте исходные слои и повторите расчёт.';

type Snapshot = {
  id: string;
  type: SceneNode['type'];
  visible: boolean;
  children: Snapshot[];
  text?: string;
  expected?: string;
  edits?: Edit[];
};

function children(node: SceneNode): readonly SceneNode[] {
  return 'children' in node ? node.children : [];
}

function fonts(node: TextNode, required: Map<string, FontName>) {
  if (node.hasMissingFont) throw new Error(missingFont);
  // Figma requires every font in the affected layer, including the surrounding text.
  const names = node.getRangeAllFontNames(0, node.characters.length);
  if (!names.length) throw new Error(missingFont);
  // loadFontAsync loads a named face independently of its variable font axes.
  for (const font of names) required.set(JSON.stringify([font.family, font.style]), font);
}

function expectedText(text: string, edits: Edit[]) {
  const tokens = findAmounts(text);
  let result = text;
  let right = text.length;
  for (const edit of edits) {
    const { start, end, raw, replacement } = edit;
    if (end > right || !tokens.some(t => t.start === start && t.end === end && t.raw === raw)
      || typeof replacement !== 'string' || findAmounts(replacement)[0]?.raw !== replacement) {
      throw new Error(changed);
    }
    result = result.slice(0, start) + replacement + result.slice(end);
    right = start;
  }
  if (findAmounts(result).length !== tokens.length) throw new Error(changed);
  return result;
}

// Index by child path, not text, layer name, amount, or generated clone ID.
// Invisible and unedited text also participates in the final integrity check.
function snapshot(frames: FrameNode[], edits: Edit[]) {
  const originals = new Set<string>();
  const required = new Map<string, FontName>();
  const pending = new Map<string, Edit[]>();
  for (const edit of edits) {
    const group = pending.get(edit.layerId) || [];
    group.push({ ...edit });
    pending.set(edit.layerId, group);
  }

  function capture(node: SceneNode, frameId: string, visible: boolean): Snapshot {
    if (node.removed || originals.has(node.id)) throw new Error(changed);
    originals.add(node.id);
    const shown = visible && node.visible !== false;
    const item: Snapshot = {
      id: node.id, type: node.type, visible: node.visible,
      children: children(node).map(child => capture(child, frameId, shown)),
    };
    if (node.type === 'TEXT') {
      item.text = item.expected = node.characters;
      const group = pending.get(node.id);
      if (group) {
        if (!shown || group.some(edit => edit.frameId !== frameId)) throw new Error(changed);
        pending.delete(node.id);
        item.edits = group.sort((a, b) => b.start - a.start);
        item.expected = expectedText(item.text, item.edits);
        fonts(node, required);
      }
    }
    return item;
  }

  const trees = frames.map(frame => capture(frame, frame.id, true));
  if (pending.size || !edits.length) throw new Error(changed);
  return { trees, originals, required };
}

function checkTree(node: SceneNode, item: Snapshot, originals: Set<string>,
                   mode: 'source' | 'copy' | 'result', required?: Map<string, FontName>) {
  if (node.removed || (mode === 'source' ? node.id !== item.id : originals.has(node.id))) {
    throw new Error(changed);
  }
  if (mode === 'source' && node.visible !== item.visible) throw new Error(changed);
  // Figma converts nested master components into instances on frame.clone().
  const instance = mode !== 'source' && item.type === 'COMPONENT' && node.type === 'INSTANCE';
  const list = children(node);
  if ((!instance && node.type !== item.type) || list.length !== item.children.length) {
    throw new Error(changed);
  }
  if (node.type === 'TEXT') {
    if (node.characters !== (mode === 'result' ? item.expected : item.text)) throw new Error(changed);
    if (item.edits && required) fonts(node, required);
  }
  for (let i = 0; i < list.length; i++) checkTree(list[i], item.children[i], originals, mode, required);
}

// Insert before deleting so the new digits inherit the original range's style.
function replaceRun(node: TextNode, start: number, raw: string, replacement: string, fraction: boolean) {
  let left = 0, right = 0;
  const length = Math.min(raw.length, replacement.length);
  while (left < length && raw[left] === replacement[left]) left++;
  while (right < length - left && raw[raw.length - 1 - right] === replacement[replacement.length - 1 - right]) right++;
  const added = replacement.slice(left, replacement.length - right);
  const removed = raw.length - right - left;
  const at = start + left;
  if (added) node.insertCharacters(at, added, !removed && (left > 0 || fraction) ? 'BEFORE' : 'AFTER');
  if (removed) node.deleteCharacters(at + added.length, at + added.length + removed);
}

// Keep separate styling of the sign, digits, fractional part and currency.
// Replace right to left so earlier UTF-16 offsets stay valid.
function replace(node: TextNode, { start, raw, replacement }: Edit) {
  const parts = /^([+−-]?\s*)(\d(?:[\s\d]*\d)?)([.,]\d{1,2})?(\s*)(\S.*)$/;
  const before = parts.exec(raw), after = parts.exec(replacement);
  if (!before || !after) throw new Error(changed);
  let end = start + raw.length;
  for (let i = before.length - 1; i > 0; i--) {
    const old = before[i] || '';
    end -= old.length;
    if (old !== after[i]) replaceRun(node, end, old, after[i] || '', i === 3);
  }
}

function write(node: SceneNode, item: Snapshot) {
  if (item.edits) {
    if (node.type !== 'TEXT' || node.characters !== item.text) throw new Error(changed);
    for (const edit of item.edits) replace(node, edit);
  }
  const list = children(node);
  for (let i = 0; i < list.length; i++) write(list[i], item.children[i]);
}

function offset(page: PageNode, frames: FrameNode[]) {
  let left = Infinity, right = -Infinity;
  for (const frame of frames) {
    const box = frame.absoluteBoundingBox;
    if (!box) throw new Error(changed);
    left = Math.min(left, box.x);
    right = Math.max(right, box.x + box.width);
  }
  for (const child of page.children) {
    const box = child.absoluteBoundingBox;
    if (box) right = Math.max(right, box.x + box.width);
  }
  return right + 160 - left;
}

export async function createCopies(frames: FrameNode[], edits: Edit[], assertFresh: () => void): Promise<FrameNode[]> {
  const page = figma.currentPage;
  const { trees, originals, required } = snapshot(frames, edits);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const loading = Promise.all(Array.from(required.values(), font => figma.loadFontAsync(font)));
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(missingFont)), 15000);
    });
    await Promise.race([loading, timeout]);
  } catch {
    throw new Error(missingFont);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  // No awaits after this point. A selection change, cancellation or late font
  // response must never redirect edits to another selection or another page.
  assertFresh();
  if (figma.currentPage.id !== page.id) throw new Error(changed);
  const current = new Map<string, FontName>();
  frames.forEach((frame, i) => checkTree(frame, trees[i], originals, 'source', current));
  for (const key of current.keys()) if (!required.has(key)) throw new Error(missingFont);
  const dx = offset(page, frames);
  const copies: FrameNode[] = [];
  try {
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      const [[a, b, x], [c, d, y]] = frame.absoluteTransform;
      const copy = frame.clone();
      if (originals.has(copy.id)) throw new Error(failed);
      copies.push(copy);
      if (copy.parent?.id !== page.id) page.appendChild(copy);
      copy.relativeTransform = [[a, b, x + dx], [c, d, y]];
      copy.name = (displayName(frame.name) || 'Экран') + ' — Пересчёт';
      checkTree(copy, trees[i], originals, 'copy');
      write(copy, trees[i]);
    }
    copies.forEach((copy, i) => checkTree(copy, trees[i], originals, 'result'));
    frames.forEach((frame, i) => checkTree(frame, trees[i], originals, 'source'));
    return copies;
  } catch {
    let incomplete = false;
    for (const copy of copies.reverse()) {
      try { if (!copy.removed) copy.remove(); }
      catch { incomplete = true; }
    }
    if (incomplete) throw new Error('Не удалось удалить все неполные копии. Проверьте кадры с пометкой «Пересчёт».');
    throw new Error(failed);
  }
}
