import { h, icon, pawIcon, pawsText, sprite, fillBar, toast, clamp01, type LgSprite } from './dom';
import { openModal, confirmDialog, closeAllModals, type ModalHandle } from './modal';
import type { Game } from '../game/game';
import { FURNITURE_ITEMS, SHOP } from '../game/shop';
import { boxShelf } from './toybox';
import { labelFor } from '../game/ritual';
import { packLabels } from '../game/packs';
import { ageText, ordinal } from '../game/seasonal';
import { clock, dayKeyOf } from '../platform/clock';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';
import { listKeepsakes, isClip, listMoments, deleteMoment, saveMoment, type Moment } from '../platform/storage';
import { importMemoryPhoto, captureMomentFromFile } from './photo';
import { photoTiles } from './pickers';
import { writeSave, isSaveSuppressed, type MemoryEntry } from '../game/state';
import { ACHIEVEMENTS, type AchievementDef } from '../game/achievements';
import { shareImage } from '../platform/share';
import { runUpdateCheck, updatePending, currentVersionName } from './updateui';
import type { MemoryDef, PetData } from '../types';
import { petAsset } from '../pet/loader';

export interface AppApi {
  pets: { id: string; name: string; hue: string }[];
  switchPet: (id: string) => void;
  /** open the code screen */
  addCat: () => void;
  /** take a cat that was added with a code off this phone; its save stays */
  removeCat: (id: string) => void;
  replayIntro: () => void;
}

export async function restoreKeepsakes(game: Game, current: () => boolean): Promise<void> {
  const room = game.dio.room;
  room.setTvClips([]);
  for (let i = 0; i < 3; i++) room.setFramePhoto(i, null);
  if (!game.save.tvClips?.length && !Object.keys(game.save.framePhotos ?? {}).length) return;
  const all = await listKeepsakes(game.data.id);
  if (!current()) return;
  for (let i = 0; i < 3; i++) {
    const id = game.save.framePhotos?.[`frame-${i+1}`];
    room.setFramePhoto(i, all.find(m => m.id === id && !isClip(m))?.dataUrl ?? null);
  }
  room.setTvClips(all.filter(m => isClip(m) && game.save.tvClips?.includes(m.id)).map(m => m.dataUrl));
}

