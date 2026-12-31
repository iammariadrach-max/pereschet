// Set by the release build. Unit tests without a define use the development API.
declare const __STANDALONE__: boolean;
export const standalone = typeof __STANDALONE__ !== 'undefined' && __STANDALONE__;
export async function post(path:'preview'|'history/list'|'history/save',body:string,signal?:AbortSignal) {
  if (standalone) throw new Error('Local-only build');
  for (let attempt=0; ; attempt++) {
    if (signal?.aborted) throw new Error('cancelled');
    const controller=new AbortController();
    const abort=()=>controller.abort();
    signal?.addEventListener('abort',abort);
    const timer=setTimeout(abort,1800);
    try {
      const response=await fetch('http://localhost:8000/'+path,{
        method:'POST',headers:path==='preview'?{'Content-Type':'application/json'}:
          {'Content-Type':'application/json','X-Pereschet':'history'},
        body,signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error',
      });
      const transient=[408,429,500,502,503,504].includes(response.status);
      if (!transient || attempt===2) {
        const data=response.ok ? await response.json().catch(()=>null) : null;
        return {ok:response.ok,status:response.status,data};
      }
    } catch (error) {
      if (attempt===2 || signal?.aborted) throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
    }
    await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));
  }
}
