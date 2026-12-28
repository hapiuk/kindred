/** Toys are tickets: one toy is one round of its game. Boxes sell one random toy each. See docs/plans/00-foundation.md. */
export type Rarity = 'common' | 'rare' | 'epic';
export type GameId = 'laser' | 'feather' | 'paws' | 'rally' | 'watch';
export type BoxId = 'chase' | 'brain' | 'arcade';

export interface ToyDef {
  id: string; name: string; rarity: Rarity; box: BoxId; game: GameId;
  /** what makes this toy's round different */
  rule: string;
}
export interface GameDef { name: string; seconds: number; goal: string; band: 'standard' | 'watch' }
export interface BoxDef { id: BoxId; name: string; price: number; blurb: string }

export const GAMES: Record<GameId, GameDef> = {
  laser: { name: 'Firefly Chase', seconds: 36, goal: '6 catches', band: 'standard' },
  feather: { name: 'Feather Flutter', seconds: 40, goal: '4 catches', band: 'standard' },
  paws: { name: 'Paw Prints', seconds: 54, goal: '12 of 18 right', band: 'standard' },
  rally: { name: 'Cushion Rally', seconds: 48, goal: '10 returns', band: 'standard' },
  watch: { name: 'Night Watch', seconds: 204, goal: 'Keep a biscuit safe', band: 'watch' },
};

export const TOYS: ToyDef[] = [
  { id: 'laser-pointer', name: 'Laser pointer', rarity: 'common', box: 'chase', game: 'laser', rule: 'Lead the light from the leaf to the paw print so your cat can catch it.' },
  { id: 'feather-wand', name: 'Feather wand', rarity: 'rare', box: 'chase', game: 'feather', rule: 'Sweep the feather through the flag, then dip it on the paw print when the ears perk.' },
  { id: 'auto-feather', name: 'Automatic feather', rarity: 'epic', box: 'chase', game: 'feather', rule: 'A little motor swings the feather. Brake as it reaches the paw print.' },
  { id: 'jingle-bell', name: 'Jingle bell', rarity: 'common', box: 'brain', game: 'paws', rule: 'Tap the bells in the order they rang.' },
  { id: 'treat-puzzle', name: 'Treat puzzle', rarity: 'rare', box: 'brain', game: 'paws', rule: 'Find the biscuits after two lids trade places.' },
  { id: 'star-chime', name: 'Star chime', rarity: 'epic', box: 'brain', game: 'paws', rule: 'Take turns finishing the star trail and the moon trail.' },
  { id: 'paper-ball', name: 'Paper ball', rarity: 'common', box: 'arcade', game: 'rally', rule: 'Slide the cushion. The soft ball drops almost straight off a wall.' },
  { id: 'crinkle-ball', name: 'Crinkle ball', rarity: 'common', box: 'arcade', game: 'rally', rule: 'Slide the cushion. The springy ball bounces all the way off a wall.' },
  { id: 'cardboard-tube', name: 'Cardboard tube', rarity: 'common', box: 'arcade', game: 'watch', rule: 'Guard the biscuit tin from steady waves of mice.' },
  { id: 'catnip-mouse', name: 'Catnip mouse', rarity: 'rare', box: 'arcade', game: 'watch', rule: 'Guard the biscuit tin, with a lure that moves one group to the window you choose.' },
  { id: 'robot-mouse', name: 'Robot mouse', rarity: 'epic', box: 'arcade', game: 'watch', rule: 'Guard the biscuit tin from pairs of clockwork scouts.' },
];
export const TOY_BY_ID: ReadonlyMap<string, ToyDef> = new Map(TOYS.map((t) => [t.id, t]));

export const BOXES: BoxDef[] = [
  { id: 'chase', name: 'Chase & Teasers', price: 20, blurb: 'Lights and feathers to pounce on.' },
  { id: 'brain', name: 'Brain & Puzzle', price: 20, blurb: 'Bells, biscuits and stars to remember.' },
  { id: 'arcade', name: 'Arcade & Defence', price: 24, blurb: 'Balls to bat and a tin to guard.' },
];
export const TIERS: Rarity[] = ['common', 'rare', 'epic'];
export const ODDS: Record<Rarity, number> = { common: 70, rare: 25, epic: 5 };
/** After this many boxes of one kind without an Epic, the next one is Epic. */
export const PITY = 9;