/** Small keepsake editor for wall frames and the living-room TV queue. */
export function keepsakesSheet(game: Game): void {
  const petId = game.data.id;
  void listKeepsakes(petId).then((moments) => {
    if (isSaveSuppressed(petId)) return;
    const byId = new Map(moments.map((m) => [m.id, m]));
    const frameSlots = [0, 1, 2];
    const thumb = (id?: string): HTMLElement => {
      const m = id ? byId.get(id) : undefined;
      if (m && isClip(m)) return h('span', { class: 'keepsake-thumb empty', html: sprite('lg', 'mem-photo') });
      return m ? h('img', { class: 'keepsake-thumb', src: m.dataUrl, alt: m.title ?? 'Cat photo' }) : h('span', { class: 'keepsake-thumb empty' }, '＋');
    };
    const clipIds = moments.filter(m => isClip(m) && game.save.tvClips?.includes(m.id)).map(m => m.id);
    const photos = moments.filter(m => !isClip(m));
    const frameArea = h('div', { class: 'keepsake-grid' });
    const clipArea = h('div', { class: 'keepsake-clips' });
    const persist = (): void => { writeSave(game.save); game.ev.emit('changed', undefined); };
    const refresh = (): void => {
      frameArea.replaceChildren(...frameSlots.map((slot) => {
        const id = game.save.framePhotos?.[`frame-${slot + 1}`];
        const select = h('select', { class: 'keepsake-select', 'aria-label': `Photo for frame ${slot + 1}` }) as HTMLSelectElement;
        select.disabled = !photos.length;
        select.append(new Option(photos.length ? 'No photo' : 'Empty', ''));
        for (const m of photos) select.append(new Option(m.title || new Date(m.createdAt).toLocaleDateString(), m.id));
        select.value = id && byId.has(id) ? id : '';
        select.addEventListener('change', () => {
          game.save.framePhotos ??= {};
          if (select.value) game.save.framePhotos[`frame-${slot + 1}`] = select.value;
          else delete game.save.framePhotos[`frame-${slot + 1}`];
          persist(); refresh();
        });
        game.dio.room.setFramePhoto(slot, id ? byId.get(id)?.dataUrl ?? null : null);
        return h('div', { class: 'keepsake-card' }, thumb(id), h('label', null, `Frame ${slot + 1}`, select));
      }));
      clipArea.replaceChildren(...moments.filter(isClip).map((m) => {
        const row = h('label', { class: 'keepsake-clip' });
        const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
        input.checked = clipIds.includes(m.id);
        input.addEventListener('change', () => {
          if (input.checked && !clipIds.includes(m.id)) clipIds.push(m.id);
          if (!input.checked) { const i = clipIds.indexOf(m.id); if (i >= 0) clipIds.splice(i, 1); }
          game.save.tvClips = [...clipIds]; persist(); chooseNext();
        });
        row.append(thumb(m.id), h('span', null, m.title || new Date(m.createdAt).toLocaleDateString()), input);
        const remove = h('button', { type:'button', class:'btn ghost small', 'aria-label': `Remove ${m.title || 'video'}`, html: icon('trash'), on: { click: async () => {
          if (!await confirmDialog('Remove clip?', 'Remove this copy from Kindred? Your original video is not affected.', 'Remove', true)) return;
          await deleteMoment(m.id, petId);
          if (isSaveSuppressed(petId)) return;
          moments.splice(moments.indexOf(m), 1); byId.delete(m.id);
          const index = clipIds.indexOf(m.id); if (index !== -1) clipIds.splice(index, 1);
          game.save.tvClips = [...clipIds]; refresh(); chooseNext(); persist();
        } } });
        return h('div',{class:'keepsake-line'},row,remove);
      }));
    };
    const chooseNext = (): void => {
      const eligible = clipIds.map((id) => byId.get(id)).filter((m): m is Moment => !!m && m.dataUrl.startsWith('data:video/'));
      game.dio.room.setTvClips(eligible.map(m => m.dataUrl));
    };
    const input = h('input', { type: 'file', accept: 'video/*', multiple: true, style: 'display:none' }) as HTMLInputElement;
    input.addEventListener('change', async () => {
      const files = [...(input.files ?? [])]; input.value = '';
      for (const file of files) {
        if (!file.type.startsWith('video/') || !document.createElement('video').canPlayType(file.type)) { toast('Choose a playable video, such as MP4.'); continue; }
        if (file.size > 12 * 1024 * 1024) { toast('Choose a clip smaller than 12 MB.'); continue; }
        if (moments.filter(isClip).length >= 6) { toast('Remove a clip before adding another.'); break; }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file);
        }).catch(() => '');
        if (!dataUrl) { toast('Could not read this clip.'); continue; }
        const m: Moment = { id: `${petId}-clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, petId, createdAt: Date.now(), dataUrl, title: file.name };
        if (await saveMoment(m, () => !isSaveSuppressed(petId))) { moments.unshift(m); byId.set(m.id, m); clipIds.push(m.id); game.save.tvClips = [...clipIds]; }
        else toast('Clip not saved. Check free storage.');
      }
      if (isSaveSuppressed(petId)) return;
      refresh(); persist(); chooseNext();
    });
    openModal('sheet', () => [
      h('p', { class: 'keepsake-help' }, 'Choose saved cat photos for the wall. Add short video clips to the TV queue; it shuffles the selected clips while you play.'),
      h('h3', { class: 'keepsake-heading' }, 'Picture frames'), frameArea,
      ...(!photos.length ? [h('p',{class:'keepsake-help'},'Take a photo with Snap to fill these frames.')] : []),
      h('h3', { class: 'keepsake-heading' }, 'TV clips'), h('p',{class:'keepsake-help'},'Up to six clips, 12 MB each.'), clipArea,
      h('button', { class: 'btn primary keepsake-add', on: { click: () => input.click() } }, '＋ Add video clips'), input,
    ], { title: 'Room keepsakes', cls: 'keepsakes-sheet' });
    refresh(); chooseNext();
  });
}

const TYPE_LABEL: Record<string, string> = { story: 'A story', fact: 'A fact', quirk: 'A quirk', photo: 'A photo', voice: 'A voice note' };
const GLYPH: Record<string, LgSprite> = { story: 'mem-story', fact: 'mem-fact', quirk: 'mem-quirk', photo: 'mem-photo', voice: 'mem-voice' };

// ------------------------------------------------------------------ owner-written memories

/** The owner's saved answer for a definition, or undefined while unwritten (an unlocked prompt is not a memory). */
function memEntry(game: Game, def: MemoryDef): MemoryEntry | undefined {
  const e = game.save.memoryEntries[def.id];
  return e && e.text ? e : undefined;
}

/**
 * Photo area of a written card/reader: attached Moment → bundled illustration → category glyph,
 * each level falling back when the previous one is missing or fails to load.
 */
function memPhotoNode(att: Moment | undefined, m: MemoryDef, data: PetData): HTMLElement {
  const glyph = (): HTMLElement => h('div', { class: 'pol-glyph', html: sprite('lg', GLYPH[m.type] ?? 'mem-fact') });
  const bundled = (): HTMLElement => {
    // path is relative to pets/<id>/ (e.g. "memories/prawn.jpg"); a missing file falls back to the glyph
    if (!m.photo) return glyph();
    const img = h('img', { src: petAsset(data, m.photo.replace(/^\.?\//, '')), alt: m.title, class: 'pol-img', loading: 'lazy' });
    img.addEventListener('error', () => img.replaceWith(glyph()));
    return img;
  };
  if (!att) return bundled();
  const img = h('img', { src: att.dataUrl, alt: m.title, class: 'pol-img', loading: 'lazy' });
  img.addEventListener('error', () => img.replaceWith(bundled()));
  return img;
}

/** One Memory Book card. Locked: no title/prompt/image. Unwritten: button + glyph, question only in the editor. Written: button + attachment/bundled/glyph. */
function bookCard(game: Game, m: MemoryDef, o: { unlocked: boolean; entry: MemoryEntry | undefined; moments: Map<string, Moment>; tilt: number; onOpen: () => void }): HTMLElement {
  if (!o.unlocked) {
    return h('figure', { class: 'polaroid locked', style: `--tilt:${o.tilt}deg` },
      h('div', { class: 'pol-photo' }, h('div', { class: 'pol-lock', html: icon('lock') })),
      h('figcaption', null,
        h('div', { class: 'pol-title' }, 'A memory waits…'),
        h('div', { class: 'pol-meta' }, `Bond level ${m.level}`),
      ),
    );
  }
  const att = o.entry?.momentId ? o.moments.get(o.entry.momentId) : undefined;
  const photo = o.entry ? memPhotoNode(att, m, game.data) : h('div', { class: 'pol-glyph', html: sprite('lg', GLYPH[m.type] ?? 'mem-fact') });
  return h('button', {
    type: 'button', class: 'polaroid mem-open', style: `--tilt:${o.tilt}deg`,
    'aria-label': o.entry ? `Read “${m.title}”` : `Write a memory: ${m.title}`,
    on: { click: o.onOpen },
  },
    h('div', { class: 'pol-photo' }, photo),
    h('span', { class: 'pol-cap' },
      h('span', { class: 'pol-title' }, m.title),
      h('span', { class: 'pol-meta' }, o.entry ? TYPE_LABEL[m.type] ?? 'A memory' : 'Write a memory'),
    ),
  );
}

/** Read one written memory: the owner's text (rendered as text nodes, line breaks preserved) + Edit memory / Close. */
function memoryReader(game: Game, def: MemoryDef, entry: MemoryEntry, moments: Map<string, Moment>, changed: (moment?: Moment) => void): void {
  const att = entry.momentId ? moments.get(entry.momentId) : undefined;
  openModal('center', (mh) => [
    h('div', { class: 'memcard' },
      h('div', { class: 'kicker' }, def.title),
      h('figure', { class: 'polaroid', style: '--tilt:-2.5deg' },
        h('div', { class: 'pol-photo' }, memPhotoNode(att, def, game.data)),
        h('figcaption', null,
          h('div', { class: 'pol-title' }, def.title),
          h('div', { class: 'pol-meta' }, TYPE_LABEL[def.type] ?? 'A memory'),
        ),
      ),
      h('p', { class: 'mem-answer' }, entry.text),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', on: { click: () => { audio.click(); mh.close(); void memoryEditor(game, def, changed, moments); } } }, 'Edit memory'),
        h('button', { class: 'btn ghost', on: { click: () => { audio.click(); mh.close(); } } }, 'Close'),
      ),
    ),
  ], { cls: 'memory' });
}

/**
 * Write or edit one memory answer. Nothing is written until a successful submit: a staged photo
 * (if any) is saved first, then the entry is committed synchronously and the save written.
 * `alive()` guards every async step against a closed sheet, a pet switch or an in-flight reset;
 * a forced close before the entry commits removes any Moment this session created.
 */
export function memoryEditor(game: Game, def: MemoryDef, onSaved?: (moment?: Moment) => void, momentsIn?: Map<string, Moment>): Promise<void> {
  return new Promise((resolve) => {
    const petId = game.data.id;
    let closed = false;
    let saving = false;
    let committed = false;
    let staged: File | null = null;
    let pendingMoment: Moment | null = null; // a Moment this session created; removed if the entry never commits
    const alive = (): boolean => !closed && !isSaveSuppressed(petId);
    const existing = memEntry(game, def);

    const titleId = `mem-title-${petId}-${def.id}`;
    const heading = h('h2', { class: 'center-title', id: titleId }, existing ? 'Edit memory' : 'Write a memory');
    const taId = `mem-ta-${petId}-${def.id}`;
    const ta = h('textarea', { id: taId, maxlength: '2000', rows: '6', placeholder: 'Write what you remember…' }) as HTMLTextAreaElement;
    if (existing) ta.value = existing.text; // .value on edit; trimmed on submit, internal line breaks kept
    const status = h('p', { class: 'mem-status', 'aria-live': 'polite', role: 'status' });
    const setStatus = (msg: string, isError = false): void => {
      status.textContent = msg;
      status.classList.toggle('err', isError);
    };

    // ---- optional photo: staged only, saved with the answer on submit.
    // The picker is offered only while the memory has no resolvable attachment, so editing can
    // never silently replace (and orphan) an existing photo; that happens via the album's delete.
    const photoBox = h('div', { class: 'mem-photo-row', style: 'display:none' });
    const isFirst = [...game.data.memories].sort((a, b) => a.level - b.level)[0]?.id === def.id;
    const tiles = photoTiles({ max: 1, addLabel: 'Add photo', label: 'Photo', hint: isFirst ? `Your earliest photo of ${game.data.name}, if you have one.` : 'Optional', onChange: (f) => { staged = f[0] ?? null; setStatus(''); } });
    photoBox.append(h('span', { class: 'mem-photo-lab' }, 'Photo', h('small', null, 'optional')), tiles.el);
    // A cache miss is not proof that the attachment was deleted from the album.
    const attachedId = existing?.momentId;
    if (!attachedId) photoBox.style.display = '';
    else if (!momentsIn?.has(attachedId)) {
      void listMoments(petId).then((list) => {
        if (alive() && !list.some((x) => x.id === attachedId)) photoBox.style.display = '';
      });
    }
    const setBusy = (busy: boolean): void => {
      ta.disabled = busy;
      tiles.setBusy(busy);
      saveBtn.toggleAttribute('disabled', busy);
      cancelBtn.toggleAttribute('disabled', busy);
    };

    const submit = async (): Promise<void> => {
      if (saving) return; // a second submit cannot race the first
      const text = ta.value.trim();
      if (!text) {
        setStatus('Please write something first.', true);
        ta.focus();
        return;
      }
      if (text.length > 2000) {
        setStatus('Please keep your memory under 2,000 characters.', true);
        return;
      }
      saving = true;
      setBusy(true);
      setStatus('');
      let moment: Moment | undefined;
      if (staged) {
        setStatus('Saving your photo…');
        try {
          moment = await importMemoryPhoto(staged, petId, alive);
        } catch {
          if (alive()) {
            setStatus('Could not save the photo. Try again, or remove it and save the text alone.', true);
            saving = false;
            setBusy(false);
          }
          return;
        }
        if (!moment) {
          saving = false; // aborted (stale): nothing was written
          setBusy(false);
          return;
        }
        pendingMoment = moment;
      }
      if (!alive()) {
        // closed / switched / reset mid-save: never write the entry; clean up the Moment if one was created
        if (pendingMoment) {
          void deleteMoment(pendingMoment.id, petId);
          pendingMoment = null;
        }
        saving = false;
        setBusy(false);
        return;
      }
      // ---- commit: entry synchronously, then the save; a failed write restores the previous entry
      const prev = game.save.memoryEntries[def.id];
      const entry: MemoryEntry = { text };
      const momentId = moment?.id ?? prev?.momentId; // editing text keeps the existing attachment; album deletes are handled in the album
      if (momentId) entry.momentId = momentId;
      game.save.memoryEntries[def.id] = entry;
      if (!writeSave(game.save)) {
        if (prev) game.save.memoryEntries[def.id] = prev;
        else delete game.save.memoryEntries[def.id];
        if (moment) {
          pendingMoment = null;
          void deleteMoment(moment.id, petId);
        }
        if (alive()) {
          setStatus('Could not save your memory. Your text is safe — please try again.', true);
          saving = false;
          setBusy(false);
        }
        return;
      }
      committed = true;
      pendingMoment = null;
      saving = false;
      setBusy(false);
      if (alive()) {
        audio.click();
        m.close(); // onClose resolves
        onSaved?.(moment); // refresh the open book (grid + count) without reopening it
      }
    };

    const saveBtn = h('button', { type: 'submit', class: 'btn primary', on: { click: (e) => { e.preventDefault(); void submit(); } } }, 'Save memory');
    const cancelBtn = h('button', { type: 'button', class: 'btn ghost', on: { click: () => { if (!saving) { audio.click(); m.close(); } } } }, existing ? 'Cancel' : 'Not now');

    const form = h('form', {
      class: 'mem-form', novalidate: true,
      on: { submit: (e) => { e.preventDefault(); void submit(); } },
    },
      h('div', { class: 'mem-def' }, h('b', null, def.title), h('p', { class: 'mem-q' }, def.prompt)),
      h('label', { for: taId }, 'Your memory'),
      ta,
      photoBox,
      status,
      h('div', { class: 'btn-row' }, cancelBtn, saveBtn),
    );

    const m: ModalHandle = openModal('center', () => [heading, form], {
      cls: 'mem-editor',
      dismissable: false,
      onClose: () => {
        closed = true;
        // a forced close before the entry committed must not leave an orphan Moment behind
        if (pendingMoment && !committed) {
          void deleteMoment(pendingMoment.id, petId);
          pendingMoment = null;
        }
        resolve();
      },
    });
    m.el.querySelector('.panel')?.setAttribute('aria-labelledby', titleId);
  });
}

// ------------------------------------------------------------------ feed
export function foodSheet(game: Game): void {
  const L = packLabels(game.data.speciesPack);
  const m = openModal('sheet', () => [
    h('p', { class: 'sub' }, `${game.data.name} is feeling ${game.mood.word.toLowerCase()}. What shall it be?`),
    h('div', { class: 'cards2' },
      game.foods.map((f) =>
        h('button', { class: `choice ${f.fav ? 'fav' : ''}`, on: { click: () => choose(f.id) } },
          f.fav ? h('span', { class: 'ribbon' }, 'Favourite') : f.bland ? h('span', { class: 'ribbon' }, 'Free') : null,
          h('span', { class: 'big-emoji', html: sprite('lg', f.sprite) }),
          h('b', null, f.name),
          h('small', null, f.bland ? 'Plain · never refused' : f.fav ? 'Big bonus' : 'Tasty'),
          h('span', { class: 'price', html: f.price > 0 ? pawsText(f.price) : 'Free' }),
        ),
      ),
    ),
  ], { title: `${L.feed} ${game.data.name}` });
  function choose(id: string): void {
    const food = game.foods.find((f) => f.id === id)!;
    audio.click();
    m.close();
    const r = game.feed(food);
    if (r === 'full') toast(`${game.data.name} is absolutely full.`);
  }
}

// ------------------------------------------------------------------ ritual
export function ritualSheet(game: Game): void {
  const s = game.save;
  const st = s.streak;
  const days: HTMLElement[] = [];
  const today = clock.date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = dayKeyOf(d);
    days.push(h('i', { class: `day ${s.stamps.includes(key) ? 'on' : ''} ${i === 0 ? 'today' : ''}`, title: key, html: s.stamps.includes(key) ? pawIcon('ico') : '' }));
  }
  openModal('sheet', () => [
    h('div', { class: 'streak-row' },
      h('div', { class: 'streak-big', html: icon('flame', 'ico xl') + `<b>${st.count}</b><small>day streak</small>` }),
      h('div', { class: 'streak-note' }, `Cosy days left this week: ${st.graceLeft}.`, h('br'), 'Missing a day never resets your flame.'),
    ),
    h('div', { class: 'tasks' },
      s.ritual.tasks.map((t) =>
        h('div', { class: `task ${t.done ? 'done' : ''}` },
          h('span', { class: 'tick', html: t.done ? icon('check') : '' }),
          h('div', { class: 'task-main' },
            h('b', null, labelFor(t.id, game.data.name, game.data.favourites.food, game.data.pronoun === 'he' ? 'his' : game.data.pronoun === 'they' ? 'their' : 'her')),
            fillBar(clamp01(t.progress / t.target)),
          ),
        ),
      ),
    ),
    h('div', { class: 'bonus', html: s.ritual.bonusClaimed ? `All done today — bonus claimed ${pawIcon('inline')}` : `Finish all three for a bonus: +${pawsText(20)} and a calendar stamp.` }),
    h('div', { class: 'cal-title' }, 'Last two weeks'),
    h('div', { class: 'cal' }, days),
  ], { title: 'Daily Ritual' });
}

// ------------------------------------------------------------------ shop
export function shopSheet(game: Game, place?: (key: typeof FURNITURE_ITEMS[keyof typeof FURNITURE_ITEMS])=>void): void {
  let furniture = game.mode === 'edit';
  const care = ['furn-water','furn-coral','furn-fountain','furn-cat-tree','furn-toy-basket'];
  const s = game.save;
  const m = openModal('sheet', () => build(), { title: 'The Corner Shop' });
  function build(): Node[] {
    const categories = [
      ['furniture', 'Furniture'], ['wallpaper', 'Wallpapers'], ['carpet', 'Carpets'],
      ['fabric', 'Sofa fabric'], ['wood', 'Wood finish'], ['light', 'Lighting'], ['bowl', 'Bowls'],
    ] as const;
    const items = SHOP.filter(i=>furniture !== (i.kind==='bowl' || care.includes(i.id)));
    return [
      h('div',{class:'btn-row'}, ['Cat objects','Furniture'].map((label,i)=>h('button',{class:`btn ${!!i===furniture?'primary':'ghost'}`,'aria-pressed':String(!!i===furniture),on:{click:()=>{furniture=!!i;refresh();}}},label))),
      h('div', { class: 'shop-bal' }, h('span', { html: icon('coin') }), h('b', null, String(s.pawprints)), 'Pawprints'),
      ...(!furniture && game.mode==='home' ? [h('button',{class:'btn ghost',on:{click:()=>{m.close();foodSheet(game);}}},'Food · choose a meal')] : []),
      ...categories.filter(([k])=>items.some(i=>i.kind===k)).map(([k, title]) =>
        h('div', { class: 'shop-sec' },
          h('h3', null, h('span', { html: sprite('lg', ('shop-' + k) as LgSprite) }), !furniture && k==='furniture' ? 'Care & play' : title),
          h('div', { class: 'shop-grid' },
            items.filter((i) => i.kind === k).map((it) => {
              const owned = s.shop.owned.includes(it.id);
              const eq = k === 'wallpaper' ? s.room.look.wallpaper === it.id.slice(5)
                : k === 'carpet' ? s.room.look.carpet === it.id.slice(7)
                  : k === 'fabric' ? s.room.look.fabric === it.id.slice(7)
                    : k === 'wood' ? s.room.look.wood === it.id.slice(5)
                      : k === 'light' ? s.room.look.light === it.id.slice(6)
                        : k === 'bowl' ? s.shop.bowl === it.id
                          : game.dio.room.isPresent(FURNITURE_ITEMS[it.id as keyof typeof FURNITURE_ITEMS]);
              const locked=!owned && game.level<(it.level??0);
              return h('button', { class: `shop-item ${eq ? 'eq' : ''}`, disabled:locked, on: { click: () => act(it.id) } },
                h('i', { class: 'swatch', style: `background:${it.swatch}` }),
                h('b', null, it.name),
                h('small', null, it.blurb),
                h('span', { class: 'price', html: locked ? `${sprite('sm','lock')} Level ${it.level}` : eq ? 'Using' : owned ? k==='furniture'?'Place':'Use' : pawsText(it.price) }),
              );
            }),
          ),
        ),
      ),
      ...(furniture ? [] : [
        boxShelf(game, refresh),
      ]),
    ];
  }
  function refresh(): void {
    m.body.replaceChildren(...build());
  }
  async function act(id: string): Promise<void> {
    const owned=s.shop.owned.includes(id);
    if (!game.buyShopItem(id)) return;
    refresh();
    const key=FURNITURE_ITEMS[id as keyof typeof FURNITURE_ITEMS];
    if (key && place && (owned || await confirmDialog('Place now?', 'Your purchase is in Storage. Place it in build mode?', 'Place now'))) {
      m.close(); place(key);
    }
  }
}

// ------------------------------------------------------------------ profile + household
export function profileSheet(game: Game, app: AppApi): void {
  const d = game.data;
  const T = d.traits;
  const row = (label: string, v: number, rose = false): HTMLElement => h('div', { class: 'trait' }, h('span', null, label), fillBar(v / 100, rose));
  const age = ageText(d, clock.date());
  // Birthday-based age wins; otherwise fall back to the age answered at onboarding (a snapshot).
  const reported = game.save.reportedAgeYears;
  const ageLine = age
    ? age
    : reported !== null
      ? reported === 0
        ? 'Age when added: under 1 year'
        : `Age when added: ${reported} year${reported === 1 ? '' : 's'}`
      : null;
  openModal('sheet', (m) => [
    h('div', { class: 'profile-head' },
      h('div', { class: 'avatar big' }, d.name[0]),
      h('div', null, h('h3', null, d.name), d.breed ? h('div', { class: 'sub' }, d.breed) : null, ageLine ? h('div', { class: 'sub' }, ageLine) : null),
    ),
    d.tagline ? h('p', { class: 'tagline' }, `“${d.tagline}”`) : null,
    h('div', { class: 'traits' }, row('Energy', T.energy), row('Affection', T.affection, true), row('Appetite', T.appetite), row('Curiosity', T.curiosity), row('Sass', T.sass)),
    h('div', { class: 'favs' },
      h('span', null, `Loves: ${d.favourites.food}`),
      d.favourites.toy ? h('span', null, d.favourites.toy) : null,
      d.favourites.napSpot ? h('span', null, d.favourites.napSpot) : null,
    ),
    d.owners.length ? h('div', { class: 'sub center' }, `Looked after by ${d.owners.join(' & ')}`) : null,
    h('div', { class: 'household' },
      h('h3', null, 'Household'),
      app.pets.length > 1 ? h('div', { class: 'household-row' },
        app.pets.map((p) =>
          h('button', { class: `hh-pet ${p.id === d.id ? 'cur' : ''}`, on: { click: () => { m.close(); if (p.id !== d.id) app.switchPet(p.id); } } },
            h('span', { class: 'avatar', style: `background:${p.hue}` }, p.name[0]),
            h('small', null, p.name),
          ),
        ),
      ) : null,
      h('div', { class: 'hh-tools' },
        h('button', { class: 'btn ghost', on: { click: () => { audio.click(); m.close(); app.addCat(); } } }, 'Redeem a code'),
        d.files ? h('button', { class: 'btn ghost', on: { click: () => {
          audio.click();
          void confirmDialog(`Take ${d.name} off this phone?`, `${d.name}’s memories stay here. You’ll need a new code to bring ${d.name} back.`, 'Take off', true).then((yes) => { if (yes) { m.close(); app.removeCat(d.id); } });
        } } }, `Remove ${d.name}`) : null,
      ),
    ),
  ], { title: 'Meet ' + d.name });
}

// ------------------------------------------------------------------ settings
export function settingsSheet(game: Game, app: AppApi): void {
  const s = game.settings;
  const toggle = (label: string, sub: string, key: 'sound' | 'haptics' | 'fur' | 'notifications'): HTMLElement => {
    const input = h('input', { type: 'checkbox', class: 'switch' }) as HTMLInputElement;
    input.checked = s[key];
    input.addEventListener('change', () => {
      game.setSetting(key, input.checked);
      audio.click();
      haptics.tick();
    });
    return h('label', { class: 'set-row' }, h('div', null, h('b', null, label), h('small', null, sub)), input);
  };
  openModal('sheet', (m) => [
    toggle('Sound', 'Purrs, chimes and little meows', 'sound'),
    toggle('Haptics', 'Gentle buzzes when you stroke or play', 'haptics'),
    toggle('Fur', 'Soft downy coat', 'fur'),
    toggle('Notifications', 'A few gentle reminders from your pet, now and then', 'notifications'),
    (() => {
      const pend = updatePending();
      const ver = currentVersionName();
      return h('div', { class: `set-row button update-row${pend ? ' has-update' : ''}` },
        h('span', { class: 'row-ico', html: sprite('sm', pend ? 'update' : 'refresh') }),
        h('div', null, h('b', null, pend ? `Kindred ${pend.versionName} is ready` : 'Check for updates'), h('small', null, pend ? 'Tap Update to download and install it' : ver ? `You have Kindred ${ver}` : 'Look for a newer Kindred version')),
        h('button', { class: `btn small ${pend ? 'primary' : 'ghost'}`, on: { click: () => { audio.click(); void runUpdateCheck(); } } }, pend ? 'Update' : 'Check'));
    })(),
    h('div', { class: 'set-row button' }, h('div', null, h('b', null, 'Replay the unboxing'), h('small', null, 'See your cat climb out of the crate again')), h('button', { class: 'btn small ghost', on: { click: () => { m.close(); app.replayIntro(); } } }, 'Replay')),
    h('div', { class: 'set-row button' }, h('div', null, h('b', null, 'Reset everything'), h('small', null, `Forget ${game.data.name}'s progress on this device`)), h('button', { class: 'btn small danger', on: { click: () => void doReset() } }, 'Reset')),
    h('div', { class: 'about' },
      h('b', null, 'Kindred'),
      h('p', null, `A keepsake of ${game.data.name}. Made with love${game.data.owners.length ? ' for ' + game.data.owners.join(' & ') : ''}. Your pet is never sad for long, and nothing here ever expires.`),
      h('a', { class: 'about-link', href: 'https://hapitech.dev/kindred/', target: '_blank', rel: 'noopener noreferrer' }, 'Visit Kindred online'),
      h('small', null, 'Prototype v0.1 · fonts Fraunces, Nunito, Caveat (SIL OFL)'),
    ),
  ], { title: 'Settings' });
  async function doReset(): Promise<void> {
    const ok = await confirmDialog('Reset everything?', `${game.data.name}'s bond, Pawprints and Moments on this device will be erased. This cannot be undone.`, 'Yes, reset', true);
    if (ok) void game.resetAll();
  }
}

/**
 * Gentle reminder to add the earliest photo for the first memory ("Hello, <name>"). Shown at most
 * once every three days, only when that memory is written but has no photo yet. "Not now" snoozes it.
 */
export function nudgeEarliestPhoto(game: Game, isActive: () => boolean = () => true): Promise<void> {
  return new Promise((resolve) => {
    const first = [...game.data.memories].sort((a, b) => a.level - b.level)[0];
    const entry = first ? game.save.memoryEntries[first.id] : undefined;
    if (game.data.memorial || !first || !entry || entry.momentId || Date.now() < game.save.photoNudgeAt || isSaveSuppressed(game.data.id)) return resolve();
    const petId = game.data.id;
    const snooze = (): void => {
      game.save.photoNudgeAt = Date.now() + 3 * 86400000;
      writeSave(game.save);
    };
    const input = h('input', { type: 'file', accept: 'image/*', 'aria-hidden': 'true', style: 'display:none' }) as HTMLInputElement;
    const status = h('p', { class: 'mem-status', role: 'status', 'aria-live': 'polite' });
    let busy = false;
    const mh = openModal('center', () => [
      h('h2', { class: 'center-title' }, `${game.data.name}'s earliest photo`),
      h('p', { class: 'center-text' }, `Do you have the very first picture of ${game.data.name}? It belongs beside “${first.title}” in the Memory Book. No photo yet? That’s fine — we’ll remind you again later.`),
      status,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', on: { click: () => { if (!busy) { audio.click(); mh.close(); } } } }, 'Not now'),
        h('button', { class: 'btn primary', on: { click: () => { if (!busy) { audio.click(); input.click(); } } } }, 'Choose photo'),
      ),
      input,
    ], { cls: 'mem-editor', dismissable: false, onClose: () => { if (!game.save.memoryEntries[first.id]?.momentId) snooze(); resolve(); } });
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      input.value = '';
      if (!f || busy) return;
      busy = true;
      status.textContent = 'Saving your photo…';
      void importMemoryPhoto(f, petId, () => isActive() && !isSaveSuppressed(petId)).then((moment) => {
        if (moment) {
          const e = game.save.memoryEntries[first.id];
          if (e) {
            e.momentId = moment.id;
            writeSave(game.save);
          }
          game.ev.emit('toast', 'Photo added to the Memory Book');
          mh.close();
        } else {
          busy = false;
          status.textContent = 'That photo could not be added. Try another.';
        }
      }).catch(() => {
        busy = false;
        status.textContent = 'That photo could not be added. Try another.';
      });
    });
  });
}

