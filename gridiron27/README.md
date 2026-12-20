# GRIDIRON 27

A browser-based 3D American football game: 11-on-11 with a physics football, procedural catching
and tackling, a full rules engine, play calling from a 1,200+ play data-driven playbook, CPU coaches,
weather, instant replay and a lightweight franchise mode. Built with TypeScript, Three.js (WebGL2) and Vite.

All teams, players, logos, stadiums and names are **fictional** and generated procedurally. There are no
NFL or EA/Madden assets, marks, rosters or audio in this project (see `docs/ASSET_MANIFEST.md`).

> Status: playable vertical slice, not a finished AAA product. What works, what is partial and what is
> missing is tracked honestly in [`docs/DEVELOPMENT_STATUS.md`](docs/DEVELOPMENT_STATUS.md).

## Install & launch

Requirements: Node.js 20+ and a browser with WebGL2 (current Chrome, Edge, Firefox or Safari).

```bash
cd gridiron27
npm install
npm run dev        # http://localhost:5173  (development server)
npm run build      # production build into dist/
npm run preview    # serve the production build on http://localhost:4173
npm test           # automated tests (rules, scoring, possession, sim, kicks, saves, franchise)
npm run typecheck  # TypeScript strict type check
npm run smoke      # browser smoke test against a running preview (needs Playwright + Chromium)
```

`dist/` is a static site (relative asset paths), so it can be hosted from any static web server or opened
through `npm run preview`. Click or press a key once on the menu to enable audio (browser autoplay rules).

If WebGL is unavailable the game shows a readable error with fixes instead of a blank page. If the GPU
context is lost the renderer pauses drawing and resumes when the browser restores it. Runtime errors
inside a match return you to the main menu with a message rather than freezing.

## Controls

Controllers: any browser "standard mapping" gamepad — PS5 DualSense / PS4 and Xbox controllers are
detected and the on-screen glyphs switch to ✕○□△ or A B X Y. Player 1 uses the first pad (or the
keyboard), Player 2 the second pad for local head-to-head.

| Action | Pad (PS / Xbox) | Keyboard (default, remappable) |
| --- | --- | --- |
| Move | Left stick | W A S D / arrows |
| Sprint | R2 / RT | Shift |
| Protect ball / strafe | L2 / LT | Ctrl or C |
| Snap, kick meter | ✕ / A | J, 1 or Space |
| Pass to receiver 1–5 | ✕ ○ □ △ R1 / A B X Y RB | J K U I L (or 1–5) |
| Pass touch | tap = lob, medium = touch, hold = bullet | same |
| Throw away | L1 / LB | Q |
| Juke / truck / protect | Right stick ← → / ↑ / ↓ | F H / T / G |
| Spin · hurdle · stiff arm · dive (QB slide) | ○ · △ · ✕ · □ | K · I · J · U |
| Switch player (defense) / switch to target (offense) | ○ / B | K |
| Play the ball (D) / aggressive catch (O) | hold △ / Y | hold I |
| Dive tackle · hit stick | ✕ / A · R1 or RS ↑ | J · L or T |
| Pre-snap: hot route · motion · audible · flip · slide | △ · L1 · □ · R1 · D-pad ↓ | I · Q · U · L · N |
| Pre-snap D: switch · press/off · show blitz · DL shift · contain · spy | ○ · □ · △ · L1 · R1 · D-pad ↑ | K · U · I · Q · L · R |
| Play call: pick card 1/2/3 · page · category · formation filter | □ ✕ ○ · L1/R1 · D-pad ↑↓ · Create/View | U J K · Q/L · R/N · Tab |
| Camera | Create / View | Tab |
| Pause (replay, timeout, box score) | Options / Menu | Esc or Enter |
| Debug overlay | — | ` (backquote) or F3 |

Keys are remapped in **Controls** on the main menu (click a row, press a key). Settings and key maps are
saved in IndexedDB.

## Modes

- **Play Now** — exhibition vs CPU (home or away), local 2-player, or CPU vs CPU spectating.
  Difficulty (Rookie / Pro / All-Pro / Legend), quarter length and weather are selectable.
- **Franchise (lite)** — choose a team, 17-game schedule with divisional home-and-away games, play or
  sim each week, league standings; saved automatically. No playoffs/draft/trades yet.
- **Practice** — run any offensive play from the playbook against CPU defenses at the same spot.
- **Creation Center** — browse/edit any player (name, number, all 45 ratings), save a custom league,
  export/import the whole league as JSON (this is how you bring in your own roster data).
- **Superstar** and **Ultimate Squad** appear in the menu but are clearly marked *not implemented*.

## Project layout

```
src/core      rng, math, input (keyboard+gamepad), save store (IndexedDB, checksummed)
src/data      fictional teams (32, real conference/division structure), name pools, rosters, league
src/playbook  routes, 19 offensive + 11 defensive formations, 763 offensive / 470 defensive plays
src/sim       ball physics, players, AI, contact (catching/blocking/tackling), play simulation, rules
src/game      game flow (rules <-> sim), CPU coach, match controller, franchise, settings
src/render    Three.js scene, procedural athlete rig + IK, field, stadium + crowd, camera, menu cinematic
src/audio     procedural WebAudio + speech synthesis
src/ui        DOM overlay: play call cards, play art, helpers
tests/        vitest suites
docs/         development status, asset manifest
```

The simulation is fully independent of rendering: every play can run headless (tests run hundreds of
plays and complete CPU-vs-CPU games), and the renderer only reads the per-tick view records the sim writes —
the same records instant replay plays back, so replays are exact.