const PAY: Record<GameDef['band'], Record<Rarity, [number, number, number]>> = {
  standard: { common: [6, 10, 14], rare: [10, 15, 20], epic: [15, 22, 29] },
  watch: { common: [10, 16, 22], rare: [15, 22, 29], epic: [22, 30, 38] },
};
export const payRange = (t: ToyDef): [number, number, number] => PAY[GAMES[t.game].band][t.rarity];
/** Pawprints for a finished round: one of three amounts, by score. */
export function payout(t: ToyDef, raw: number): number {
  const p = payRange(t);
  return raw < 1 ? 0 : raw < 40 ? p[0] : raw < 80 ? p[1] : p[2];
}
/** A round pays only if it was really played: at least this long, with at least one success. */
export const MIN_ENGAGED = 10;

/** What a box gives. `roll` and `pick` are 0..1. */
export function draw(box: BoxId, misses: number, roll: number, pick: number): ToyDef {
  const tier: Rarity = misses >= PITY || roll * 100 >= ODDS.common + ODDS.rare ? 'epic' : roll * 100 >= ODDS.common ? 'rare' : 'common';
  const pool = TOYS.filter((t) => t.box === box && t.rarity === tier);
  return pool[Math.min(pool.length - 1, Math.floor(pick * pool.length))]!;
}

// ------------------------------------------------------------------ what the save holds
export interface Receipt { seq: number; box: BoxId; toy: string; price: number; after: number }
export interface ToySave {
  schema: 2;
  /** how many rounds are left on each toy */
  counts: Record<string, number>;
  opened: number;
  misses: Record<BoxId, number>;
  seq: number;
  /** a box that was paid for but whose toy has not been looked at yet */
  pending?: Receipt;
}
export interface GameSave {
  seq: number;
  /** a round that has started and not finished: closing the app spends it */
  active?: { seq: number; toy: string };
  settled: number;
  best: Record<string, number>;
  plays: Record<string, number>;
}
export const newToys = (): ToySave => ({ schema: 2, counts: { 'laser-pointer': 1 }, opened: 0, misses: { chase: 0, brain: 0, arcade: 0 }, seq: 0 });
export const newGames = (): GameSave => ({ seq: 0, settled: 0, best: {}, plays: {} });

const whole = (v: unknown, max = Number.MAX_SAFE_INTEGER): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? Math.min(v, max) : 0);
const plain = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
function numbers(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(plain(v))) if (/^[a-z][a-z0-9:-]{0,60}$/.test(k) && whole(n)) out[k] = whole(n);
  return out;
}

/** Read the toys out of any save. Before tickets existed, toys were owned for good and wore out: each becomes one round, worn or not. */
export function readToys(raw: unknown): ToySave {
  const r = plain(raw), out = newToys();
  if (typeof r.schema !== 'number') {
    for (const id of Object.keys(plain(r.owned))) if (TOY_BY_ID.has(id)) out.counts[id] = 1;
    out.counts['feather-wand'] ??= 1; // the wand used to be free to play with
    out.opened = whole(r.opened);
    return out;
  }
  out.counts = numbers(r.counts);
  out.opened = whole(r.opened);
  out.seq = whole(r.seq);
  for (const b of BOXES) out.misses[b.id] = whole(plain(r.misses)[b.id], PITY);
  const p = plain(r.pending);
  if (typeof p.toy === 'string' && TOY_BY_ID.has(p.toy) && whole(p.seq) === out.seq && BOXES.some((b) => b.id === p.box)) {
    out.pending = { seq: out.seq, box: p.box as BoxId, toy: p.toy, price: whole(p.price), after: whole(p.after) };
  }
  return out;
}
/** A round that was cut off by the app closing is over: it was spent when it started. */
export function readGames(raw: unknown): GameSave {
  const r = plain(raw);
  return { seq: whole(r.seq), settled: whole(r.settled), best: numbers(r.best), plays: numbers(r.plays) };
}
