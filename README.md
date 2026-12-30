# RIG SEVEN — Chapter One: Black Tide

A browser-based survival-horror game. Lucian is a maintenance hand on Platform Seven, an
aging oil rig in the North Sea. A blast tears open a laboratory three decks down. The crew
that comes back up is no longer crew.

Built with three.js, TypeScript and Vite. Plays on desktop and on phones.

![Platform Seven in the storm](docs/screenshot-intro.png)

![Lucian on the main deck](docs/screenshot-gameplay.png)

---

## The chapter

| Beat | What happens |
| --- | --- |
| Cold open | Letterboxed establishing shot of the rig in a storm, then Lucian at the wellhead. |
| Blast | A shockwave lifts the sea. Sirens. The lights brown out. Screams start below. |
| Survival | Zombies come up from the lower decks. A pipe wrench is the only weapon. |
| The lab | A voice log from Dr. Aris explains the sample and the water. |
| The boat | Down the aft stairs, past the containers, release the davit. |

The HUD tracks **Condition** (health) and **Infection**. A bite raises infection, hits lower
condition. Dying returns you to the last checkpoint.

## Controls

**Desktop**

| Input | Action |
| --- | --- |
| `W A S D` / arrows | Move |
| Mouse | Look (click the viewport to lock the pointer) |
| `Shift` | Sprint |
| `Space` | Dodge (brief invulnerability) |
| Left mouse / `J` | Swing the wrench |
| `F` | Drop a flare |
| `E` (hold) | Interact — valve, davit |
| `Esc` / `P` | Pause |
| `Enter` | Skip a cutscene |

**Mobile (primary target)**

Left thumb stick to move, drag anywhere on the viewport to look, and the four action
buttons bottom-right: swing, use, dodge, flare. Sprint engages when the stick is pushed
past ~92%.

## Rendering

Everything below is implemented in this repository and switchable per quality preset
(`?q=low|medium|high|ultra`) — not a checklist of buzzwords.

- **Photo-scanned PBR materials** — Poly Haven scans (metal plate, rusty steel, anti-slip
  concrete, corrugated iron, container side, hessian) with albedo / normal / ARM / displacement.
- **Parallax occlusion mapping** — `createPomMaterial` ray-marches the displacement map in
  tangent space and reconstructs the cotangent frame; the depth-corrected UVs feed the
  normal and grime sampling. Used on the deck, bulkheads, containers and pipework.
- **Clearcoat flake shader** — `createFlakeMaterial` splits paint colour from flake colour and
  adds a clearcoat layer with view-dependent flake sparkle for the painted steel.
- **Planar reflections** — `ReflectionProbe` renders the scene from a mirrored camera with an
  oblique clip plane; the deck samples it for wet-surface reflections.
- **Ripple simulation** — a ping-pong GPU heightfield receives impacts (footsteps, splashes,
  the blast) and perturbs the deck normals and the ocean surface.
- **Cascaded shadow maps** — three cascades fitted to the camera frustum each frame.
- **Volumetric fog** — a raymarched pass with 3D noise, lit by the moon, the practicals and
  the fire; the same depth buffer drives the god-ray pass.
- **God rays** — radial occlusion march toward the moon with anisotropic falloff and streaks.
- **Heat haze** — screen-space distortion around the fire and the blast.
- **Per-object motion blur** — a velocity buffer written from per-object previous world
  matrices, reprojected in the final composite.
- **Ocean** — Gerstner swell in the vertex stage, an animated normal field, Fresnel water,
  foam on the crests, and the ripple field injected into the normals.
- **Sky and weather** — equirectangular storm clouds generated from spherical fbm, sheet
  lightning, wind-driven rain with streak geometry and splash ripples.
- **Post** — ACES tonemapping, exposure, bloom, grade, chromatic aberration, grain, vignette.

Audio is synthesised in-repo (additive and noise synthesis rendered to `.ogg`): wind and sea
bed, a low string drone, footsteps, growls, the blast, the siren, UI.

## Fonts and type

Self-hosted only, all open-source: **Barlow Condensed** (UI and headings), **Cormorant
Garamond** (italic chapter titles), **IBM Plex Mono** (labels, telemetry). No web-font CDN,
no generated letterforms.

## Run it

```bash
npm install
npm run dev        # http://localhost:12000
npm run build      # typecheck + production bundle into dist/
npm run preview    # serve the production build
```

Requires WebGL2. The `high` and `ultra` presets assume a discrete GPU; `low` runs on
integrated graphics and mid-range phones.

### Debug query params

| Param | Effect |
| --- | --- |
| `?q=low\|medium\|high\|ultra` | Force a quality preset |
| `?skipintro=1` | Jump straight into gameplay |
| `?vol=0` `?god=0` `?bloom=0` `?ssr=0` | Disable individual post effects |

`tools/screenshot.mjs` drives the dev server with headless Chromium and writes a PNG; it is
how the visuals were regression-checked during development.

```bash
node tools/screenshot.mjs "http://localhost:12000/?skipintro=1" out.png 12000
```

## Structure

```
src/
  main.ts               boot, loading screen, fatal error surface
  core/
    Engine.ts           renderer, camera, cascaded shadow lights, frame loop
    Assets.ts           asset manifest and loading
    Materials.ts        PBR, POM, flake and translucent material factories
    PostFX.ts           scene RT, volumetrics, god rays, bloom, motion blur, grade
    Sky.ts              storm sky, moon, lightning
    Ocean.ts            Gerstner ocean with ripple injection
    Rain.ts             wind-driven rain volume
    Ripple.ts           GPU heightfield ping-pong
    ReflectionProbe.ts  planar mirror probe with oblique clipping
    Quality.ts          presets and capability probe
    Textures.ts         generated textures (clouds, grime, decals, alpha masks)
    Audio.ts            positional audio, beds, stingers
    Input.ts            keyboard, pointer lock, touch stick and buttons
  world/
    Level.ts            platform geometry, props, interactables, lighting
    Player.ts           movement, camera rig, collisions, combat
    Zombie.ts           state machine: idle, hunt, attack, stagger, die
    Humanoid.ts         procedural character mesh with a rigged arm
    Cutscene.ts         beat sequencer with camera tracks and subtitles
    Game.ts             chapter flow, checkpoints, HUD wiring
```

## Credits

- Engine: [three.js](https://threejs.org) r171
- Photo-scanned materials and HDRI: [Poly Haven](https://polyhaven.com) (CC0)
- Type: Barlow Condensed, Cormorant Garamond, IBM Plex Mono (SIL OFL)

Everything else — geometry, shaders, audio, story — is generated by the code in this repo.
