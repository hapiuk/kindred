// The cat's identity as the PLAYER told it (name, pronoun, coat, personality, dates, owner), laid over pets/<id>/pet.json.
//
// The app is universal: only the model differs between users' apps, and nothing the player sees may assume a particular
// cat until they have told us about it. pet.json still ships per-pet content (memory prompts, behaviour traits, the
// fallback name for a player who skips), but its personal facts (breed, tagline, owners, birthday, gotcha day) are only
// used for LEGACY saves (profileV < 2: players who onboarded before the first-run questions collected them).
//
// Memory prompts / catchphrases may use tokens, resolved against the current identity:
//   {name}  {they} {them} {their} {theirs} {themself}  and capitalised {They} {Them} {Their} …
// Older pet.json text without tokens still works: the pet.json name is replaced by the player's name, whole word.
import type { MemoryDef, PetData } from '../types';
import type { SaveState } from './state';

export type Pronoun = 'she' | 'he' | 'they';

/** Personality tags offered at onboarding (multi-select, up to MAX_TAGS). Stored as these exact words. */
export const PERSONALITY = ['Cuddly', 'Playful', 'Sleepy', 'Curious', 'Chatty', 'Bossy', 'Shy', 'Foodie', 'Cheeky', 'Gentle', 'Brave', 'Independent'] as const;
export const MAX_TAGS = 3;

interface Base {
  name: string; pronoun: Pronoun; breed: string; tagline: string; owners: string[];
  birthday?: string; gotchaDay?: string; memories: MemoryDef[]; catchphrases: string[];
}
const BASE = new WeakMap<PetData, Base>();

const WORDS: Record<Pronoun, Record<string, string>> = {
  she: { they: 'she', them: 'her', their: 'her', theirs: 'hers', themself: 'herself', 'they’re': 'she’s', "they're": "she's" },
  he: { they: 'he', them: 'him', their: 'his', theirs: 'his', themself: 'himself', 'they’re': 'he’s', "they're": "he's" },
  they: { they: 'they', them: 'them', their: 'their', theirs: 'theirs', themself: 'themself', 'they’re': 'they’re', "they're": "they're" },
};

/** "she" -> "her" etc. `cap` capitalises the first letter. */
export function pronounWord(p: Pronoun, word: keyof (typeof WORDS)['they'], cap = false): string {
  const w = WORDS[p][word] ?? word;
  return cap ? w[0]!.toUpperCase() + w.slice(1) : w;
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Resolve {tokens} and swap a pet.json name for the player's. */
export function fillText(text: string, name: string, pronoun: Pronoun, baseName?: string): string {
  let out = text.replace(/\{(name|they|them|their|theirs|themself|They|Them|Their|Theirs|Themself|Name)\}/g, (_, t: string) => {
    if (t === 'name' || t === 'Name') return name;
    const lower = t.toLowerCase() as keyof (typeof WORDS)['they'];
    return pronounWord(pronoun, lower, t[0] !== t[0]!.toLowerCase());
  });
  if (baseName && baseName !== name) out = out.replace(new RegExp(`\\b${esc(baseName)}\\b`, 'g'), name);
  return out;
}

/** "Cuddly, playful and one of a kind." from the picked tags; '' when none. */
export function taglineFor(tags: readonly string[]): string {
  const t = tags.map((x) => x.toLowerCase());
  if (!t.length) return '';
  const list = t.length === 1 ? t[0]! : `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}`;
  return `${list[0]!.toUpperCase()}${list.slice(1)}, and one of a kind.`;
}

/** Players who onboarded before the identity questions existed keep pet.json's facts (save compatibility). */
export const isLegacyProfile = (save: SaveState): boolean => (save.profileV ?? 1) < 2;

/** True once the player has told us the cat's name (the meet card and copy may then use it). */
export const nameKnown = (save: SaveState): boolean => !!save.petName || isLegacyProfile(save);

/**
 * Lay the save's identity over `data` (mutates it in place; the pet.json originals are kept aside, so this can be re-run
 * after every onboarding answer). Safe to call repeatedly.
 */
export function applyIdentity(data: PetData, save: SaveState): void {
  let b = BASE.get(data);
  if (!b) {
    b = {
      name: data.name, pronoun: data.pronoun, breed: data.breed, tagline: data.tagline, owners: [...data.owners],
      birthday: data.birthday, gotchaDay: data.gotchaDay, memories: data.memories.map((m) => ({ ...m })), catchphrases: [...data.catchphrases],
    };
    BASE.set(data, b);
  }
  const legacy = isLegacyProfile(save);
  const name = save.petName || b.name;
  const pronoun: Pronoun = save.petPronoun || (legacy ? b.pronoun : 'they');
  data.name = name;
  data.pronoun = pronoun;
  data.breed = save.petCoat || (legacy ? b.breed : '');
  data.tagline = legacy ? b.tagline : taglineFor(save.petTags);
  data.owners = save.ownerName ? [save.ownerName] : legacy ? [...b.owners] : [];
  data.birthday = save.birthday || (legacy ? b.birthday : undefined);
  data.gotchaDay = save.gotchaDay || (legacy ? b.gotchaDay : undefined);
  const fill = (s: string): string => fillText(s, name, pronoun, b!.name);
  data.memories = b.memories.map((m) => ({ ...m, title: fill(m.title), prompt: fill(m.prompt) }));
  data.catchphrases = b.catchphrases.map(fill);
}

/** The pet.json name (the fallback for a player who skipped the name question). */
export function baseName(data: PetData): string {
  return BASE.get(data)?.name ?? data.name;
}
