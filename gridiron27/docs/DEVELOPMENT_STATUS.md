# GRIDIRON 27: development status

Last updated: 2026-12-20. Branch: `claude/pensive-clarke-7y8r6s`.

This file is the honest ledger of what exists. Anything not listed under **Completed** should be treated as missing or partial.

## Completed and playable

| Area | What works |
|---|---|
| Startup | Boot screen with progress bar, WebGL2 capability check with a readable error page, renderer creation in try/catch, frame loop that falls back to the main menu after a runtime error. |
| Rendering (WebGL2, three.js) | Procedural field (stripes, numbers, hashes, end zones, wear), stadium bowl with an instanced animated crowd, LED ribbon, two jumbotrons, light rigs, dome and retractable roofs. Procedural athletes with IK legs and arms, home and away uniforms, a laced football mesh, officials, chains, a sky, night, rain, snow and fog, bloom, shadows. Low / Medium / High / Ultra quality presets. |
| Ball physics | An independent rigid ball with gravity, drag, wind, spiral, wobble and tumble, bounces on the ground with an oblong ball model, and goalpost and upright collisions. Possession changes only through catches, handoffs, snaps, pitches and recoveries. The ball never teleports. |
| Player sim | Momentum locomotion (accel, top speed, cut speed and turning radius from ratings), stamina, procedural catches (contested, body, diving, sideline toe-taps), tackles (form, wrap, dive, hit stick, gang), break-tackle moves (juke, spin, truck, stiff arm, hurdle), fumbles and blocking engagements. |
| Teams and rules | 11 v 11. A pure rules state machine covering downs, distance, first downs, touchdowns, PAT and 2-pt, field goals, safeties, touchbacks, punts, kickoffs and onside kicks, fair catches, out of bounds, the clock (including 2-minute and 10-second runoff rules), timeouts, quarters, halftime, overtime, and penalties (false start, offside, offensive holding, pass interference, delay of game). |
| Playbook | Data-driven: 19 offensive and 11 defensive formations, **763 offensive and 470 defensive plays** with routes, run concepts, blocking schemes, zones, man and blitz assignments, and tags. |
| AI | Position AI (QB progressions and pocket, receivers running and adjusting routes, blockers, defensive zone, man, pursuit and contain), a coach AI (situational play calling, 4th-down, 2-pt and timeout logic, tendency reading) and four difficulty levels (Rookie, Pro, All-Pro, Legend). |
| Controls | Standard-mapping gamepad (PlayStation and Xbox glyphs, rumble) and keyboard with remapping saved to settings. Context-sensitive QB, ball-carrier, receiver and defender controls, and player switching. |
| Pre-snap | Snap, hot routes, motion, audibles, slide protection and RB flip on offense. Coverage shift, press/off, show blitz, DL shift, contain and QB spy on defense. 25/40 play clock with delay of game. |
| Play-call screen | 3-card pages, categories, coach picks, formation filter, play-art diagrams, mouse and gamepad support. |
| Presentation | Broadcast scorebug, down-and-distance, banners and lower thirds, intro orbit, 7 camera modes, camera shake, instant replay from the exact sim frames (speed, scrub, 4 angles), and auto replays for big plays. |
| Audio | Procedural WebAudio crowd bed, whistles, pads, kicks, roars and horns. Play-by-play and QB cadence use the browser's system speech voices only, with no recorded or cloned voices. |
| Modes | Play Now (P1 home, P1 away, local 2P, CPU vs CPU), Practice, Franchise (lite, see below) and Creation Center (edit players and ratings, JSON export and import of the league). |
| Saves | IndexedDB with a localStorage fallback, checksummed envelopes, `.bak` backups and recovery from corruption. Stores settings, the custom league, the franchise and career stats. |
| Weather | Rain and snow lower grip, catching and ball security. Wind moves the ball in flight. Cold reduces kick distance. Visual particles and wet or snowy field materials. |
| Fatigue and injuries | Stamina drains per play and recovers between plays. Injured players (a small chance per contact) leave the depth chart and are replaced automatically. |
| League data | 32 fictional teams (fictional cities, names and colors) in a 2-conference, 8-division structure. Generated fictional rosters. No real league marks, logos, players or likeness. |
| Debug | Overlay toggled with the backquote key or F3: fps, renderer stats, sim phase, ball state and the play name. |

## Tested

