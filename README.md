<p align="center">
  <img src="docs/img/banner.jpg" alt="Kindred: your real cat, living in a cosy little home on your phone" width="100%">
</p>

<p align="center">
  <a href="https://hapitech.dev/kindred/"><b>Website</b></a> ·
  <a href="#play">Play</a> ·
  <a href="#a-home-of-its-own">Homes</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#build-it">Build it</a>
</p>

Kindred turns a real cat into a small 3D companion. Each one is modelled on somebody's own cat, from the markings to the eyes, and moves in to a little house in the woods that you build and look after together.

It is an Android app by [HapiTech](https://hapitech.dev). There are no speech bubbles and nothing talks for the cat. It shows how it feels the way cats do.

<table>
  <tr>
    <td width="33%"><img src="docs/img/home.png" alt="A black and white cat on a pink rug in a sunny living room"></td>
    <td width="33%"><img src="docs/img/toys.png" alt="The toy shelf, with a laser pointer, automatic feather, treat puzzle and robot mouse"></td>
    <td width="33%"><img src="docs/img/nightwatch.png" alt="Night Watch: a cat guards a biscuit tin from mice on a quilt"></td>
  </tr>
  <tr>
    <td align="center"><b>Live together</b><br>Feed, cuddle, nap, take photos</td>
    <td align="center"><b>Collect toys</b><br>Three boxes, eleven toys, odds always shown</td>
    <td align="center"><b>Play</b><br>Five games made for short breaks</td>
  </tr>
</table>

## Play

| Game | What you do |
|---|---|
| **Firefly Chase** | Lead a light from the leaf to the paw print so your cat can catch it |
| **Feather Flutter** | Sweep the feather through the flag, then dip it when the ears perk up |
| **Paw Prints** | Watch, listen, and tap the pads back in the right order |
| **Cushion Rally** | Bat a soft ball back and forth and aim for the stars |
| **Night Watch** | Set out toys and pounce to keep the mice off the biscuits |

<p align="center">
  <img src="docs/img/firefly.png" alt="Firefly Chase" width="30%">
  <img src="docs/img/pawprints.png" alt="Paw Prints" width="30%">
  <img src="docs/img/rally.png" alt="Cushion Rally" width="30%">
</p>

## A home of its own

Move in to a ready-made home or draw your own, room by room. Walls, windows, roof, floors, furniture and garden can all be changed, and the light follows the real time of day.

<p align="center">
  <img src="docs/img/cottage.jpg" alt="Cosy cottage with a red roof" width="32%">
  <img src="docs/img/cabin.jpg" alt="Two-room log cabin with a green roof" width="32%">
  <img src="docs/img/studio.jpg" alt="Garden studio with a blue roof" width="32%">
</p>

The cat makes itself at home too. It wanders round the furniture, naps on the sofa, scratches its post, watches the birds from the window and goes out through the cat flap.

## How it works

- **One app, any cat.** The app ships without a cat of your own. Each cat is a signed pack holding its model, movements and character, added with a one-time code.
- **Everything stays on the phone.** Saves, photos and memories are stored on the device.
- **Drawn in real time.** The fur, eyes, weather, water and most of the house are made in code with Three.js.
- **A shared set of movements.** 57 cat movements are fitted to each new cat by the pipeline in [`pipeline/`](pipeline).

| Folder | What is in it |
|---|---|
| [`src/game`](src/game) | Needs, daily life, saves, toys and the five [games](src/game/minigames) |
| [`src/scene`](src/scene) | The house, garden, woodland, light and weather |
| [`src/pet`](src/pet) | Fur, eyes, movement and loading cat packs |
| [`src/ui`](src/ui) | Screens, the house builder and onboarding, in a [pixel art kit](docs/UI_KIT.md) |
| [`pipeline`](pipeline) | Turning a model into a finished, signed cat |
| [`android`](android) | The Capacitor Android project |

More detail: [movement](docs/MOVEMENT.md) · [eyes](docs/EYES.md) · [interface kit](docs/UI_KIT.md)

## Build it

You need Node 22 or newer.

```bash
npm install
npm run build    # type check and production build
npm run dev      # development server
```

The cats themselves are not in this repository, because each one belongs to its family. Without one the app builds but stops at its loading screen, so this copy is mainly for reading the code.

## Made with

[Three.js](https://threejs.org), [Capacitor](https://capacitorjs.com), [Vite](https://vite.dev), TypeScript and Blender. Fonts are Fraunces, Nunito and Caveat (SIL Open Font License). Some floor and wall textures come from [Poly Haven](https://polyhaven.com) (CC0). Some furniture was made with Meshy, and the interface art with PixelLab.

## Licence

© HapiTech. All rights reserved. The source is public to read. Please ask before reusing the code or artwork. Third-party parts keep their own licences.
