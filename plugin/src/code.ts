import {sha256} from 'js-sha256';
import {mergeRows,valid,type Row} from './history';
import { caption, labelCandidate } from './localCaption';
import { makeDemo } from './demo';
import { createCopies } from './copy';
import { prepare, type ApplyPlan } from './plan';
import type { Frame } from './messages';
import { findAmounts } from './money';

const panelWidth = 390, panelHeight = 590;
const viewport = figma.viewport;
// Let Figma place the window inside the editor, independently of canvas pan and zoom.
figma.showUI(__html__, { width: panelWidth, height: panelHeight });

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
// A manual refresh invalidates outstanding copy plans. Only a strictly identical
// scan can keep the form and its local history channel alive across that refresh.
let draftRevision = 0;
let scanScope = '';
let lastRequest = 0;
let snapshot: Frame[] = [];
let previousCopies: FrameNode[] = [];
// Only track the exact selection made by the result switcher. A manual
// selection starts a fresh scan, and closing leaves the chosen frames selected.
let inspecting: SceneNode[] | null = null;
function matchesInspection() {
  if (!inspecting || page.id !== figma.currentPage.id) return false;
  const ids = new Set(inspecting.filter(n=>!n.removed).map(n=>n.id));
  const selected = page.selection;
  return selected.length === inspecting.length && selected.every(n=>ids.has(n.id));
}
function expand() {
  if (!inspecting) return;
  inspecting = null;
  figma.ui.resize(panelWidth, panelHeight);
}
function inspectResult(target: 'copies' | 'originals' | 'return') {
  if (!previousCopies.length || closed || applying) return;
  if (!(inspecting ? matchesInspection() : unchanged())) { scan(); return; }
  const copies = target === 'copies';
  const selection = copies ? previousCopies : original;
  const nodes = copies ? previousCopies : frames;
  const onPage = (node: SceneNode) => {
    if (node.removed || !visible(node)) return false;
    let parent = node.parent;
    while (parent && parent.type !== 'PAGE') parent = parent.parent;
    return parent?.id === page.id;
  };
  if (!selection.every(onPage) || !nodes.every(onPage)) {
    if (!copies) scan();
    figma.notify(copies ? 'Не все копии доступны на этой странице.' : 'Исходные экраны изменились. Проверьте выделение.');
    return;
  }
  try {
    if (target === 'return') {
      page.selection = original;
      expand();
    } else {
      inspecting = selection.slice();
      page.selection = selection;
      figma.ui.resize(panelWidth, 100);
    }
    figma.ui.postMessage({type:'resultView',session,revision,target});
    // A compact toolbar no longer takes up a full column next to the frames.
    if (target === 'return') showOnCanvas(nodes);
    else viewport.scrollAndZoomIntoView(nodes);
  } catch {
    // Navigation must never trigger another copy operation.
    figma.notify('Не удалось показать все экраны. Проверьте выделение на холсте.');
  }
}
let buildingDemo=false;
async function demo() {
  const start=revision, owner=session;
  const current=()=>!closed && session===owner && revision===start;
  buildingDemo=true;
  try {
    const created=await makeDemo(page,current);
    if (created) {
      try { figma.commitUndo(); showOnCanvas(created); } catch { /* selection remains usable */ }
    }
  } catch (err) {
    if (current()) figma.notify(err instanceof Error && err.message.startsWith('Проверьте страницу.')
      ? err.message : 'Не удалось создать демо. Проверьте доступ к редактированию и шрифт Inter.');
  } finally {
    buildingDemo=false;
    if (current()) scan();
  }
}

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

