# Kindred — Living Eyes (design & plan)

> Goal: give the pets **actual eyes** — real 3D eye geometry with **movement** (tracking, saccades, blinks)
> and **pupil dilation** that widens when good things happen (classic cat behaviour) — and make the whole
> system **species-generic** so dogs, rabbits, etc. can reuse it later.

> **Quality-first directive (owner):** best quality, *least likely to look buggy or crap*. This plan
> therefore removes the known bug sources up front (painted double-eyes, fur over eyeballs, naked
> floating spheres, gaze through the skull) rather than patching them later.

Status: **design / not yet implemented**.

---

## 1. Current state (verified)

- Each pet is a **single `SkinnedMesh`** (one merged mesh, one material) — `pets/<id>/model.glb`.
- **Eyes are painted into the albedo texture.** No separate eye mesh, eye material, eye bone or pupil
  geometry exists today — nothing to move or dilate.
- Rig has a **head bone** + head-detail chain: Minka `head`+`head_01…head_13`; Binky `head`+`head_01…head_05`
  and a `jaw`. **No eye bones** in either skeleton.
- **No existing blink/eyelid code** (the DESIGN.md "blinks if available" note was never built).
- Reusable hooks already exist:
  - `ProcRig` (`src/pet/rig.ts`): head look-at (`lookTarget`, `lookYaw/lookPitch`, `lookStrength`) and
    mood inputs `happy`, `excite`, `stroke`, `pounce`, `turnAway`.
  - `Game` (`src/game/game.ts`): spikes `excite` on **good events** (feed 0.8, level-up 1, stroke,
    wand/laser play) and derives `rig.happy` from needs.
  - `Room` (`src/scene/room.ts`): computes **light level** (`night` 0–1, `dim`, lamp intensity).
- The **shell fur** (`src/pet/fur.ts`) still leaves ~12% fur on the face (`mask = 1 - min(0.92, hw*0.88)`),
  so strands *would* grow over new eyeballs unless the eye region is masked to zero.

---

## 2. What we're building

1. **Real eye geometry** — two depth-seated eyeballs (sclera + iris + pupil + glint) with **eyelids**,
   parented to the head bone so they ride every animation.
2. **Eye movement** — gaze controller: smooth tracking (finger/laser/wand/food), natural **saccades** +
   fixations + micro-drift, and **blinks** (incl. the affectionate **slow-blink** quirk already in `pet.json`).
3. **Pupil dilation** — **arousal + light** model. Dilates on positive arousal ("good things"): feed,
   play, cuddle, favourite toy, level-up. Also dilates in low light, constricts in bright light. Cat
   pupils morph **vertical slit ↔ round**; other species differ.
4. **Species-generic** config so the same code serves cats now and other animals later.

---

## 3. Quality guarantees (the "won't look crap" list)

These are hard requirements, each with a concrete mechanism:

| # | Bug we must never show | Mechanism |
|---|---|---|
| Q1 | **Double eyes** (painted eye visible beside/behind geometry eye) | Blank the painted eyes in the texture at build time (§5) — geometry eyes are then the *only* eyes, so no gaze/angle can reveal a second eye. |
| Q2 | **Fur sprouting over the eyeball** | Zero the fur mask at the eye region (extend `makeMask` in `fur.ts`) so shell strands never cover the eyes. |
| Q3 | **Floating / disconnected eyeball** | **Auto-calibrated placement** (§4.1): socket centre, radius and surface normal derived from the actual mesh vertices of the eye region, not eyeballed. |
| Q4 | **Naked sphere = cheap** | Depth-seated in a socket with a fur-coloured rim + **eyelids** that close over the eye (blink) and occlude correctly. |
| Q5 | **Eyes pointing through the skull / wrong way during clips** | Reuse the existing `lookStrength` mute table (sleep/eat/getup…) so eyes go neutral/closed; clamp eye rotation (±~30°) with damped vergence; eyes never exceed the socket. |
| Q6 | **Two rigs behave differently** (Minka v1 vs Binky v2) | All placement is measured, all motion is config-driven; a per-pet QA screenshot gate (§7) catches rig-specific drift before merge. |
| Q7 | **Dilation looks glitchy / wrong** | Dilation is a single damped `uPupil` float driving an ellipse→circle blend (§4.3); light and arousal are smooth signals, no per-frame snapping. |

---

## 4. Design

### 4.1 Placement — measured, not guessed

Eyes must sit exactly where the model's real eyes are. Deterministic per-pet calibration:

1. Locate each eye in the **albedo texture** (a small eye UV region — marked once per pet, or found as
   the high-contrast iris/pupil cluster).
2. Collect the mesh **vertices whose UVs fall in that region**; compute, in the **head-bone local frame**:
   - **socket centre** = centroid of those vertices,
   - **eyeball radius** = region extent (scaled to model units),
   - **socket normal** = average vertex normal (for correct forward-facing orientation).
