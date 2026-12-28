import './review.css';

// Dev tool used while agents edit the game: never let Vite's "full-reload" (triggered by any source edit) wipe
// the page while the owner is typing a comment. Refresh manually after changing the review page itself.
if (import.meta.hot) {
  import.meta.hot.on('vite:beforeFullReload', () => {
    throw new Error('(review page: skipping automatic full reload)');
  });
}

type Status = 'approved' | 'rejected' | 'maybe';
type ClipReview = { status: Status; comment: string; use: string; updatedAt: string };
type RequestItem = { id: string; text: string; createdAt: string; done: boolean };
type ReviewDoc = { pet: string; updatedAt: string | null; clips: Record<string, ClipReview>; requests: RequestItem[] };
type Pet = { id: string; name: string };
type CatalogItem = { id: string; pet: string; clip: string; action: string; actionId: number; taskId: string; duration: number; loop: boolean | null; usedFor: string; meshyPreview?: string };
const statuses: (Status | 'unreviewed')[] = ['unreviewed', 'approved', 'rejected', 'maybe'];
const uses = ['idle','walk','run','sleep','sit','eat','scratch-post','cute/play','sniff','stretch','pounce','get-up','other'];
const views = ['side','three_quarter','front','back','top'];
const stateLabel: Record<string,string> = { cute: 'cute/play', getup: 'get-up' };
const knownNotes: Record<string,string> = {
  'minka|rabbitlie': 'Minka sleep/rabbitlie are standing head-down crouches, not lying down.',
  'minka|liedown': 'Minka liedown ends in a sit with front legs forward.',
  'minka-v2|rabbitlie': 'Minka sleep/rabbitlie are standing head-down crouches, not lying down.',
  'minka-v2|liedown': 'Minka liedown ends in a sit with front legs forward.',
  'binky|sleep': 'Binky sleep is a low crouch but pitched nose-down / rump-up.',
  'binky|getup': 'getup clips start already standing.',
  'minka|getup': 'getup clips start already standing.',
  'minka-v2|getup': 'getup clips start already standing.',
};
const app = document.querySelector<HTMLDivElement>('#review-app')!;
const catalogData = await fetch('/docs/animation-catalog.json').then((r) => r.json()) as { clips: CatalogItem[] };
const pets = await fetch('/__review/pets?catalog=1').then((r) => r.json()) as Pet[];
let pet = pets[0]?.id ?? 'minka';
let doc: ReviewDoc = emptyDoc(pet);
let selected = '';
let filter = 'all';
let view = 'three_quarter';
let speed = '1';
let paused = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let saveState: 'ok'|'saving'|'error' = 'ok';
let summaryOpen = false;
let duration = 1;
let compareSelection: string[] = [];
function emptyDoc(id: string): ReviewDoc { return { pet:id, updatedAt:null, clips:{}, requests:[] }; }
function esc(value: unknown): string { return String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)); }
function getCatalog(id=pet): CatalogItem[] { return catalogData.clips.filter((item) => item.pet === id); }
function metadata(name: string): CatalogItem | undefined { return getCatalog().find((item) => item.clip === name); }
function currentReview(): ClipReview | undefined { return doc.clips[selected]; }
function activeNames(): string[] {
  return getCatalog().map((entry) => entry.clip).filter((name) => {
    const status = doc.clips[name]?.status;
    if (filter === 'all') return true;
    if (filter === 'in-use') return usesFor(name).length > 0;
    return filter === 'unreviewed' ? !status : status === filter;
  });
}
function usesFor(name: string): string[] {
  const profileId = pet === 'minka-v2' ? 'minka-v2' : pet;
  const profile: any = (window as any).__profiles?.[profileId];
  if (profile) return Object.entries(profile.model?.animations ?? {}).filter(([, value]: any) => value.clip === name).map(([key]) => stateLabel[key] ?? key);
  const fallback: Record<string,string[]> = pet === 'minka' ? { idle:['idle'], walk:['walk'], run:['run'], run2:['run'], rabbitlie:['sleep'], eat:['eat'], sit:['sit'], cute:['cute/play'], sniff:['sniff'], getup:['get-up'] } : pet === 'minka-v2' ? { idle:['idle'], walk:['walk'], run2:['run'], liedown:['sleep'], eat:['eat'], sit:['sit'], cute:['cute/play'], sniff:['sniff'], getup:['get-up'] } : { idle:['idle'],walk:['walk'],run:['run'],sleep:['sleep'],eat:['eat'],sit:['sit'],cute:['cute/play'],sniff:['sniff'],getup:['get-up'] };
  return fallback[name] ?? [];
}
function countSummary(): string {
  const names=getCatalog().map((x)=>x.clip); const counts={approved:0,rejected:0,maybe:0,unreviewed:0};
  for (const name of names) counts[doc.clips[name]?.status ?? 'unreviewed']++;
  return `${counts.approved} approved · ${counts.rejected} rejected · ${counts.maybe} maybe · ${counts.unreviewed} unreviewed`;
}
function labelForStatus(status?:Status): string { return status === 'approved'?'Approved':status === 'rejected'?'Rejected':status === 'maybe'?'Maybe':'Unreviewed'; }
function qaUrl(name=selected, which=view): string { return `/?pet=${encodeURIComponent(pet)}&clip=${encodeURIComponent(name)}&view=${encodeURIComponent(which)}&fur=1`; }
function statusClass(status?:Status): string { return status ?? ''; }
/** Update only the small bits of chrome that depend on save state / counts, without rebuilding the page (typing must never re-render). */
function updateChrome(): void {
  const label=saveState==='saving'?'Saving…':saveState==='error'?'Error · local copy kept':'Saved ✓';
  app.querySelectorAll<HTMLElement>('.save-state').forEach((el)=>{el.textContent=label;el.className=`save-state ${saveState}`;});
  const summary=app.querySelector<HTMLElement>('.summary');
  if(summary) summary.innerHTML=`<b>${esc(pets.find((p)=>p.id===pet)?.name ?? pet)}</b> &nbsp; ${countSummary()}`;
}
/** structural=true rebuilds the page (status/use/request changes); comment typing passes false so the textarea keeps focus. */
function saveNow(structural=true): void {
  if (timer) clearTimeout(timer);
  doc.updatedAt = new Date().toISOString();
  localStorage.setItem(`kindred-animation-review:${pet}`, JSON.stringify(doc));
  saveState = 'saving';
  if (structural) render(); else updateChrome();
  const savingPet = pet;
  timer = setTimeout(async () => {
    try {
      const response = await fetch(`/__review/${encodeURIComponent(savingPet)}`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(doc) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const saved = await response.json() as ReviewDoc;
      if (savingPet === pet) doc.updatedAt = saved.updatedAt;   // never replace what the user has typed since
      saveState='ok';
    } catch { saveState='error'; }
    updateChrome();
  }, 600);
}
function setStatus(status: Status): void {
  const prior = doc.clips[selected] ?? { status, comment:'', use:'', updatedAt:'' };
  doc.clips[selected] = { ...prior, status, updatedAt:new Date().toISOString() }; saveNow();
}
function setComment(comment: string): void {
  const prior = doc.clips[selected] ?? { status:'maybe' as Status, comment:'', use:'', updatedAt:'' };
  doc.clips[selected] = { ...prior, comment, updatedAt:new Date().toISOString() }; saveNow(false);
}
function setUse(use: string): void {
  const prior = doc.clips[selected] ?? { status:'maybe' as Status, comment:'', use:'', updatedAt:'' };
  doc.clips[selected] = { ...prior, use, updatedAt:new Date().toISOString() }; saveNow();
}
function formatTime(sec:number):string { return `${Math.floor(sec/60)}:${String(Math.floor(sec%60)).padStart(2,'0')}`; }
function render(): void {
  if (!selected || !getCatalog().some((item)=>item.clip===selected)) selected=getCatalog()[0]?.clip ?? '';
  const entries=getCatalog(); const item=metadata(selected); duration=item?.duration ?? 1;
  const review=currentReview(); const used=usesFor(selected);
  const saveLabel=saveState==='saving'?'Saving…':saveState==='error'?'Error · local copy kept':'Saved ✓';
  const filtered=activeNames();
  const keepFrame=app.querySelector<HTMLIFrameElement>('iframe');
  const keepSrc=keepFrame?.getAttribute('src') ?? '';
  app.innerHTML=`<main class="review-shell">
   <header class="topbar"><div class="brand">Kindred<small>Animation review · dev only</small></div><select class="pet-select" id="pet-select" aria-label="Choose cat">${pets.map((p)=>`<option value="${esc(p.id)}" ${p.id===pet?'selected':''}>${esc(p.name)}</option>`).join('')}</select><div class="summary"><b>${esc(pets.find((p)=>p.id===pet)?.name ?? pet)}</b> &nbsp; ${countSummary()}</div><span class="save-state ${saveState}" id="save-state">${saveLabel}</span></header>
   <div class="toolbar"><div class="filters">${[['all','All'],['unreviewed','Unreviewed'],['approved','Approved'],['rejected','Rejected'],['maybe','Maybe'],['in-use','In use by game']].map(([key,text])=>`<button class="filter ${filter===key?'active':''}" data-filter="${key}">${text}</button>`).join('')}</div><div class="toolbar-actions"><button class="small-btn" id="summary-open">Summary</button><button class="small-btn" id="download-json">Download JSON</button></div></div>
   <div class="workspace">
    <aside class="panel clip-panel"><div class="panel-head"><span>Clips</span><span>${filtered.length} / ${entries.length}</span></div><div class="clip-list">${filtered.length?filtered.map((name)=>{const meta=metadata(name),state=doc.clips[name]?.status;return `<button class="clip-row ${name===selected?'selected':''}" data-clip="${esc(name)}"><span class="clip-num">${esc(meta?.id?.replace('MIN-','').replace('BIN-','') ?? '')}</span><span class="clip-name">${esc(name)}</span><span class="chip ${statusClass(state)}">${labelForStatus(state)}</span></button>`}).join(''):'<div class="empty">No clips in this filter.</div>'}</div></aside>
    <section class="panel preview-panel"><div class="preview-title"><h1>${esc(selected || 'No clips')}</h1><span class="clip-meta">${item?.duration?.toFixed(1) ?? '–'} sec · ${item?.loop===null?'Loop unknown':item?.loop?'Looping':'One-shot'}</span></div><div class="viewer-wrap"><iframe title="Live cat animation preview" src="${esc(qaUrl())}" allow="autoplay"></iframe></div><div class="view-controls">${views.map((v,i)=>`<button class="view-button ${view===v?'active':''}" data-view="${v}">${['Side','¾ view','Front','Back','Top'][i]} <span class="clip-num">${i+1}</span></button>`).join('')}<span class="view-spacer"></span><button class="play-button" id="play-toggle">${paused?'▶ Play':'Ⅱ Pause'} <kbd>Space</kbd></button><button class="speed-button ${speed==='0.25'?'active':''}" data-speed="0.25">0.25×</button><button class="speed-button ${speed==='0.5'?'active':''}" data-speed="0.5">0.5×</button><button class="speed-button ${speed==='1'?'active':''}" data-speed="1">1×</button></div><div class="scrub"><span id="scrub-time">0:00</span><input id="scrub" type="range" min="0" max="${duration}" step="0.01" value="0"><span>${formatTime(duration)}</span></div></section>
    <aside class="panel review-panel"><h2>Review this clip</h2><div class="status-buttons">${(['approved','rejected','maybe'] as Status[]).map((state)=>`<button class="status-button ${state} ${review?.status===state?'active':''}" data-status="${state}">${state==='maybe'?'Maybe':' '+state[0].toUpperCase()+state.slice(1)}</button>`).join('')}</div><label class="field-label">Intended use<select id="use-select"><option value="">Choose use…</option>${uses.map((use)=>`<option value="${esc(use)}" ${review?.use===use?'selected':''}>${esc(use)}</option>`).join('')}</select></label><label class="field-label">Comment<textarea id="comment" placeholder="What works, or what needs changing?">${esc(review?.comment??'')}</textarea></label><div class="meta-card">${item?.meshyPreview ? `<div class="meshy-ref"><img src="${esc(item.meshyPreview)}" alt="Meshy reference preview" width="120" loading="lazy"><small>Meshy's own preview of <b>${esc(item.action ?? "")}</b>: how the library says it should look (on a different character)</small></div>` : ""}<div><strong>Clip:</strong> ${esc(selected)} · ${esc(item?.id??'')}</div><div><strong>Game state:</strong> ${used.length?used.map(esc).join(', '):'Not currently mapped'}</div><div><strong>Meshy:</strong> ${esc(item?.action??'Unknown')} · action ${esc(item?.actionId??'—')}</div><div><strong>Task:</strong> ${esc(item?.taskId??'Unknown')}</div><div><strong>Duration / loop:</strong> ${item?.duration?.toFixed(1)??'—'} sec / ${item?.loop===null?'unknown':item?.loop?'yes':'no'}</div></div>${knownNotes[`${pet}|${selected}`]?`<div class="note-card"><strong>Agent note · observation, not verdict</strong><br>${esc(knownNotes[`${pet}|${selected}`])}</div>`:''}
     <section class="side-section"><div style="display:flex;align-items:center"><h3 class="box-title">Requests</h3><span class="save-state ${saveState}">${saveLabel}</span></div><div class="request-add"><input class="request-input" id="request-text" placeholder="e.g. real lying-on-side sleep loop"><button id="add-request">Add</button></div><ul class="request-list">${doc.requests.length?doc.requests.map((request)=>`<li class="request-item"><input type="checkbox" data-request="${esc(request.id)}" ${request.done?'checked':''}><span>${esc(request.text)}</span><button class="small-btn" data-delete-request="${esc(request.id)}" aria-label="Delete request">×</button></li>`).join(''):'<li class="request-item">No requests yet.</li>'}</ul></section>
    </aside>
   </div>  </main>${summaryOpen?summaryMarkup():''}`;
  if (keepFrame && keepSrc===qaUrl()) { const fresh=app.querySelector<HTMLIFrameElement>('iframe'); if (fresh) fresh.replaceWith(keepFrame); }
  bind();
}
function summaryMarkdown(): string {
  const lines=[`# Animation review — ${pets.find((p)=>p.id===pet)?.name??pet}`, '', `Updated: ${doc.updatedAt??'not yet saved'}`, ''];
  const approved=getCatalog().filter((x)=>doc.clips[x.clip]?.status==='approved');
  lines.push('## Approved by intended use');
  if (!approved.length) lines.push('- (none)');
  for (const entry of approved) lines.push(`- **${doc.clips[entry.clip]?.use||'Unassigned'}** — ${entry.clip}${doc.clips[entry.clip]?.comment?`: ${doc.clips[entry.clip].comment}`:''}`);
  lines.push('', '## Rejected'); const rejected=getCatalog().filter((x)=>doc.clips[x.clip]?.status==='rejected');
  if (!rejected.length) lines.push('- (none)'); for (const entry of rejected) lines.push(`- ${entry.clip}${doc.clips[entry.clip]?.comment?`: ${doc.clips[entry.clip].comment}`:''}`);
  lines.push('', '## Maybe / needs work'); const maybe=getCatalog().filter((x)=>doc.clips[x.clip]?.status==='maybe');
  if (!maybe.length) lines.push('- (none)'); for (const entry of maybe) lines.push(`- ${entry.clip}${doc.clips[entry.clip]?.comment?`: ${doc.clips[entry.clip].comment}`:''}`);
  lines.push('', '## Requests'); if (!doc.requests.length) lines.push('- (none)'); for(const request of doc.requests) lines.push(`- [${request.done?'x':' '}] ${request.text}`);
  return lines.join('\n');
}
function summaryMarkup(): string { return `<div class="modal-backdrop" id="modal-backdrop"><section class="modal-card"><header class="modal-head"><h2>Review summary</h2><button class="small-btn" id="summary-close">Close</button></header><p style="color:var(--ui-muted)">Copy this Markdown into a task or notes. It includes all statuses and requests for ${esc(pets.find((p)=>p.id===pet)?.name??pet)}.</p><pre class="markdown-output" id="markdown-output">${esc(summaryMarkdown())}</pre><button class="small-btn" id="copy-summary">Copy Markdown</button></section></div>`; }
function chooseClip(name:string):void { selected=name; paused=false; render(); sendQa({type:'clip',clip:name}); }
function setView(next:string):void { view=next; const frame=app.querySelector<HTMLIFrameElement>('iframe'); if(frame) frame.src=qaUrl(selected,view); render(); }
function bind():void {
  app.querySelector<HTMLSelectElement>('#pet-select')?.addEventListener('change',(event)=>{pet=(event.target as HTMLSelectElement).value; selected=''; filter='all'; compareSelection=[]; void loadDoc();});
  app.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button)=>button.addEventListener('click',()=>{filter=button.dataset.filter??'all';render();}));
  app.querySelectorAll<HTMLButtonElement>('[data-clip]').forEach((button)=>button.addEventListener('click',()=>chooseClip(button.dataset.clip!)));
  app.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button)=>button.addEventListener('click',()=>setView(button.dataset.view!)));
  app.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((button)=>button.addEventListener('click',()=>{speed=button.dataset.speed!;sendQa({type:'speed',speed:Number(speed)});render();}));
  app.querySelectorAll<HTMLButtonElement>('[data-status]').forEach((button)=>button.addEventListener('click',()=>setStatus(button.dataset.status as Status)));
  app.querySelector<HTMLTextAreaElement>('#comment')?.addEventListener('input',(event)=>setComment((event.target as HTMLTextAreaElement).value));
  app.querySelector<HTMLSelectElement>('#use-select')?.addEventListener('change',(event)=>setUse((event.target as HTMLSelectElement).value));
  app.querySelector<HTMLButtonElement>('#play-toggle')?.addEventListener('click',togglePlayback);
  app.querySelector<HTMLInputElement>('#scrub')?.addEventListener('input',(event)=>{const value=Number((event.target as HTMLInputElement).value);app.querySelector('#scrub-time')!.textContent=formatTime(value);sendQa({type:'seek',time:value});});
  app.querySelector<HTMLButtonElement>('#add-request')?.addEventListener('click',addRequest);
  app.querySelector<HTMLInputElement>('#request-text')?.addEventListener('keydown',(event)=>{if(event.key==='Enter')addRequest();});
  app.querySelectorAll<HTMLInputElement>('[data-request]').forEach((input)=>input.addEventListener('change',()=>{const request=doc.requests.find((x)=>x.id===input.dataset.request);if(request){request.done=input.checked;saveNow();}}));
  app.querySelectorAll<HTMLButtonElement>('[data-delete-request]').forEach((button)=>button.addEventListener('click',()=>{doc.requests=doc.requests.filter((x)=>x.id!==button.dataset.deleteRequest);saveNow();}));
  app.querySelector<HTMLButtonElement>('#summary-open')?.addEventListener('click',()=>{summaryOpen=true;render();});
  app.querySelector<HTMLButtonElement>('#summary-close')?.addEventListener('click',()=>{summaryOpen=false;render();});
  app.querySelector<HTMLDivElement>('#modal-backdrop')?.addEventListener('click',(event)=>{if(event.target===event.currentTarget){summaryOpen=false;render();}});
  app.querySelector<HTMLButtonElement>('#copy-summary')?.addEventListener('click',()=>void navigator.clipboard?.writeText(summaryMarkdown()));
  app.querySelector<HTMLButtonElement>('#download-json')?.addEventListener('click',()=>{const blob=new Blob([JSON.stringify(doc,null,2)+'\n'],{type:'application/json'});const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=`${pet}-animation-review.json`;link.click();URL.revokeObjectURL(link.href);});
  document.removeEventListener('keydown',onKey);
  document.addEventListener('keydown',onKey);
}
function sendQa(message:Record<string,unknown>):void { app.querySelector<HTMLIFrameElement>('iframe')?.contentWindow?.postMessage({source:'kindred-review',...message},location.origin); }
function togglePlayback():void { paused=!paused;sendQa({type:paused?'pause':'play'});render(); }
function addRequest():void {const input=app.querySelector<HTMLInputElement>('#request-text');const text=input?.value.trim();if(!text)return;doc.requests.push({id:crypto.randomUUID(),text,createdAt:new Date().toISOString(),done:false});saveNow();}
/** Deliberately NO keyboard shortcuts: this page is mostly typing comments. */
function onKey(_event:KeyboardEvent):void {}
async function loadDoc():Promise<void>{
  const local=localStorage.getItem(`kindred-animation-review:${pet}`); if(local){try{doc=JSON.parse(local) as ReviewDoc;}catch{doc=emptyDoc(pet);}}
  try{const response=await fetch(`/__review/${encodeURIComponent(pet)}`);if(!response.ok)throw new Error();const remote=await response.json() as ReviewDoc;doc=remote;localStorage.setItem(`kindred-animation-review:${pet}`,JSON.stringify(doc));saveState='ok';}
  catch{saveState=local?'error':'error';}
  selected=getCatalog()[0]?.clip??'';
  render();
}
window.addEventListener('message',(event)=>{if(event.origin!==location.origin||event.data?.source!=='kindred-qa')return;if(event.data.type==='ready'){duration=Number(event.data.duration)||duration;setTimeout(()=>{sendQa({type:'clip',clip:selected});sendQa({type:'speed',speed:Number(speed)});},500);}});
void loadDoc();
