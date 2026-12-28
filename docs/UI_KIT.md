# Kindred pixel UI kit (PixelLab, Dec 2026)

Generated with the PixelLab MCP (Pro Flash icons + UI-panel templates), palette locked to the 24 Kindred UI colours
(`#1E1B2E #2D2643 #3B3656 #554C78 #FFF6EC #EBD9C4 #C9B49A #F4A7B9 #D9798F #E96E8F #E8B65A #B9842F #F5D48E #EF8D5E #C4623A #6FC1A4 #3F8F77 #A9D8C1 #A9A3FF #6F67C9 #A7C9E8 #966342 #5E3C2A #D9534F`).
Folder in PixelLab: "Kindred UI Overhaul" (3e469a5a-1ad1-451c-810a-14a66251edef). Working files: `scratch/ui-gen/` (raw downloads, jobs.tsv, slicer/pack scripts).

**Rule: 1 art pixel = 1 CSS pixel.** Never scale sprites by a fractional factor; always `image-rendering: pixelated`.
There are deliberately no speech/thought-bubble assets.

## Files (served from `public/ui/`)
- `icons/lg/*.png` 48x48: feed play nap snap laser coin flame heart, food-{prawns,tuna,salmon,chicken,biscuits,cream,sardines,cheese,default}, banner-{xmas,birthday,home}, mem-{story,fact,quirk,photo,voice}, shop-{furniture,wallpaper,carpet,fabric,wood,light,bowl}
- `icons/sm/*.png` 24x24: hunger energy fun affection paw flame litter book shop gear lock share star close check swap info chev plus; and 13x13 `pip-on` / `pip-off` (ritual stars)
- `frames/*.png` clean 9-slice sources (centre/edges already de-noised). Use CSS `border-image: url(...) L T R B fill / L T R B px stretch` (slice == border width, 1:1):
  - panel: 102x75 slice(l,t,r,b)=[16, 16, 16, 16]
  - dock: 223x41 slice(l,t,r,b)=[22, 19, 22, 19]
  - bar: 109x10 slice(l,t,r,b)=[8, 4, 8, 4]
  - pill: 68x31 slice(l,t,r,b)=[16, 14, 16, 14]
  - pill_gold: 68x31 slice(l,t,r,b)=[16, 14, 16, 14]
  - card: 85x68 slice(l,t,r,b)=[14, 14, 14, 14]
  - btn_gold: 88x32 slice(l,t,r,b)=[16, 15, 16, 15]
  - btn_rose: 88x32 slice(l,t,r,b)=[16, 15, 16, 15]
  - sw_off: 44x24 slice(l,t,r,b)=[14, 11, 14, 11]
  - sw_on: 44x24 slice(l,t,r,b)=[14, 11, 14, 11]
  - fill_gold: 135x12 slice(l,t,r,b)=[8, 5, 8, 5]
  - fill_rose: 135x11 slice(l,t,r,b)=[8, 4, 8, 4]
  - card_on: 81x62 slice(l,t,r,b)=[14, 14, 14, 14]
  - round_lav: 36x36 slice(l,t,r,b)=None
  - knob: 21x22 slice(l,t,r,b)=None
  `knob` (21x22) and `round_lav` (36x36) are plain sprites (not sliced).
  Studded gold corners exist only on `panel` and `dock`; every other frame is plain.

## How the app uses the kit (src/ui/dom.ts, src/styles/ui.css)
- Public files are referenced as `url(/ui/frames/X.png)` in CSS (Vite rewrites to `../ui/frames/X.png` in `dist/assets/*.css`, base `./`) and as `${import.meta.env.BASE_URL}ui/icons/<lg|sm>/<name>.png` in `<img>` tags.
- CSS `border-image` slice order is top right bottom left; the insets above are listed left, top, right, bottom. dock = `19 22 19 22`, pill = `14 16 14 16`, btn = `15 16 15 16`, switch = `11 14 11 14`, bar = `4 8 4 8`, fill_gold = `5 8 5 8`, fill_rose = `4 8 4 8`, panel/card/card_on = 16 / 14 / 14.
- Helpers: `sprite('lg'|'sm', name)`, `icon(key, cls?)` (old keys: feed play nap snap laser bolt ball heart paw coin flame book cart gear trash share lock check close swap info star; `'xl'` picks the 48px variant for flame/paw), `pawIcon()`, `pawsText(n)`, `pip(on)`, `fillBar(frac, rose?)` / `setFill(el, frac)` for `.bar` fills (sets `--p`, hidden at 0%).
- Mapping: dock buttons = lg feed/play/nap/snap; the four need rings in one row = sm hunger/energy/fun/affection; shop headings = lg shop-*; foods = lg food-* (`FoodDef.sprite` in src/game/packs.ts); memory types = lg mem-*; banners = lg banner-*; ritual stars and coach dots = pip-on/pip-off.
- HUD layout (owner, 0.6.0 feedback): nameplate top-left, the four need rings in one row at the **top right** (40px rings under 370px wide), and the **Menu** paw button directly **under the nameplate** with the mood face beside it. The Menu button uses the 24×24 lavender `icons/sm/menu-paw.png` (not the gold currency paw); it drops the side actions down the left edge (labels to the right; two icon columns under 620px tall) and switches from `pill` to `pill_gold` when open. Settings and the closed Menu surface the update dot, pushed out to the frame corner (`.round>.new-dot`).
- `sw_on` has a mint knob baked in; the CSS draws the cream `knob` sprite over it (`.switch::after`).
- `round_lav` is used as the highlight disc behind the Nap icon while the pet is napping. `chev`, `plus`, `star`, `info`, `heart` (lg), `coin` (shop balance only) exist as keys but are mostly unused so far.

