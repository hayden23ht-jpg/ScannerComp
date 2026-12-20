# Asset manifest & licenses

GRIDIRON 27 ships **no third-party art, audio, fonts or data files**. Every visual and sound is generated
at runtime by code in this repository. Nothing here is taken from the NFL, NFLPA, EA Sports / Madden,
any team, broadcaster or player.

| Asset | How it is produced | Source file | License |
| --- | --- | --- | --- |
| 32 teams (cities, nicknames, colors, abbreviations, stadium names) | Hand-written fictional data in the real conference/division structure | `src/data/teams.ts` | Project original |
| Team shields / logos | Drawn on a canvas from team colors + abbreviation | `src/ui/dom.ts` (`teamBadge`) | Project original |
| Player names, colleges | Random combinations from fictional name pools | `src/data/names.ts`, `src/data/roster.ts` | Project original |
| Ratings, ages, contracts | Procedurally generated from position profiles and a seed | `src/data/roster.ts` | Project original |
| Athletes (body, pads, helmet, facemask, cleats) | Procedural Three.js geometry (lathe/capsule/sphere) on a joint rig | `src/render/athlete.ts` | Project original |
| Jerseys (numbers, nameplates, ref stripes) | Canvas textures | `src/render/athlete.ts` | Project original |
| Field (stripes, numbers, hashes, end zones, midfield) | Canvas texture at runtime | `src/render/field.ts` | Project original |
| Stadium bowl, crowd, ribbon boards, jumbotrons, light rigs, roofs | Procedural geometry, GPU instanced crowd shader, canvas textures | `src/render/stadium.ts` | Project original |
| Football | Lathe geometry + canvas leather texture | `src/render/ballmesh.ts` | Project original |
| Sky (day) | `three/examples/jsm/objects/Sky.js` (Preetham model) | three.js | MIT |
| Image-based lighting | `RoomEnvironment` from three.js examples | three.js | MIT |
| Post-processing (bloom, output) | `EffectComposer`, `UnrealBloomPass`, `OutputPass` from three.js examples | three.js | MIT |
| Crowd, whistle, hits, kicks, horns, UI sounds | WebAudio synthesis (filtered noise, oscillators) | `src/audio/audio.ts` | Project original |
| QB cadence & play-by-play voice | Browser `speechSynthesis` with the user's installed system voices — no recorded or cloned voices | `src/audio/audio.ts` | Uses OS voices |
| Fonts | System font stack (Bahnschrift / Roboto Condensed / Arial Narrow / Arial) — no bundled font files | `src/style.css` | System |

## Runtime dependencies

| Package | Use | License |
| --- | --- | --- |
| three | WebGL renderer, math, examples (sky, environment, post-processing) | MIT |

Dev-only: vite, typescript, vitest (all MIT).

## Importing real-world data

The Creation Center can import a league JSON file (same schema as its export). Importing real team or
player names/likenesses is the user's own responsibility; the project does not include, download or
scrape any such data.