3. Emit a per-pet `model.eyes` calibration block (below) so the runtime needs no heuristics and the
   result is **stable and reviewable** — the same pattern as `sleepPose` / `scratch` / `bones`.

This removes the "floating/disconnected eye" failure mode entirely: the eye is anchored to the geometry
it was measured from.

### 4.2 Species config (extensibility)

New `eyes` block, first on `PetData`, keyed by `speciesPack` with per-pet overrides:

```ts
interface EyeSpeciesConfig {
  // placement (auto-calibrated per pet, §4.1; species provides only defaults)
  sockets: { left: [x, y, z]; right: [x, y, z] };  // head-local
  radius: number;
  recess: number;              // how far the eyeball sits into the skull

  // appearance
  irisColor: string;           // or [light, dark] ramp
  irisRings: number;           // subtle radial bands
  scleraTint: string;
  glint: boolean;

  // pupil
  pupilShape: 'slit' | 'round' | 'horizontal';
  minPupil: number;            // most-constricted (0 = fully slit)
  maxPupil: number;            // fully dilated (round)
  slitWidth: number;           // slit aspect when constricted (cat)

  // motion personality
  saccadeRate: number;
  saccadeAmplitude: number;
  trackStrength: number;
  blinkInterval: [number, number];
  blinkDuration: number;
  slowBlinkChance: number;
}
```

Defaults keyed by `speciesPack`; per-pet overrides in `pet.json`.

**Locked species defaults (v1):**

| speciesPack | pupilShape | slit morph | default iris | gaze |
|---|---|---|---|---|
| `cat` | `slit` | vertical slit ↔ round | — (per-pet) | side-ish, good peripheral |
| `dog` | `round` | none | warm amber (`#c8925a`) | more front-facing (binocular) |

**Locked per-pet iris colours:**

| Pet | irisColor |
|---|---|
| Minka | light green (`#9fd8a0` or calibrated to reference) |
| Binky | greeny-blue / teal (`#6fb8b2` or calibrated to reference) |

The hex values are placeholders until confirmed against the real eyes during M1 calibration.

### 4.3 Rendering

- One low-poly eyeball per eye, `MeshPhysicalMaterial` with a small `onBeforeCompile` shader (the same
  pattern as `fur.ts`) drawing iris rings + pupil + a specular glint. **`uPupil` is the single uniform**
  that drives dilation and (for cats) the slit↔round shape morph.
- **Socket + lids**: a fur-coloured rim and an **eyelid cap** that closes for blink — so the eye is
  framed by fur and can fully shut, never a naked sphere.
- **Fur exclusion**: eye meshes are separate (not in the `SkinnedMesh` list), so `FurShells` ignores
  them automatically; additionally **zero the fur mask at the eye region** (Q2).
- Eyes parented to `head` → baked clips + `ProcRig` head offsets move them for free.

### 4.4 Gaze / movement controller

New `Eyes` module (`src/pet/eyes.ts`) owning both eyes + per-eye gaze state:

- **Track** `lookTarget` (finger, laser dot, wand tip, food) with shared **vergence** on near targets.
- **Idle wander**: saccades (10–50 ms jumps) + fixation pauses + micro-drift when no target.
- **Blink** on species `blinkInterval`; **slow-blink** when `happy` is high and calm/stroked (ties into
  the existing `slow-blink` quirk; no speech, behaviour only).
- **Gaze gating**: mute/close during `sleep`/`eat`/`getup` via the existing `lookStrength` table; clamp
  eye rotation so it never rotates through the skull (Q5).

### 4.5 Pupil dilation model

```
dilation = clamp( light * wLight + arousal * wArousal , 0 , 1 )
```

- **`light`** (0 dark … 1 bright): from `Room.update`'s `night`/`dim`/lamp state. Dark → dilate, bright → slit.
- **`arousal`** (0..1): a **spike-and-decay** envelope pushed up by every good event (feed, favourite
  food, stroke, wand/laser, level-up, unbox) and decaying smoothly (~-0.3/s) so dilation is a visible
  transient "oh!", not a stuck state.
- `wArousal > wLight` so good things visibly beat ambient light for a moment, but light still sets the
  baseline (a cat in the dark is always dilated).
- Cat: pupil is a **vertical slit** at low `dilation`, rounding out as `dilation → 1`; other species use
  `round`/`horizontal` with no slit morph.

---

## 5. Removing the painted eyes (the core quality decision)

Because eyes are baked into the albedo, geometry eyes would otherwise sit on top of them. The three
options, judged against "best quality / least buggy":

