// Ready-made homes for the first-run "Move in" choice. Each is an ordinary House built with the same
// blueprint operations the player uses (drawRoom, setOpening, paintYard), so it can be edited later in
// Blueprint mode exactly like a home the player drew. The legacy `starter(index)` in house.ts is kept
// unchanged: it is the 6x5 fixture older saves and the regression scripts rely on.
import { drawRoom, emptyHouse, paintYard, placeWindow, setOpening, withSouthDoor, type Edge, type House, type Rect, type Tile } from './house';
import type { PieceKey, PieceLayout, RoomLook } from '../scene/room';

export interface ReadyHome {
  id: 'cottage' | 'cabin' | 'studio';
  name: string;
  /** One short line for the picker card. */
  blurb: string;
  /** "1 room" / "2 rooms" chip. */
  rooms: string;
  house: House;
  /** Starter furniture (only pieces every player owns from day one), placed. */
  layout: Partial<Record<PieceKey, PieceLayout>>;
  /** Its own colours; anything not listed stays as the player has it. */
  look: Partial<RoomLook>;
}

// Cell (i, j) spans x = i*1.1 .. (i+1)*1.1 and z = -2.6 + j*1.16 .. +1.16 (house.ts DX/DZ/BACK).
// Edge keys: `${i},${j},0` = the north side of cell (i, j); `${i},${j},1` = its west side.
function build(rooms: [Rect, Tile][], openings: [string, Edge | 2 | 3][], roof: House['roof'], turned: boolean, exterior: House['exterior'], yard: [string[], Tile][]): House {
  let h: House = { ...emptyHouse(), guide: 'done' };
  for (const [r, tile] of rooms) {
    const next = drawRoom(h, r, tile);
    if (typeof next === 'string') throw new Error(`ready home: ${next}`);
    h = next;
  }
  for (const [key, kind] of openings) {
    const res = typeof kind === 'number' ? placeWindow(h, key, kind, 1) : setOpening(h, key, kind);
    if ('error' in res) throw new Error(`ready home ${key}: ${res.error}`);
    h = res.house;
  }
  for (const [cells, tile] of yard) h = paintYard(h, cells, tile) ?? h;
  return { ...withSouthDoor(h), roof, turned, exterior, catFlap: true, chosen: true, guide: 'done' };
}

const P = (x: number, z: number, face = 0): PieceLayout => ({ x, z, face, placed: true });

export const READY_HOMES: readonly ReadyHome[] = [
  {
    id: 'cottage', name: 'Cosy cottage', rooms: '1 room', look: { wallpaper: 'wainscot', carpet: 'blush', fabric: 'blush', wood: 'oak' },
    blurb: 'A little cream cottage with a berry roof and a flower-lined path.',
    house: build(
      [[{ i: -2, j: 1, w: 4, d: 4 }, 'Oak']],
      [['0,5,0', 'Door'], ['-1,1,0', 2], ['-2,3,1', 'Window'], ['2,2,1', 2], ['-2,5,0', 2], ['1,5,0', 'Window']],
      'Berry', false, 'siding-cream',
      [[['0,5'], 'Clay'], [['-2,5','-1,5','1,5','-2,6','2,6','-2,9','1,9'], 'Bed'],
       [['-3,4','-3,5','2,4','2,5','-3,9','2,9'], 'Hedge']],
    ),
    layout: {
      sofa: P(0, -0.94), lamp: P(-1.78, -1.0), plant: P(1.78, -1.0), rug: P(0, 0.55),
      bed: P(1.42, 1.25, -0.4), bowlDish: P(-1.62, 2.66), litter: P(1.62, 2.62, -1.57),
    },
  },
  {
    id: 'cabin', name: 'Two-room cabin', rooms: '2 rooms', look: { wallpaper: 'clay', carpet: 'cream', fabric: 'sage', wood: 'walnut' },
    blurb: 'A pine-roofed lounge with a quiet bedroom next door for long naps.',
    house: build(
      [[{ i: -3, j: 1, w: 4, d: 4 }, 'Walnut'], [{ i: 1, j: 1, w: 2, d: 5 }, 'CarpetSage']],
      [['-1,5,0', 'Door'], ['1,3,1', 'Door'], ['1,2,1', 'Wall'], ['-2,1,0', 3], ['2,1,0', 'Window'],
       ['-3,2,1', 2], ['3,3,1', 2], ['-3,5,0', 2], ['1,6,0', 2]],
      'Pine', false, 'log',
      [[['-2,5','-1,5','0,5','-1,6'], 'Slate'], [['-3,5','-2,6','1,6','2,6','2,7','-3,8'], 'Bed'],
       [['-4,5','-4,6','-4,7','-4,8','3,6','3,7','3,8','2,8'], 'Hedge']],
    ),
    layout: {
      sofa: P(-1.1, -0.94), lamp: P(0.55, -1.0), plant: P(-2.82, -1.0), rug: P(-1.1, 0.6),
      bowlDish: P(-2.6, 2.66), bed: P(2.2, -0.7), litter: P(2.62, 3.68, -1.57),
    },
  },
  {
    id: 'studio', name: 'Garden studio', rooms: '1 big room', look: { wallpaper: 'paint-sky', carpet: 'navy', fabric: 'navy', wood: 'white' },
    blurb: 'Open plan under a slate roof, with a stone patio by the front door.',
    // 6x4 room, cells i -3..2, j 0..3 (x -3.3..3.3, z -2.6..2.04); patio + path south of the door.
    house: build(
      [[{ i: -3, j: 0, w: 6, d: 4 }, 'Herringbone']],
      [['0,4,0', 'Door'], ['-1,0,0', 3], ['-3,1,1', 2], ['3,1,1', 3], ['-2,4,0', 3], ['1,4,0', 2]],
      'Slate', false, 'siding-sage',
      [[['-2,4','-1,4','0,4','1,4','-2,5','-1,5','0,5','1,5'], 'Slate'],
       [['-3,4','-3,5','-2,6','2,4','2,5','1,6','-3,8','2,8'], 'Bed'],
       [['-3,6','2,6','-3,9','-2,9','1,9','2,9'], 'Hedge']],
    ),
    layout: {
      sofa: P(-0.6, -2.1), lamp: P(-2.3, -2.12), plant: P(2.82, -2.12), rug: P(-0.6, -0.95),
      bed: P(2.3, -0.5, -0.4), bowlDish: P(-2.6, 1.5), litter: P(2.62, 1.45, -1.57),
    },
  },
];

/** A fresh copy (the editor mutates plans through history). */
export function readyHome(index: number): ReadyHome {
  const src = READY_HOMES[Math.max(0, Math.min(READY_HOMES.length - 1, index))]!;
  return structuredClone(src) as ReadyHome;
}