// ------------------------------------------------------------------ memory book
export function bookScreen(game: Game, tab: 'memories' | 'moments' = 'memories'): void {
  const lvl = game.level;
  const memorial = game.data.memorial;
  const mems = [...game.data.memories].sort((a, b) => a.level - b.level);
  let moments = new Map<string, Moment>();
  const open = openModal('full', () => {
    const memBox = h('div', { class: 'book-grid' });
    const momBox = h('div', { class: 'moment-grid' });
    // New Moments are real pictures only: straight from the camera, or from the gallery.
    const addMoment = (camera: boolean): void => {
      const input = h('input', { type: 'file', accept: 'image/*', 'aria-hidden': 'true', style: 'display:none' }) as HTMLInputElement;
      if (camera) input.setAttribute('capture', 'environment');
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return;
        void captureMomentFromFile(file, game.data, () => !isSaveSuppressed(game.data.id)).then((saved) => {
          if (!saved) return;
          game.recordSnap();
          momentViewer(game, saved, () => loadMoments(), true);
          loadMoments();
        }).catch(() => toast('Could not save that photo. Try again?'));
      });
      input.addEventListener('cancel', () => input.remove());
      momTools.append(input);
      input.click();
    };
    const momTools = h('div', { class: 'moment-tools btn-row' },
      h('button', { class: 'btn primary small', html: icon('snap') + ' Take a photo', on: { click: () => { audio.click(); addMoment(true); } } }),
      h('button', { class: 'btn ghost small', html: icon('plus') + ' Add from gallery', on: { click: () => { audio.click(); addMoment(false); } } }),
    );
    const tabs = h('div', { class: 'tabs' });
    const t1 = h('button', { class: 'tab on', on: { click: () => sw('memories') } });
    const t2 = h('button', { class: 'tab', on: { click: () => sw('moments') } }, 'Moments');
    tabs.append(t1, t2);
    const refreshCount = (): void => {
      const written = mems.filter((m) => memEntry(game, m)).length;
      t1.textContent = `Memories ${written}/${mems.length} written`;
    };
    const refreshGrid = (): void => {
      refreshCount();
      memBox.replaceChildren();
      mems.forEach((m, i) => {
        const entry = memEntry(game, m);
        // a saved answer stays accessible even if its definition's unlock level is raised later;
        // memorial pets open every prompt immediately
        const un = memorial || !!entry || m.level <= lvl;
        memBox.append(bookCard(game, m, {
          unlocked: un,
          entry,
          moments,
          tilt: i % 2 ? 2.2 : -2.2,
          onOpen: () => {
            audio.click();
            if (entry) memoryReader(game, m, entry, moments, loadMoments);
            else void memoryEditor(game, m, loadMoments, moments);
          },
        }));
      });
    };
    // Reflect the committed answer and photo immediately, then reconcile with the album.
    let momentsLoad = 0;
    const loadMoments = (savedMoment?: Moment): void => {
      if (savedMoment) moments.set(savedMoment.id, savedMoment);
      refreshGrid();
      const load = ++momentsLoad;
      void listMoments(game.data.id).then((list) => {
        if (load !== momentsLoad) return; // an older read must not overwrite a newer save
        moments = new Map(list.map((x) => [x.id, x]));
        refreshGrid();
        void fillMoments(momBox, game, loadMoments);
      });
    };
    loadMoments();
    function sw(t: 'memories' | 'moments'): void {
      t1.classList.toggle('on', t === 'memories');
      t2.classList.toggle('on', t === 'moments');
      memBox.style.display = t === 'memories' ? '' : 'none';
      momBox.style.display = t === 'moments' ? '' : 'none';
      momTools.style.display = t === 'moments' ? '' : 'none';
      if (t === 'moments') void fillMoments(momBox, game, loadMoments);
    }
    sw(tab);
    return [tabs,
      h('p', { class: 'book-hint' }, memorial
        ? 'Write a memory whenever you’re ready.'
        : `Bond level ${lvl}. Cuddle, feed and play to unlock more of ${game.data.name}'s story.`),
      memBox, momTools, momBox];
  }, { title: `${game.data.name}'s Memory Book` });
  void open;
}