| Option | How | Verdict |
|---|---|---|
| **B. Blank the texture (chosen)** | At build time, inpaint the eye region of the albedo to **sampled surrounding fur colour** (not a flat fill), so the face looks continuous; geometry eyes become the only eyes. | **Best quality/risk balance.** Double-eye becomes impossible (Q1); deterministic; verified per pet by screenshot. |
| A. Overlay geometry over painted eyes | Skip texture work; cover painted eyes with slightly larger geometry eyes. | **Rejected as a shipped approach** — alignment is probabilistic, so gaze/angle edge cases leak a second eye (exactly the "looks buggy" risk). Prototype-only at most. |
| C. Re-sculpt real sockets in Blender | Import, sculpt sockets/lids, re-export. | **Highest fidelity ceiling, highest regression risk** — re-export can disturb skinning, clip floors, fur mask and the tuned `sleepPose`/`scratch`. Keep as a future "hero" upgrade, not v1. |

**Decision: Option B now.** The only per-pet manual step is marking each eye's UV region once (2 pets
today); everything downstream is deterministic and screenshot-verified.

---

## 6. Milestones (quality-gated)

### M1 — Eyes appear, correctly seated (no double-eye, no fur-over-eye)
- `Eyes` class builds two depth-seated eyeballs + lids from auto-calibrated placement (§4.1).
- `uPupil` shader renders iris + pupil + glint.
- Blank painted eyes (build-time inpaint); zero fur mask at eye region.
- Eyes aim at `lookTarget` and settle on idle direction.
- **Gate:** front/side/three-quarter + gaze-extreme + sleep/eat screenshots show **no double-eye, no
  strands over the eye, no floating/disconnect** on Binky and Minka both.

### M2 — Pupil dilation on good things
- `arousal` spike-and-decay wired to feed/stroke/play/level-up/unbox; light baseline from `Room`.
- Cat slit↔round morph.
- **Gate:** "good thing → wider pupils" is obvious; dark → dilated, bright → slit; no snapping.

### M3 — Alive movement
- Saccades + fixations + micro-drift; random blinks + affectionate slow-blink; vergence.
- **Gate:** pet reads as *watching* you; blinks fully close the eye (no sliver).

### M4 — Species extensibility + polish
- Extract `speciesPack` defaults (cat/dog/rabbit) with per-pet `pet.json` overrides.
- Document config; log assets in `ASSET_REGISTER.md`; QA screenshots in `docs/screenshots/`.
- **Gate:** a second species runs with **config only, no code change**.

---

## 7. Acceptance criteria

1. Both cats show real 3D eyes that move (not painted-on).
2. **No double-eye, no fur over the eyeball, no floating/disconnect** at any angle or clip (Q1–Q4).
3. Eyes track finger/laser/wand/food; idle gaze wanders with saccades and blinks; blinks fully close.
4. Pupils **dilate visibly on good events** and **track ambient light** (slit in bright, round in dark).
5. Slow-blink appears when content/stroked; no speech/thought bubbles (owner rule intact).
6. Same system supports another species via config only — no code change.
7. Works identically on Minka (v1 rig) and Binky (v2 rig, no ear bones).
8. New assets logged in `docs/ASSET_REGISTER.md`; QA screenshots captured.

---

## 8. Integration points (exact)

| File | Change |
|---|---|
| `src/types.ts` | add `EyesDef` / `EyeSpeciesConfig`; add `model.eyes?: EyesDef` to `PetData` |
| `src/pet/loader.ts` | normalise `model.eyes` (species defaults + calibration); expose head local frame |
| `src/pet/eyes.ts` | **new** — geometry, shader, gaze, saccades, blink, dilation |
| `src/pet/pet.ts` | construct `Eyes`, parent to head, `update(dt)`; expose `eyes.arouse(x)` |
| `src/pet/rig.ts` | expose `lookTarget`/`happy`/`excite`/`stroke`/`lookStrength` to `Eyes` |
| `src/pet/fur.ts` | **zero the fur mask at the eye region** (Q2) |
| `src/game/game.ts` | `eyes.arouse(x)` on good events; pass light level |
| `src/scene/room.ts` | hand `night`/`dim`/light to the eye controller |
| `scripts/build-pet.mjs` + `pipeline/` | **blank the painted eyes** (build-time inpaint) |
| `pets/<id>/pet.json` | per-pet `model.eyes` overrides (iris colour, calibrated sockets) |
| `docs/ASSET_REGISTER.md` | log new eye assets + the texture-blank step |

No new dependency: Three.js primitives + `onBeforeCompile` (already used in `fur.ts`) + a texture
inpaint at build time.

---

## 9. Decisions (locked)

- **Iris colours**: Minka **light green**; Binky **greeny-blue / teal**.
- **Next species**: **dog** (round pupils, no slit morph, more front-facing gaze) — covered by the
  `dog` species default above.
- **Dilation strength**: start **subtle**, tune up in play-test (avoids overdone "anime" dilation).
- **Blender sculpted-socket pass**: **not planned** — blank + procedural geometry is the permanent
  solution unless the owner later asks for a hero re-sculpt.

## 10. Open questions (remaining)

1. Exact iris hex per pet — confirm during M1 calibration against the real eyes (placeholders above).
2. Dog breed first (affects nothing in v1 — round pupils + amber default covers all; revisit for
   blue-eyed breeds like a husky when a specific dog is ordered).

