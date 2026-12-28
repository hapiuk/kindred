# Cat movements

57 movements, written once in cat terms (hips, chest, head, paws, tail, ears) and solved onto each cat's own skeleton, so a new cat gets the full set when it is built. Made by us; no generation credits.

- **See them:** `node pipeline/motion/preview/live.mjs`, then http://localhost:5199. It shows the cats as the app gets them (`npm run pet:prepare -- minka,binky` first).
- **Change one:** edit `pipeline/motion/clips.mjs` (poses in `poses.mjs`, walking in `gaits.mjs`), then `node pipeline/motion/bake.mjs pets/minka/model.glb`, the same for binky, and `npm run pet:prepare -- minka,binky`.
- **Check:** `node pipeline/motion/check.mjs <model.glb>` finds snaps, floor dips, skating paws and poses that do not join up. The cat builder runs it too. Use it on unpacked models only: packing rescales the mesh, which gives false "paw slides". `qa/cat-movement.cjs` tests the real game.
- **In the app:** `src/pet/director.ts` chooses what plays. Each movement names the pose it starts and ends in (stand, sit, loaf, sphinx, side, back, curl), so a cat always gets up or lies down properly in between. Cats without this library keep the old clip handling in `pet.ts`.

## What the movements are based on
- Walking: 0.77 s per step cycle, paws down 70% of it, hind then front on each side, paw lift 4–7 cm, paws nearly in line. [Farrell 2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4644224), [Bishop 2008](https://pmc.ncbi.nlm.nih.gov/articles/PMC2583958)
- Stalking: same rhythm, hips about 30% lower, head level with the back. [Trank 1996](https://read.qxmd.com/read/8899606/)
- Trot and run: Muybridge plate 718 (1887).
- Sleep: 15–30 breaths a minute. [VCA](https://vcahospitals.com/know-your-pet/home-breathing-rate-evaluation)
- Pounce, kneading, washing order, tail and ear moods: [PetMD](https://www.petmd.com/cat/behavior/why-do-cats-wiggle-before-they-pounce), [kneading](https://en.wikipedia.org/wiki/Kneading_(cats)), [washing](https://www.litter-robot.com/ca/blog/how-do-cats-clean-themselves/), [cat communication](https://en.wikipedia.org/wiki/Cat_communication)

## Limits of the current models
- Eyes (`pipeline/motion/eyes.mjs`, `src/pet/eyes.ts`): the build finds the painted eyes, keeps the cat's own iris colour, and adds real eyes and lids. Movements close them for sleep; the app adds blinks, gaze and pupils that widen for toys, food and attention.
- `peek` and `climb_out` belong to the unboxing crate (`scene: 1`): a cat never picks them by itself. Check with `node qa/unbox.cjs`.
- Minka has no jaw bone. Binky's jaw moves, but the mouth is one sealed surface, so yawns and meows barely show.
- Binky's rig has no bones for one or both ears.
