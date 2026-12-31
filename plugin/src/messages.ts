export type Amount = {
  layerId: string; label: string; raw: string;
  kopecks: number; start: number; end: number;
};
export type Frame = { id: string; name: string; textCount: number; amounts: Amount[] };
export type Scan = { canDemo?:boolean; frames: Frame[]; revision?: number; draftRevision?: number; error?: string };
function isAmount(value: unknown): value is Amount {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<Amount>;
  return typeof a.layerId === 'string' && typeof a.label === 'string' &&
    typeof a.raw === 'string' && Number.isSafeInteger(a.kopecks) &&
    typeof a.start === 'number' && Number.isSafeInteger(a.start) && a.start >= 0 &&
    typeof a.end === 'number' && Number.isSafeInteger(a.end) && a.end > a.start;
}

function isFrame(value: unknown): value is Frame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<Frame>;
  return typeof frame.id === 'string' && typeof frame.name === 'string' &&
    typeof frame.textCount === 'number' && Number.isSafeInteger(frame.textCount) &&
    frame.textCount >= 0 && Array.isArray(frame.amounts) && frame.amounts.every(isAmount);
}

// Figma Desktop can relay events through a nested frame. Correlate replies
// with this UI instance instead of comparing the WindowProxy to window.parent.
export function readScan(event: {data: {pluginMessage?: {type?: string; session?: string; error?: unknown; frames?: unknown; canDemo?:unknown; revision?: number; draftRevision?:number}}}, session: string): Scan | undefined {
  const msg = event.data?.pluginMessage;
  if (msg?.type !== 'selection' || msg.session !== session) return;
  if (typeof msg.error === 'string' && msg.error) return { frames: [], error: msg.error };
  if (Array.isArray(msg.frames) && msg.frames.every(isFrame)) return {
    frames: msg.frames,
    ...(msg.canDemo===true && !msg.frames.length ? {canDemo:true} : {}),
    ...(Number.isSafeInteger(msg.revision) ? {revision: msg.revision} : {}),
    ...(typeof msg.draftRevision==='number' && Number.isSafeInteger(msg.draftRevision)
      && msg.draftRevision>0 && msg.draftRevision<=(msg.revision??0) ? {draftRevision:msg.draftRevision} : {}),
  };
  return { frames: [], error: 'Не удалось прочитать данные слоёв.' };
}
