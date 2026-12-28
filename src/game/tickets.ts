import { writeSave, isSaveSuppressed, type SaveState } from './state';
import type { Game } from './game';
import { clamp } from './needs';
import { BOXES, GAMES, MIN_ENGAGED, PITY, TOY_BY_ID, TOYS, draw, payout, type BoxId, type Receipt, type ToyDef } from './toys';

const random = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
export const copies = (s: SaveState, toy: string): number => s.toys.counts[toy] ?? 0;
export const ready = (s: SaveState): ToyDef[] => TOYS.filter((t) => copies(s, t.id) > 0);

/** Change toys and Pawprints and save at once, or change nothing at all. */
function commit(g: Game, change: () => void): boolean {
  const s = g.save, was = JSON.stringify([s.toys, s.minigames, s.pawprints]);
  if (isSaveSuppressed(s.petId)) return false;
  change();
  if (writeSave(s)) { g.ev.emit('changed', undefined); return true; }
  [s.toys, s.minigames, s.pawprints] = JSON.parse(was) as [SaveState['toys'], SaveState['minigames'], number];
  g.ev.emit('toast', 'That could not be saved, so nothing was spent.');
  return false;
}

export function buyBox(g: Game, id: BoxId): Receipt | null {
  const s = g.save, box = BOXES.find((b) => b.id === id)!;
  if (s.toys.pending) return s.toys.pending; // the last one is still waiting to be looked at
  if (g.data.memorial) return null;
  if (s.pawprints < box.price) { g.ev.emit('toast', `${box.name} costs ${box.price} Pawprints. You need ${box.price - s.pawprints} more.`); return null; }
  const toy = draw(id, s.toys.misses[id], random(), random());
  return commit(g, () => {
    const t = s.toys;
    s.pawprints -= box.price;
    t.opened++;
    t.misses[id] = toy.rarity === 'epic' ? 0 : Math.min(PITY, t.misses[id] + 1);
    t.counts[toy.id] = copies(s, toy.id) + 1;
    t.pending = { seq: ++t.seq, box: id, toy: toy.id, price: box.price, after: t.counts[toy.id]! };
  }) ? s.toys.pending! : null;
}
export const seen = (g: Game): boolean => !g.save.toys.pending || commit(g, () => { delete g.save.toys.pending; });

export function canPlay(g: Game, toy: ToyDef): boolean {
  return !g.data.memorial && !g.save.toys.pending && copies(g.save, toy.id) > 0;
}
/** Spend one toy at "Go". Returns the number of this round, or 0 if it could not be saved. */
export function spend(g: Game, toy: ToyDef): number {
  const s = g.save;
  if (!canPlay(g, toy)) return 0;
  return commit(g, () => {
    if (!--s.toys.counts[toy.id]) delete s.toys.counts[toy.id];
    s.minigames.active = { seq: ++s.minigames.seq, toy: toy.id };
  }) ? s.minigames.seq : 0;
}
export function forfeit(g: Game, seq: number): void {
  if (g.save.minigames.active?.seq !== seq) return;
  delete g.save.minigames.active;
  g.persist(true);
}

export interface Outcome { raw: number; hits: number; engaged: number }
export interface Reward { paws: number; xp: number; record: boolean; best: number; why: string }
/** Pay for a finished round, once. */
export function settle(g: Game, seq: number, o: Outcome): Reward | null {
  const s = g.save, m = s.minigames, toy = TOY_BY_ID.get(m.active?.toy ?? '');
  if (!toy || m.active!.seq !== seq || seq <= m.settled) return null;
  delete m.active;
  m.settled = seq;
  const best = m.best[toy.id] ?? 0;
  const why = !o.hits || !o.raw ? 'No Pawprints this time: a round pays from the first success.' : o.engaged < MIN_ENGAGED ? `No Pawprints this time: a round pays after ${MIN_ENGAGED} seconds of playing.` : '';
  if (why) { g.persist(true); return { paws: 0, xp: 0, record: false, best, why }; }
  const paws = payout(toy, o.raw), record = o.raw > best;
  if (record) m.best[toy.id] = o.raw;
  m.plays[toy.id] = (m.plays[toy.id] ?? 0) + 1;
  s.stats.plays++;
  if (toy.game === 'laser') { s.stats.laserPlays++; s.stats.laserBest = Math.max(s.stats.laserBest, o.raw); }
  s.needs.fun = clamp(s.needs.fun + 6);
  g.ritual('play', Math.round(o.engaged));
  if (toy.game === 'laser') g.ritual('laser');
  g.addPaws(paws);
  g.addXp(7);
  g.persist(true);
  g.ev.emit('changed', undefined);
  return { paws, xp: 7, record, best: Math.max(best, o.raw), why: '' };
}
export const lengthText = (toy: ToyDef): string => { const n = GAMES[toy.game].seconds; return n < 90 ? `${n} seconds` : `${Math.floor(n / 60)} min ${n % 60} s`; };
