import type { NeedKey } from '../types';
import type { LgSprite } from '../ui/dom';

export interface PackLabels {
  needs: Record<NeedKey, string>;
  feed: string;
  play: string;
  nap: string;
  snap: string;
}

const CAT: PackLabels = {
  needs: { hunger: 'Hunger', energy: 'Energy', fun: 'Fun', affection: 'Love' },
  feed: 'Feed',
  play: 'Play',
  nap: 'Nap',
  snap: 'Snap',
};

const PACKS: Record<string, PackLabels> = {
  cat: CAT,
  dog: CAT,
  car: {
    needs: { hunger: 'Fuel', energy: 'Service', fun: 'Road trip', affection: 'Polish' },
    feed: 'Refuel',
    play: 'Drive',
    nap: 'Garage',
    snap: 'Snap',
  },
};

export const packLabels = (pack: string): PackLabels => PACKS[pack] ?? CAT;

export interface FoodDef {
  id: string;
  name: string;
  sprite: LgSprite; // pixel sprite in public/ui/icons/lg (replaces the old food emoji)
  fav: boolean;
  bland: boolean; // always-free, always-accepted plain meal
  price: number; // Pawprints cost (0 for the plain bowl)
  hue: string; // colour of the 3D food morsels
}

const FOOD_BANK: { key: RegExp; name: string; sprite: LgSprite; hue: string }[] = [
  { key: /prawn|shrimp/i, name: 'Prawns', sprite: 'food-prawns', hue: '#ff9a7a' },
  { key: /tuna/i, name: 'Tuna flakes', sprite: 'food-tuna', hue: '#f2b6a0' },
  { key: /salmon/i, name: 'Salmon', sprite: 'food-salmon', hue: '#ff8f70' },
  { key: /chicken/i, name: 'Chicken', sprite: 'food-chicken', hue: '#e9b97a' },
  { key: /biscuit|kibble|crunch/i, name: 'Crunchy biscuits', sprite: 'food-biscuits', hue: '#c98b4e' },
  { key: /milk|cream/i, name: 'Cream', sprite: 'food-cream', hue: '#fff6ea' },
  { key: /sardine/i, name: 'Sardines', sprite: 'food-sardines', hue: '#a9b7c6' },
  { key: /cheese/i, name: 'Cheese', sprite: 'food-cheese', hue: '#f4c95d' },
];

const FILLERS = ['biscuit', 'chicken', 'tuna', 'milk', 'salmon', 'cheese'];

function toDef(label: string, fav: boolean, id: string): FoodDef {
  const hit = FOOD_BANK.find((f) => f.key.test(label));
  return {
    id,
    name: hit ? (fav ? capital(label) : hit.name) : capital(label),
    sprite: hit?.sprite ?? 'food-default',
    fav,
    bland: false,
    price: fav ? 5 : 3,
    hue: hit?.hue ?? '#e8b65a',
  };
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const BLAND: FoodDef = {
  id: 'bland',
  name: 'Plain bowl',
  sprite: 'food-default',
  fav: false,
  bland: true,
  price: 0,
  hue: '#d8c9a8',
};

/** Four foods: her favourite, two fillers, plus an always-free plain bowl (deterministic per pet). */
export function foodChoices(favourite: string): FoodDef[] {
  const fav = toDef(favourite, true, 'fav');
  const fillers = FILLERS.filter((f) => !new RegExp(f.slice(0, 4), 'i').test(favourite));
  const a = toDef(fillers[0] ?? 'biscuit', false, 'a');
  const b = toDef(fillers[1] ?? 'chicken', false, 'b');
  return [fav, a, b, BLAND];
}
