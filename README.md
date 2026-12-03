# Barbell Dash Sim

A browser-based 3D robot simulator for **BARBELL DASH**, Team 2485 Overclocked's 2026 Fall CADathon game. It plays 3v3 on the 2024 Crescendo field.

- **Practice offline**: drive one robot against up to 5 bots. The match is simulated in your browser.
- **Play online**: share a 4-letter room code. Humans and bots fill the 6 driver stations; extra people spectate.
- **Authoritative server**: one 60 Hz simulation (Node + `ws`). Clients use prediction and interpolation, so driving feels smooth on normal internet.

## Run locally

```bash
npm install
```

```bash
npm start
```

Open <http://localhost:3000>. Use `npm run dev` to restart the server automatically when you edit files.

## Deploy on Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/NicholiVirus/Barbell-Bash)

The repo includes a **Blueprint** (`render.yaml`): one free Node web service.

1. Click the button above while signed in to Render. You can also choose **New → Blueprint** in the dashboard and pick this repo and branch.
2. If Render asks, connect GitHub and give it access to this repo. Without that, pushes don't deploy on their own.
3. Click **Apply** (or **Deploy Blueprint**). Render runs `npm ci`, then `npm start`, and checks `/healthz`.
4. Open the `https://<service>.onrender.com` URL. Share `…/?room=ABCD` links to invite people to a room.

To set it up by hand instead, choose **New → Web Service** with these settings:

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check path | `/healthz` |

Things to know about Render's free plan:

- **It sleeps after about 15 minutes idle.** The first visit then takes 30–60 s to wake it.
- **Rooms live in memory.** A restart or redeploy ends every running match.
- **Pick the region closest to your players.** For lower ping, a paid instance also stays awake.

Render supplies `PORT` itself; the server reads it.

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Drive / rotate | WASD · J/L (or Q/E) | Left stick · right stick |
| Intake (hold) | Shift | RT |
| Auto-align (hold) | Space | LT |
| Elevator L1–L4 · stow | 1–4 · R | A/B/X/Y · LB |
| Score (hang, slide plate, drop dumbbell) | F | RB |
| Load held plate onto left / right sleeve | Z / X | D-pad ← / → |
| Eject | G | D-pad ↓ |
| Climb NET (hold, TELEOP) | H | D-pad ↑ |
| Camera · field/robot oriented · mini-map | C · V · M | View · L-stick · R-stick |
| Pause | Esc | Menu |

Hold **Ctrl** for slow mode when lining up. The full list and a scoring walkthrough are in the in-game **Controls** screen.

## What is simulated

**Match**: 3 s countdown, 15 s AUTO, 2:15 TELEOP. The last 20 s are ENDGAME.

**Scoring twice**: the field is scored at the end of AUTO and again at the end of the match. Both totals count.

| Element | L1 | L2 | L3 | L4 |
|---|---|---|---|---|
| BARBELL on the GAINS TOWER rack | 3 | 2 | 3 | 5 |
| LIGHT PLATE on a racked BARBELL (TELEOP only) | 3 | 2 | 3 | 5 |
| HEAVY PLATE on a racked BARBELL | 5 | 4 | 5 | 10 |

Other points:

- **DUMBBELL** in your BIG RACK: 3.
- **LEAVE** in AUTO: 3.
- **NET climb**: 20 / 45 / 70 for 1 / 2 / 3 robots.

**TIPPING**: a BARBELL tips when one SLEEVE holds more than 6 lb more than the other (LIGHT 1.5 lb, HEAVY 3 lb). Its plates scatter on the carpet.

**Ranking points**:

- Win: 3. Tie: 1.
- MUSCLE BUILDER: 8 barbells, 35 light and 10 heavy plates.
- MOVEMENT: at least 51 points from leave plus climb.
- BALANCED LIFTER: 10 dumbbells, 6 barbells and 30 plates.

**Fouls**:

- Crossing the midline in AUTO: MAJOR.
- Touching an opponent that is climbing or hanging: MAJOR.
- Contacting an opponent inside its protected zones (front desk, gains tower, small rack): MINOR.
- Pinning longer than 3 s: MINOR.

**Robots**: Iron Lifter (does everything), Plate Loader, Dumbbell Dasher, Spotter, Kitbot, plus a **Custom** build where you choose the mechanisms and elevator height.

**Bots**:

- Plan with A* paths that avoid opponents' protected zones.
- Load barbells so they never tip.
- Share NET climb slots.
- Leave the field in time to climb.

## Assumptions

The game manual (V2) is the source. Where it left gaps, these choices fill them:

- **Field geometry** is estimated from the manual's drawings and photos; the Onshape CAD was not available. Positions may be off by a few inches.
- **Foul values** (5 minor / 15 major) and **pinning** (3 s, 6 ft release) come from the 2026 REBUILT manual, which BARBELL DASH defers to.
- **A tie** is worth 1 RP.
- **The STARTING LINE** sits about 2.9 m from the alliance wall.
- **Climbing** needs at least 5 cm of bumper in front of the NET, lined up square.
- **Robots take BARBELLS only from their own SMALL RACK**, and HEAVY PLATES only from their own BIG RACK.
- **Mechanisms** are timed abstractions (grab, load, hang, climb), not full physics.

## Project layout

```
shared/   rules, field geometry, robots, the simulation and the bot AI (used by server and browser)
server/   Express + WebSocket server and room/match management
public/   three.js client: rendering, HUD, input, networking
test/     simulation tests (npm test)
```

## Tests

```bash
npm test
```

The tests cover these areas:

- **A full 6-bot match**: scores add up, pieces are conserved, and there are no AUTO fouls.
- **Determinism** for a given seed.
- **Tipping**.
- **The scoring table**.
- **Fouls**.
- **Pathfinding**.
- **Input decoding**.

## Sources

- BARBELL DASH Game Manual V2 (Team 2485 Overclocked)
- [Barbell Dash Chief Delphi thread](https://www.chiefdelphi.com/t/barbell-dash-team-2485-overclocked-2026-fall-cadathon/526163)
- [2026 REBUILT Team Updates](https://firstfrc.blob.core.windows.net/frc2026/Manual/TeamUpdates/REBUILT_TeamUpdate-Combined.pdf) for foul values

This is an unofficial fan simulator. It is not affiliated with FIRST or Team 2485.
