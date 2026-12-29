import { createCopies } from './copy';
import { prepare, type ApplyPlan } from './plan';
import type { Frame } from './messages';
import { findAmounts } from './money';

const panelWidth = 390;
const viewport = figma.viewport;
const bounds = viewport?.bounds;
const position = bounds && {
  x: bounds.x + bounds.width - (panelWidth + 12) / viewport.zoom,
  y: bounds.y + 16 / viewport.zoom,
};
figma.showUI(__html__, { width: panelWidth, height: 590, position });

// Leave the right-hand panel outside the viewing area of the target layers.
function showOnCanvas(nodes: SceneNode[]) {
  viewport.scrollAndZoomIntoView(nodes);
  if (!viewport.bounds) return;
  const width = viewport.bounds.width * viewport.zoom;
  const inset = Math.min(panelWidth + 24, width * 0.6);
  const center = viewport.center;
  viewport.zoom = Math.min(2, viewport.zoom * (width - inset) / width);
  viewport.center = { x: center.x + inset / (2 * viewport.zoom), y: center.y };
}

// Only the original selection or a layer from the current scan can be focused.
let page = figma.currentPage;
let original: SceneNode[] = [];
let frames: FrameNode[] = [];
let highlighted: TextNode | undefined;
let session: string | undefined;
let revision = 0;
let lastRequest = 0;
let snapshot: Frame[] = [];
let previousCopies: FrameNode[] = [];
let applying = false;
let closed = false;
let originalText = '';
const targets = new Map<string, { node: TextNode; frame: FrameNode; text: string }>();

function visible(node: SceneNode, root?: FrameNode): boolean {
  let current: BaseNode | null = node;
  while (current && current.type !== 'PAGE' && current.type !== 'DOCUMENT') {
    if (current.removed || current.visible === false) return false;
    if (current.id === root?.id) return true;
    current = current.parent;
  }
  return !root;
}

function order(a: SceneNode, b: SceneNode) {
  const x = a.absoluteBoundingBox, y = b.absoluteBoundingBox;
  return x && y ? x.y - y.y || x.x - y.x : 0;
}

function selectedFrames(nodes: readonly SceneNode[]) {
  const unique = new Map<string, FrameNode>();
  function visit(node: SceneNode) {
    if (!visible(node)) return;
    if (node.type === 'FRAME') unique.set(node.id, node);
    else if (node.type === 'SECTION') node.children.forEach(visit);
  }
  nodes.forEach(visit);
  return Array.from(unique.values()).sort(order);
}

// A nearby name or card number is not a suitable label for a transfer.
function fieldLabel(source: string): string {
  const clean = source.trim().replace(/\s*[·/|]\s*(значение|value)$/i, '');
  const match = clean.match(/(?:^|[^а-яёa-z])(сумма перевода|сумма|перевод|комиссия|к списанию|всего списано|списание|списано|баланс|доступно|остаток|осталось|после перевода|итого|получателю|нехватка|не хватает|лимит|к зачислению|зачислено|на сч[её]те|к оплате|к получению|плат[её]ж|сбор|размер комиссии)\s*[:·—-]?$/i);
  if (!match) return '';
  const label = match[1];
  return label[0].toUpperCase() + label.slice(1).toLowerCase();
}

function caption(node: TextNode, start: number, labels: TextNode[]) {
  const inline = fieldLabel(node.characters.slice(0, start));
  if (inline) return inline;
  const name = fieldLabel(node.name);
  if (name && name !== 'Сумма') return name;
  const box = node.absoluteBoundingBox;
  let closest = '', best = Infinity;
  if (box) for (const other of labels) {
    const b = other.absoluteBoundingBox;
    if (!b) continue;
    const dy = Math.abs(b.y + b.height / 2 - box.y - box.height / 2);
    const gap = box.y - b.y - b.height;
    const left = box.x - b.x - b.width;
    const dx = Math.min(Math.abs(b.x - box.x), Math.abs(b.x + b.width / 2 - box.x - box.width / 2));
    const score = dy < 10 && left >= -1 && left < 350 ? dy + left / 25
      : gap >= -2 && gap < 34 && dx < 55 ? 20 + dx / 3 + gap : Infinity;
    if (score < best) {
      best = score;
      closest = fieldLabel(other.characters);
    }
  }
  return closest || 'Сумма';
}

function scanFrame(frame: FrameNode, register = true) {
  const texts = frame.findAllWithCriteria({ types: ['TEXT'] })
    .filter(node => visible(node, frame)).sort(order);
  const labels = texts.filter(t => t.characters.length < 60 && fieldLabel(t.characters));
  const amounts = [];
  for (const node of texts) {
    const text = node.characters;
    for (const value of findAmounts(text)) {
      if (register) targets.set(node.id, { node, frame, text });
      amounts.push({ ...value, layerId: node.id, label: caption(node, value.start, labels) });
    }
  }
  return { id: frame.id, name: frame.name, textCount: texts.length, amounts };
}

function isPreview() {
  const selected = figma.currentPage.selection;
  return page.id === figma.currentPage.id && !!highlighted && selected.length === 1 && selected[0].id === highlighted.id;
}