function scanFrame(frame: FrameNode, register = true) {
  const texts = frame.findAllWithCriteria({ types: ['TEXT'] })
    .filter(node => visible(node, frame)).sort(order);
  const layers = texts.map(node => ({ node, values: findAmounts(node.characters) }));
  const labels = [];
  for (const {node, values} of layers) {
    if (!values.length) labels.push(...labelCandidate(node));
  }
  const amounts = [];
  for (const {node, values} of layers) {
    const text = node.characters;
    let previousEnd = 0;
    for (const value of values) {
      if (register) targets.set(node.id, { node, frame, text });
      amounts.push({ ...value, layerId: node.id, label: caption(node, text.slice(previousEnd, value.start), labels, values.length===1) });
      previousEnd = value.end;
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

function scan(keepDraft = false) {
  expand();
  const priorSnapshot = snapshot;
  const priorText = originalText;
  const priorScope = scanScope;
  scanScope = '';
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
    scanScope = JSON.stringify([figma.root?.name, page.id, page.name, original.map(n => n.id)]);
    const sameDraft = keepDraft && priorScope === scanScope && priorText === originalText
      && snapshot.length > 0 && JSON.stringify(priorSnapshot) === JSON.stringify(snapshot);
    if (!sameDraft) draftRevision = revision;
    figma.ui.postMessage({ type: 'selection', ...(session ? { session, revision } : {}),
      ...(!original.length && page.children?.length===0 ? {canDemo:true} : {}),
      ...(keepDraft ? {draftRevision} : {}), frames: snapshot });
  } catch {
    targets.clear();
    snapshot = [];
    frames = [];
    figma.ui.postMessage({ type: 'selection', ...(session ? { session } : {}), frames: [], error: 'Состав слоёв изменился. Выберите экраны заново.' });
  }
}

function onSelection() {
  if (inspecting ? !matchesInspection() : !isPreview() && !unchanged()) scan();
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

type HistoryMessage = {
  type:'history'; session:string; revision:number; token:string;
  action:'open'|'fresh'|'put'; row?:Row; scenario?:string;
};
let openedScope='';
let storageQueue = Promise.resolve();
async function handleHistory(msg:HistoryMessage) {
  if (!session || session!==msg.session || closed || !/^[a-f0-9]{32}$/.test(msg.token)) return;
  const reply=(value:object)=>{
    if (!closed) figma.ui.postMessage({type:'historyReply',session:msg.session,revision:msg.revision,token:msg.token,...value});
  };
  try {
    if (draftRevision!==msg.revision || !snapshot.length) return reply({error:'stale'});
    const scope=JSON.stringify([figma.root.name,page.id,page.name]);
    if (msg.action==='fresh') {
      restore();
      if (openedScope!==scope || !unchanged() || originalText!==fingerprint(selectedFrames(original)) ||
          JSON.stringify(selectedFrames(original).map(f=>scanFrame(f,false)))!==JSON.stringify(snapshot)) {
        return reply({error:'stale'});
      }
      return reply({ok:true});
    }
    if (!figma.pluginId) return reply({error:'no-id'});
    const storage=figma.clientStorage;
    let seed=await storage.getAsync('history.seed');
    if (!seed) {
      seed=msg.token;
      await storage.setAsync('history.seed',seed);
    }
    if (draftRevision!==msg.revision || closed) return reply({error:'stale'});
    const scenario=sha256(JSON.stringify([seed,figma.root.name,page.id,page.name,snapshot.map(f=>f.id).sort()]));
    const key='history.'+scenario;
    const signature=sha256(JSON.stringify([seed,snapshot,originalText]));
    const stored=await storage.getAsync(key);
    const rows:Row[]=Array.isArray(stored)?mergeRows([],stored):[];
    if (msg.action==='open') {
      openedScope=scope;
      return reply({scenario,snapshot:signature,rows});
    }
    if (msg.scenario!==scenario || msg.action!=='put' || !msg.row || !valid(msg.row.entry) ||
        typeof msg.row.pending!=='boolean' || (msg.row.pending && msg.row.entry.snapshot!==signature)) {
      return reply({error:'invalid'});
    }
    await storage.setAsync(key,mergeRows(rows,[msg.row]));
    reply({ok:true});
  } catch { reply({error:'storage'}); }
}

figma.on('selectionchange', onSelection);
figma.on('currentpagechange', () => scan());
figma.on('close', () => { closed = true; restore(); });
figma.ui.onmessage = (msg: unknown) => {
  if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
  if (msg.type==='demo') {
    if (!session || buildingDemo || applying || closed || original.length ||
      !('session' in msg) || msg.session!==session || !('revision' in msg) || msg.revision!==revision ||
      !('confirmed' in msg) || msg.confirmed!==true) return;
    return demo();
  }
  if (msg.type === 'history') {
    storageQueue=storageQueue.then(()=>handleHistory(msg as HistoryMessage));
    return storageQueue;
  }
  if (inspecting && msg.type !== 'resultView' && msg.type !== 'refresh') return;
  if (msg.type === 'apply') return apply(msg as ApplyMessage);
  if (msg.type === 'resultView') {
    if (session && 'session' in msg && msg.session === session && 'revision' in msg && msg.revision === revision
        && 'target' in msg && (msg.target === 'copies' || msg.target === 'originals' || msg.target === 'return')) {
      inspectResult(msg.target);
    }
    return;
  }
  if (msg.type === 'refresh') {
    const keepDraft = !!session && 'session' in msg && msg.session === session &&
      'keepDraft' in msg && msg.keepDraft === true && !applying;
    if ('session' in msg && typeof msg.session === 'string' && session !== msg.session) {
      session = msg.session;
      lastRequest = 0;
    }
    restore();
    scan(keepDraft);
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