## Additions (25 Dec 2026)
- Edit room: `sm/edit`, `sm/store`, `sm/rotate`, `lg/edit` (PixelLab 24/48px).
- App update: `sm/update` (cloud + download arrow), `lg/update` (gift box with ribbon and sparkle, for an "update available" card/banner), `sm/refresh` (circular arrow, same sprite as rotate). For progress use the `bar` track + `fill_gold` frames; for buttons `btn_gold` (Update) and `pill` (Later).
- Update flow icons (all PixelLab): lg `update` (gift: update available), `update-install` (parcel + arrow: installing), `update-ok` (gold seal + check: up to date), `update-offline` (sleepy cloud with slash: no connection), `update-fail` (damaged parcel + red !: failed); sm `update`, `refresh`, `download`, `verified` (shield check: SHA-256 verified), `warn` (triangle), `new` (16x16 notification dot for the settings gear/HUD badge). Progress bar = `bar` track + `fill_gold` frames (tint `fill_rose` on error).

## House-builder editor icons (26 Dec 2026)
Drawn with PixelLab Workbench exact grids (free), 24x24, kit palette, in `public/ui/editor/`: `door`, `window`, `wall`, `roof`, `floor-slate`, `floor-clay`, `floor-path`, `floor-grass`, `build`, `blueprint`, `decorate`, `move`, `outside`, `keepsake`. Load as `${import.meta.env.BASE_URL}ui/editor/<name>.png`. **Blueprint** and **Keepsakes** use the 24px `blueprint` and hanging-frame `keepsake` sprites in the Decorate header; `decorate`, `move`, and `outside` appear in the Blueprint toolbar. Reuse `sm/refresh` for Undo, `sm/close` for Erase and `sm/check` for Next/Finish. The four `floor-*` swatches use the real in-game tile colours (Slate #80969b, Clay #cc835e, Path/Grass #8bac72); Path and Grass use different patterns.

## Mood faces are shared HUD chrome (26 Dec 2026)
`public/ui/moods.png` is one 60×60 Minka sheet (3×3 cells of 20×20: blissful, content, peckish, bored, clingy, sleepy, mopey, dreaming, zoomies). The HUD uses it for every pet; there is no per-pet mood-sheet probe.

## Floors & walls picker (27 Dec 2026)
Blueprint > **Floor** opens it: the planner's tool row shows two text-pill tabs **Floors** / **Walls** (`pill`, `pill_gold` when open) and Roof; above the dock one scrolling row of swatch cards (`card`, `card_on` selected, gold label) shows that category. Swatches are `public/ui/surfaces/{sm,lg}/<id>.png` (26 / 40 px incl. the 1px ink outline, 1:1), made from the real in-game textures by `tools/surfaces.py`. The main-row Floor tool shows the current floor's `sm` swatch. Outdoor ground keeps the `editor/floor-*` icons in the Outside tool.

## First-run onboarding screens (27 Dec 2026)
`src/ui/onboard.ts` + `src/styles/onboarding.css` are the shared kit for the question screens (`src/ui/age-onboarding.ts`) and the home choice (`src/ui/home-choice.ts`):
- `stepHead()` — Back (`pill`, flipped `sm/chev`) · progress (`pip-on`/`pip-off`) · Skip (`pill`); `pill_gold` while pressed. One "Skip" per screen (the regression scripts rely on it).
- `portrait(game)` — the cat's own `pets/<id>/portrait.png`, cropped to head and shoulders over a blush backdrop inside a `card_on` frame. `heroIcon()` — a 48px sprite in a `card` frame (`lg/banner-home`, `ui/onboarding/nametag`, `ui/onboarding/bell`).
- Fields: `.onb-field` wraps a transparent input in the `card` frame (`card_on` on focus); dates get a "Choose a date" placeholder and a clear (`sm/close`) button. Age is a stepper (`round_lav` discs) with a "Not sure" `pill` chip.
- `optionCard()` — big tappable `card` (selected = `card_on` + `sm/check`) with a 104×78 render thumbnail (`ui/starters/*.jpg`, 2x JPEG renders from `scratch/starter-thumbs.cjs`), a 24px title icon (`ui/onboarding/key`, `ui/editor/build`) and a `pill` tag.
- Footer buttons are the existing `.btn.primary` (`btn_gold`) / `.btn.ghost` (`pill`), 48px tall. The question card keeps one height (min 588px) so the header and Next never jump between steps.
- New sprites: `public/ui/onboarding/bell.png` 48, `nametag.png` 48, `key.png` 24 (exact grids, `scratch/hud-gen/onboarding.py`).