function restore() {
  if (isPreview()) {
    highlighted = undefined;
    page.selection = original.filter(node => !node.removed);
  }
  highlighted = undefined;
}

function unchanged() {
  const selected = figma.currentPage.selection;
  return page.id === figma.currentPage.id && selected.length === original.length &&
    selected.every((n, i) => original[i].id === n.id);
}

// Keep exact visible text in plugin memory only, including captions and
// non-money text that could change without changing parsed amount ranges.
function fingerprint(roots: FrameNode[]) {
  return JSON.stringify(roots.map(frame => frame.findAllWithCriteria({types:['TEXT']})
    .filter(node => visible(node, frame))
    .map(node => [node.id, node.parent?.id, node.characters])));
}

function scan() {
  revision++;
  previousCopies = [];
  snapshot = [];
  originalText = '';
  targets.clear();
  frames = [];
  highlighted = undefined;
  page = figma.currentPage;
  original = [...page.selection];
  try {
    frames = selectedFrames(original);
    snapshot = frames.map(frame => scanFrame(frame));
    originalText = fingerprint(frames);
    figma.ui.postMessage({ type: 'selection', ...(session ? { session, revision } : {}), frames: snapshot });
  } catch {
    targets.clear();
    snapshot = [];
    frames = [];
    figma.ui.postMessage({ type: 'selection', ...(session ? { session } : {}), frames: [], error: 'Состав слоёв изменился. Выберите экраны заново.' });
  }
}

function onSelection() {
  if (!isPreview() && !unchanged()) scan();
}

type ApplyMessage = {
  type: 'apply'; session: string; revision: number; requestId: number;
  confirmed: true; plan: ApplyPlan;
};

async function apply(msg: ApplyMessage) {
  if (!session || msg.session !== session || msg.confirmed !== true
    || !Number.isSafeInteger(msg.requestId) || msg.requestId <= lastRequest) return;
  lastRequest = msg.requestId;
  const reply = (result: object) => {
    if (!closed) figma.ui.postMessage({type:'copyResult', session:msg.session,
      revision:msg.revision, requestId:msg.requestId, ...result});
  };
  if (applying) {
    reply({status:'error', message:'Завершается предыдущая проверка. Повторите попытку.'});
    return;
  }
  applying = true;
  const assertFresh = () => {
    const stale = new Error('Выделение или текст изменились. Обновите выделение и проверьте поля.');
    if (closed || session !== msg.session || revision !== msg.revision || !unchanged()
      || !frames.length || frames.some(frame => frame.removed || !visible(frame))) throw stale;
    const current = selectedFrames(original);
    if (JSON.stringify(current.map(frame => scanFrame(frame, false))) !== JSON.stringify(snapshot)
      || originalText !== fingerprint(current)) throw stale;
  };
  try {
    restore();
    assertFresh();
    const edits = prepare(snapshot, msg.plan);
    const copies = await createCopies(frames.slice(), edits, assertFresh);
    previousCopies = copies;
    // Once verified, a failed viewport action must not prompt another write.
    try { figma.commitUndo(); } catch { /* Figma also commits on plugin close. */ }
    reply({status:'success', frames:copies.length, changes:edits.length});
    try { showOnCanvas(copies); } catch { /* The copies are already complete. */ }
  } catch (error) {
    reply({status:'error', message: error instanceof Error ? error.message :
      'Не удалось создать копию. Обновите выделение.'});
  } finally {
    applying = false;
  }
}

figma.on('selectionchange', onSelection);
figma.on('currentpagechange', scan);
figma.on('close', () => { closed = true; restore(); });
figma.ui.onmessage = (msg: unknown) => {
  if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
  if (msg.type === 'apply') return apply(msg as ApplyMessage);
  if (msg.type === 'showCopies') {
    if ('session' in msg && msg.session === session && previousCopies.length) {
      const available = previousCopies.filter(node => !node.removed);
      if (available.length) showOnCanvas(available);
      else figma.notify('Копии больше нет на странице.');
    }
    return;
  }
  if (msg.type === 'refresh') {
    if ('session' in msg && typeof msg.session === 'string' && session !== msg.session) {
      session = msg.session;
      lastRequest = 0;
    }
    restore();
    scan();
    return;
  }
  if (msg.type === 'clearHighlight') { restore(); return; }
  if (msg.type !== 'overview' && msg.type !== 'highlight' && msg.type !== 'locate') return;
  if (!isPreview() && !unchanged()) { scan(); return; }
  if (msg.type === 'overview') {
    restore();
    const available = frames.filter(f => !f.removed);
    if (available.length) showOnCanvas(available);
    return;
  }
  if (!('layerId' in msg) || typeof msg.layerId !== 'string') return;
  const target = targets.get(msg.layerId);
  if (!target) return;
  const { node, frame, text } = target;
  if (node.removed || frame.removed || !visible(frame) || !visible(node, frame) || node.characters !== text) {
    restore();
    scan();
    return;
  }
  highlighted = node;
  page.selection = [node];
  if (msg.type === 'locate') {
    showOnCanvas([node]);
  }
};
scan();