- `npx vitest run`: **8 test files** (rules, ball physics, playbook integrity, play sim, kicks, a full CPU-vs-CPU game to the final whistle, save and corruption recovery, franchise schedule and full-season standings). All pass. The full-game test is slow (about 20–60 s), so `testTimeout` is 120 s.
- `npx tsc -p .`: strict typecheck, clean.
- `npx vite build`: production build succeeds.
- `npm run smoke`, a headless Chromium browser smoke test (see `scripts/smoke.mjs`; it needs Playwright and `npm run build && npm run preview` running). It boots, starts a CPU-vs-CPU game and requires the game to reach live plays with no page errors. During development the full user flow was also driven manually through Playwright: menus, intro, kickoff with the kick meter, play calling on both sides, pre-snap, live plays, a touchdown with auto replay, PAT, quarter change and the pause menu.

## Partial

- **Franchise** is "lite": a 17-week schedule (6 divisional plus cross-division games), play or quick-sim each week, standings and a saved season. **Not built:** playoffs, draft, free agency, trades, contracts, player progression, multi-season carry-over.
- **Pass/run balance** in the sim needs tuning (numbers below).
- **Penalties:** only the five listed above exist. Missing: roughing, facemask, intentional grounding, illegal formation, and kick-return penalties.
- **Injuries** last for the current game only outside Franchise. There are no injury durations or an injury report.
- **Commentary** is a small set of templated play-by-play lines spoken with system TTS. There is no colour analyst.
- **Crowd** is low-detail billboard instancing. Up close it reads as texture, not people.
- **Menu tunnel cinematic** works but is visually plain.

## Not implemented (clearly labelled in the game where reachable)

- **Superstar** and **Ultimate Squad** modes are shown on the main menu as "NOT IN BUILD" and cannot be entered.
- **WebGPU renderer**: the game is WebGL2 only. The startup check reports clearly when WebGL2 is missing.
- Coach's challenges and replay review.
- Online play.
- Licensed or real-world assets of any kind (by design).
- Motion-captured animation. Animation is procedural IK plus gait cycles.

## Known bugs and balance issues

Measured headless over several hundred CPU-vs-CPU plays:

| Metric | Current | Target |
|---|---|---|
| Completion % | 56–58 % | 60–67 % |
| Yards per attempt | **≈ 12.6–13.7** (too high) | 6.5–7.5 |
| Air yards per catch | ≈ 12.3 | ≈ 6–7 |
| Catches over 25 yards | ≈ 24 % | under 10 % |
| Designed-run YPC (all defences) | ≈ 2.7 (too low) | 4.0–4.5 |
| Designed-run YPC vs base (non-blitz) defences | ≈ 4.1 | ok |

Causes and other issues:

- Deep zone coverage is too loose, so QBs find open deep shots too often. An attempt to fix this by changing the QB target evaluation made things worse and was reverted. The fix belongs in the safety and corner deep-zone depth and break logic in `src/sim/ai.ts`.
- The CPU calls blitzes too often (especially Legend), which suppresses the run game: 34 % of runs lose yards against mixed defences.
- Most punts are fair caught, and an occasional shanked punt goes out of bounds short.
- At low frame rates the HUD scorebug updates in steps, because it refreshes every 0.25 s.
- Performance has only been measured under SwiftShader software rendering in a headless container (about 10–20 fps at 1280×720 on Medium). **It has not been measured on a real GPU.** Expect much higher, but this is unverified.

## Performance notes

- The sim runs at a fixed 60 Hz step, with at most 6 catch-up steps per frame. Render is decoupled.
- Quality presets scale shadow map size, crowd instance count, pixel ratio, bloom, antialiasing, weather particles and sideline extras.
- The production bundle is a single chunk dominated by three.js. Code splitting has not been done.

## Next priorities (resume point)

1. Tighten deep coverage (safety depth and bail timing, corner trail on go routes) until YPA is about 7. Lower the CPU blitz rate on lower difficulties. Re-run the balance probe, a vitest that sims 300–400 plays and prints completion %, YPA, YPC and sacks.
2. Playoffs and season rollover for Franchise, then progression and a draft.
3. Remaining penalties: grounding, roughing, facemask, illegal formation.
4. A better crowd (impostor atlas) and tunnel cinematic. Code-split the bundle.
5. Real-GPU performance pass and a WebGPU renderer path behind the same `GameRenderer` interface.
6. Superstar mode, which can reuse a single-player camera and control lock on top of the existing sim.

Resume by reading `README.md` (layout, run instructions), then `src/game/match.ts` (the controller tying sim, UI and renderer together) and `src/sim/playsim.ts` (the play simulation).