async function fillMoments(box: HTMLElement, game: Game, onChanged?: () => void): Promise<void> {
  const list = await listMoments(game.data.id);
  box.replaceChildren();
  if (!list.length) {
    box.append(h('div', { class: 'empty' }, h('div', { class: 'empty-ico', html: icon('snap', 'ico xl') }), h('b', null, 'No moments yet'), h('small', null, 'Tap Snap on the home screen to take your first photo.')));
    return;
  }
  list.forEach((m, i) => {
    const t = new Date(m.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const tilt = ((i % 4) - 1.5) * 1.6;
    const label = m.title?.trim() || (m.kind === 'memory' ? 'Memory photo' : m.kind === 'kitten' ? 'Early photo' : 'A moment');
    box.append(
      h('button', {
        type: 'button', class: 'polaroid mom-open', style: `--tilt:${tilt}deg`, 'aria-label': `${label}, ${t}`,
        on: { click: () => momentViewer(game, m, () => { if (onChanged) onChanged(); else void fillMoments(box, game); }) },
      },
        h('div', { class: 'pol-photo' }, h('img', { class: `pol-img${m.plain || m.kind ? '' : ' legacy'}`, src: m.dataUrl, alt: '', loading: 'lazy' })),
        h('span', { class: 'pol-cap' }, h('span', { class: 'pol-title' }, label), h('span', { class: 'pol-meta' }, t)),
      ),
    );
  });
}

export function momentViewer(game: Game, m: Moment, changed: () => void, justTaken = false): ModalHandle {
  // extension must match the actual bytes (real captures / album entries are JPEG)
  const mime = /^data:([^;,]+)/.exec(m.dataUrl)?.[1] ?? 'image/png';
  const ext = (mime.split('/')[1] ?? 'png').replace('jpeg', 'jpg');
  const file = `kindred-${game.data.id}-${m.createdAt}.${ext}`;
  const titled = m.kind === undefined; // ordinary Snaps carry the owner's own headline
  const titleInput = h('input', { type: 'text', class: 'moment-title', maxlength: '40', placeholder: 'Give this moment a title…', 'aria-label': 'Moment title', value: m.title ?? '' }) as HTMLInputElement;
  let deleted = false;
  const commitTitle = (): void => {
    const next = titleInput.value.trim();
    if (!titled || next === (m.title ?? '')) return;
    m.title = next || undefined;
    void saveMoment(m).then((ok) => { if (ok) changed(); });
  };
  return openModal('center', (mh) => [
    h('div', { class: 'moment-view' },
      justTaken ? h('div', { class: 'kicker' }, 'Saved to your scrapbook') : null,
      h('img', { src: m.dataUrl, alt: 'Moment', class: 'moment-img' }),
      titled ? titleInput : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', html: icon('share') + ' Share', on: { click: () => { audio.click(); void shareImage(m.dataUrl, file, `${game.data.name}, a Kindred moment`); } } }),
        justTaken
          ? h('button', { class: 'btn ghost', on: { click: () => mh.close() } }, 'Done')
          : h('button', { class: 'btn ghost', html: icon('trash') + ' Delete', on: { click: async () => {
              // deleting a memory photo never deletes the written answer; it just falls back on the card
              const text = m.kind === 'memory'
                ? 'It will be removed from your scrapbook. Your written memory stays in the book.'
                : 'It will be removed from your scrapbook.';
              if (await confirmDialog('Delete this moment?', text, 'Delete', true)) {
                await deleteMoment(m.id, m.petId);
                if (isSaveSuppressed(m.petId)) return;
                deleted = true;
                // A frame may currently show this photo even if the user removed it from
                // the scrapbook rather than the keepsake editor. Clear every matching slot
                // in both the save and the live room before closing the viewer.
                let frameChanged = false;
                for (const [slot, id] of Object.entries(game.save.framePhotos ?? {})) {
                  if (id !== m.id) continue;
                  delete game.save.framePhotos![slot];
                  const index = Number(/^frame-(\d+)$/.exec(slot)?.[1]);
                  if (Number.isInteger(index) && index >= 1 && index <= 3) game.dio.room.setFramePhoto(index - 1, null);
                  frameChanged = true;
                }
                if (frameChanged) writeSave(game.save);
                mh.close();
                changed();
              }
            } } }),
      ),
    ),
  ], { cls: 'moment', onClose: () => {
    // A pending close after deletion must not recreate the removed record.
    if (!deleted) commitTitle();
  } });
}

