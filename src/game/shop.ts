export const FURNITURE_ITEMS = { 'furn-cat-tree': 'catTree', 'furn-armchair': 'armchair', 'furn-coffee-table': 'coffeeTable', 'furn-tv': 'tv', 'furn-radio': 'radio', 'furn-toy-basket': 'toyBasket', 'furn-coral':'coral', 'furn-water':'water', 'furn-fountain':'fountain', 'furn-shelf':'shelf', 'furn-sink':'sink', 'furn-bath':'bath' } as const;
export type ShopKind = 'wallpaper' | 'carpet' | 'fabric' | 'wood' | 'light' | 'furniture' | 'bowl';
export interface ShopItem {
  id: string;
  kind: ShopKind;
  name: string;
  blurb: string;
  price: number;
  swatch: string;
  level?: number;
}

/** Wall finishes are no longer sold here: every paint, wallpaper, panelling and brick is free in Edit room > Blueprint > Floor > Walls
 *  (src/scene/materials.ts), like the floors. 'wallpaper' stays a ShopKind so older saves' owned ids still parse. */
export const SHOP: ShopItem[] = [
  { id: 'carpet-blush', kind: 'carpet', name: 'Blush carpet', blurb: 'A soft landing.', price: 0, swatch: '#d98f9f' },
  { id: 'carpet-navy', kind: 'carpet', name: 'Blue carpet', blurb: 'Deep, sleepy blue.', price: 22, swatch: '#4c5f7a' },
  { id: 'carpet-sage', kind: 'carpet', name: 'Sage carpet', blurb: 'A soft mossy green.', price: 22, swatch: '#829c7a' },
  { id: 'carpet-cream', kind: 'carpet', name: 'Cream carpet', blurb: 'Light and fluffy.', price: 18, swatch: '#eadbc5' },
  { id: 'fabric-blush', kind: 'fabric', name: 'Blush sofa', blurb: 'The classic soft sofa.', price: 0, swatch: '#d98f9f' },
  { id: 'fabric-sage', kind: 'fabric', name: 'Sage sofa', blurb: 'Calm green upholstery.', price: 24, swatch: '#829c7a' },
  { id: 'fabric-leather', kind: 'fabric', name: 'Chestnut leather', blurb: 'A little more grown-up.', price: 35, swatch: '#966342' },
  { id: 'fabric-navy', kind: 'fabric', name: 'Navy sofa', blurb: 'A deep blue snooze spot.', price: 28, swatch: '#435570' },
  { id: 'wood-oak', kind: 'wood', name: 'Oak finish', blurb: 'Honey-warm wood.', price: 0, swatch: '#b98553' },
  { id: 'wood-walnut', kind: 'wood', name: 'Walnut finish', blurb: 'Rich, darker wood.', price: 28, swatch: '#704b3c' },
  { id: 'wood-white', kind: 'wood', name: 'White finish', blurb: 'Bright painted wood.', price: 25, swatch: '#dedbd3' },
  { id: 'light-lamp', kind: 'light', name: 'Floor lamp', blurb: 'A warm evening glow.', price: 0, swatch: '#e8b65a' },
  { id: 'light-fairy', kind: 'light', name: 'Fairy lights', blurb: 'Tiny cosy sparkles.', price: 25, swatch: '#f5d48e' },
  { id: 'light-pendant', kind: 'light', name: 'Pendant light', blurb: 'A gentle overhead glow.', price: 30, swatch: '#e7c48c' },
  { id: 'light-window', kind: 'light', name: 'Window light', blurb: 'Let the daylight in.', price: 20, swatch: '#a7c9e8' },
  { id:'furn-water', kind:'furniture', name:'Sky water bowl', blurb:'Cool water in a glazed dish.', price:10, swatch:'#96c2db' },
  { id:'furn-coral', kind:'furniture', name:'Coral water bowl', blurb:'Deep red stoneware on a raised foot.', price:15, swatch:'#b55c55' },
  { id:'furn-fountain', kind:'furniture', name:'Spring fountain', blurb:'Soothing trickle · 25% faster energy recovery during live naps.', price:45, level:2, swatch:'#78b5a6' },
  { id:'furn-shelf', kind:'furniture', name:'Bookshelf', blurb:'Stories in honey oak.', price:20, swatch:'#b98553' },
  { id:'furn-sink', kind:'furniture', name:'Kitchen sink', blurb:'Porcelain and brass.', price:35, swatch:'#f4e7d0' },
  { id:'furn-bath', kind:'furniture', name:'Soaking tub', blurb:'Deep lagoon enamel.', price:45, level:3, swatch:'#58928a' },
  { id: 'furn-cat-tree', kind: 'furniture', name: 'Cat tree & scratch post', blurb: 'Climb, perch, scratch. Essential.', price: 30, swatch: '#b98553' },
  { id: 'furn-armchair', kind: 'furniture', name: 'Armchair', blurb: 'Another excellent nap spot.', price: 25, swatch: '#8c806d' },
  { id: 'furn-coffee-table', kind: 'furniture', name: 'Coffee table', blurb: 'A tiny stage for important things.', price: 20, swatch: '#b98553' },
  { id: 'furn-tv', kind: 'furniture', name: 'Television', blurb: 'Bird documentaries, naturally.', price: 40, swatch: '#414553' },
  { id: 'furn-radio', kind: 'furniture', name: 'Radio', blurb: 'Soft music for loafing.', price: 30, swatch: '#9c704f' },
  { id: 'furn-toy-basket', kind: 'furniture', name: 'Toy storage basket', blurb: 'A basket for the corner. Your cat likes to rummage.', price: 18, swatch: '#d2a45f' },
  { id: 'bowl-blush', kind: 'bowl', name: 'Blush bowl', blurb: 'The classic.', price: 0, swatch: '#f4a7b9' },
  { id: 'bowl-gold', kind: 'bowl', name: 'Golden bowl', blurb: 'Fit for a duchess.', price: 15, swatch: '#e8b65a' },
  { id: 'bowl-mint', kind: 'bowl', name: 'Mint bowl', blurb: 'Fresh and fishy.', price: 15, swatch: '#a9d8c1' },
];