// ------------------------------------------------------------------ achievements

/**
 * Read-only badge collection (docs/specs/achievements.md). Reads the active game's save only —
 * opening never writes. Locked rows show `current / target` + a fill bar; qualification uses the
 * raw value, only the DISPLAYED count is floored and clamped at the target. While open, re-renders
 * on `changed` only when displayed values or earned IDs change, preserving scroll.
 */
export function achievementsSheet(game: Game, trigger?: HTMLElement | null): void {
  const count = h('p', { class: 'ach-count', role: 'status' });
  const list = h('div', { class: 'ach-grid', role: 'list' });
  let sig = '';

  const progressOf = (def: AchievementDef): number => {
    const raw = def.value(game.save);
    const v = Number.isFinite(raw) && raw > 0 ? raw : 0; // normalise non-finite/negative progress
    return Math.min(Math.floor(v), def.target); // floor the DISPLAYED count only, clamp at target
  };

  /** Tap a tile: what the task is, how far along, and what it pays. */
  const detail = (def: AchievementDef, unlocked: boolean): void => {
    const shown = progressOf(def);
    openModal('center', (dm) => [
      h('div', { class: `ach-detail${unlocked ? ' unlocked' : ''}` },
        h('span', { class: 'ach-big', html: icon(unlocked ? 'star' : 'lock', 'ico xl') }),
        h('h2', { class: 'center-title' }, def.title),
        def.tier ? h('span', { class: `ach-tier ${def.tier}` }, def.tier) : null,
        h('p', { class: 'center-text' }, def.description),
        unlocked
          ? h('div', { class: 'ach-state unlocked' }, 'Unlocked')
          : h('div', { class: 'ach-prog' }, h('span', { class: 'ach-num' }, `${shown} / ${def.target}`), fillBar(def.target > 0 ? shown / def.target : 0)),
        h('div', { class: 'ach-reward' }, h('span', null, unlocked ? 'Reward earned' : 'Reward'), h('b', null, `+${def.reward} Pawprints`)),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', on: { click: () => { audio.click(); dm.close(); } } }, 'Close')),
      ),
    ], { cls: 'ach-modal' });
  };

  const row = (def: AchievementDef, unlocked: boolean): HTMLElement => {
    const shown = progressOf(def);
    return h('button', {
      type: 'button', role: 'listitem', class: `ach-tile${unlocked ? ' unlocked' : ''}`,
      'aria-label': `${def.title}, ${unlocked ? 'unlocked' : `${shown} of ${def.target}`}. Tap for details.`,
      on: { click: () => { audio.click(); detail(def, unlocked); } },
    },
      h('span', { class: 'ach-ico', html: icon(unlocked ? 'star' : 'lock', 'ico lg') }),
      h('span', { class: 'ach-name' }, def.title),
      unlocked ? h('span', { class: 'ach-state unlocked' }, 'Unlocked') : h('span', { class: 'ach-num' }, `${shown} / ${def.target}`),
      unlocked ? null : fillBar(def.target > 0 ? shown / def.target : 0),
    );
  };

  let m: ModalHandle;
  /** displayed progress: normalise non-finite/negative to 0 (qualification itself uses the raw value) */
  const defValue = (d: AchievementDef): number => {
    const raw = d.value(game.save);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  };
  const render = (): void => {
    const earned = new Set(game.save.achievementIds);
    const unlockedCount = ACHIEVEMENTS.filter((d) => earned.has(d.id)).length;
    // Signature of everything displayed; skip re-render when nothing visible changed.
    const nextSig = `${unlockedCount}|${ACHIEVEMENTS.map((d) => (earned.has(d.id) ? 1 : 0)).join('')}|${ACHIEVEMENTS.map((d) => Math.min(Math.floor(defValue(d)), d.target)).join(',')}`;
    if (nextSig === sig) return;
    sig = nextSig;
    const scroll = m.body.scrollTop;
    count.textContent = `${unlockedCount} of ${ACHIEVEMENTS.length} unlocked`;
    list.replaceChildren(...ACHIEVEMENTS.map((d) => row(d, earned.has(d.id))));
    m.body.scrollTop = scroll;
  };

  let off: (() => void) | null = null;
  m = openModal('sheet', () => [count, list], {
    title: 'Achievements',
    cls: 'achievements',
    onClose: () => {
      off?.();
      // Return focus to the trigger when it is still visible/connected.
      if (trigger && trigger.isConnected && trigger.getClientRects().length) trigger.focus();
    },
  });
  m.el.querySelector('.panel')?.setAttribute('aria-label', 'Achievements');
  render();
  off = game.ev.on('changed', () => render());
}

export { closeAllModals, ordinal };
