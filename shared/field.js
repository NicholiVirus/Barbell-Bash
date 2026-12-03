// BARBELL DASH (FRC Team 2485 Overclocked, Fall CADathon 2026, Game Manual V2): field geometry
// and game constants. Shared by the Node server and the browser.
//
// Coordinates are METERS with the origin at the center of the carpet:
//   +X toward the RED alliance wall, +Y away from the scoring table, +Z up.
// The field (the 2024 Crescendo field, 54' 3" x 26' 11") is mirror-symmetric across the
// CENTERLINE (x = 0): every blue element is the red one with x negated.
// Positions were measured off the manual's top-down field drawings (sections 3 and 3.3) and the
// Crescendo field layout; sizes come from the manual's text. The manual links an Onshape field
// CAD for exact numbers: change them here and every module follows.

export const IN = 0.0254;

export const FIELD = { halfL: 8.2705, halfW: 4.1055 }; // 651.25" x 323.25"

export const ALLIANCES = ['red', 'blue'];
export const sideSign = (alliance) => (alliance === 'red' ? 1 : -1);
export const opponent = (alliance) => (alliance === 'red' ? 'blue' : 'red');

// ---------------------------------------------------------------- match timing (section 4)
export const TIMING = {
  countdown: 3,
  auto: 15,
  teleop: 135, // 2:15
  endgame: 20, // last 20 s of TELEOP
};
export const MATCH_LENGTH = TIMING.auto + TIMING.teleop; // 2:30

// ---------------------------------------------------------------- game elements (section 3.2)
export const LB = 0.4536; // kg
export const PLATE = {
  light: { r: 8.5 * IN, weight: 1.5, mass: 1.5 * LB }, // 17" disc, ~1.5 lb, yellow
  heavy: { r: 10 * IN, weight: 3, mass: 3 * LB }, // 20" disc, ~3 lb, green
  thick: 1 * IN,
  hole: 1.5 * IN, // 3" hole
};
export const BARBELL = {
  length: 60 * IN, // 60" x 2.25" PVC pipe
  r: 1.125 * IN,
  sleeve: 6 * IN, // collar 6" from each end; plates load onto the 6" SLEEVE
  mass: 4 * LB,
  sleeveCap: 6, // six 1"-thick plates fill a 6" sleeve
  tipDiff: 6, // TIPPED when one SLEEVE carries MORE than 6 lb more than the other
};
export const DUMBBELL = {
  length: 6.25 * IN, // 5" handle + two 5/8" heads
  head: 6 * IN, // 6" hex heads
  r: 3.2 * IN, // collision radius on the carpet
  mass: 2 * LB,
};
export const PIECE_WEIGHT = { light: 1.5, heavy: 3 };

export const LIGHT_PLATES_PER_DESK = 60;
export const HEAVY_PLATES_PER_RACK = 20;
export const BARBELLS_PER_ALLIANCE = 8;
export const DUMBBELLS_PER_RACK = 18;

// ---------------------------------------------------------------- scoring (section 6)
// Points are counted twice, independently: once at the end of AUTO and once at the end of ENDGAME.
export const LEVELS = 4;
export const POINTS = {
  leave: 3,
  barbell: { auto: [3, 2, 3, 5], teleop: [3, 2, 3, 5] }, // L1..L4
  light: { auto: [0, 0, 0, 0], teleop: [3, 2, 3, 5] },
  heavy: { auto: [5, 4, 5, 10], teleop: [5, 4, 5, 10] },
  dumbbell: { auto: 3, teleop: 3 },
  climb: [0, 20, 45, 70], // 0..3 robots fully supported by the alliance's NET GAINS
  // the manual defers foul values to the 2026 REBUILT manual (G08)
  minorFoul: 5,
  majorFoul: 15,
};
export const RP = {
  win: 3,
  tie: 1,
  muscle: { barbells: 8, light: 35, heavy: 10 }, // MUSCLE BUILDER
  movement: 51, // MOVEMENT: points from LEAVE + climb
  balanced: { dumbbells: 10, barbells: 6, plates: 30 }, // BALANCED LIFTER
};

// ---------------------------------------------------------------- field elements (RED side, x > 0)
// STARTING LINE: white tape across the field, parallel to the alliance wall.
export const STARTING_LINE_X = 5.37;
export const LINE_W = 2 * IN;

// BIG RACK (3.1.1): 219" x 28.5" x 22" against the alliance wall. 20 HEAVY PLATES stand on top;
// 18 slots along its front lip take 2 DUMBBELLS each.
export const BIG_RACK = {
  depth: 28.5 * IN,
  y0: -1.96,
  y1: 3.6,
  height: 22 * IN,
  plates: HEAVY_PLATES_PER_RACK,
  slots: 18,
  perSlot: 2,
};
export const bigRackFront = (alliance) => sideSign(alliance) * (FIELD.halfL - BIG_RACK.depth);
export const bigRackPlateY = (i) => BIG_RACK.y0 + ((BIG_RACK.y1 - BIG_RACK.y0) / BIG_RACK.plates) * (i + 0.5);
export const bigRackSlotY = (i) => BIG_RACK.y0 + ((BIG_RACK.y1 - BIG_RACK.y0) / BIG_RACK.slots) * (i + 0.5);

// SMALL RACK (3.1.2): along the scoring-table guardrail, 8 BARBELLS stored upright. Holders are
// 20" tall; a stored BARBELL's top is at 60".
export const SMALL_RACK = { cx: 2.91, cy: -3.86, len: 2.05, depth: 0.22, holders: 8, pitch: 0.21, holderZ: 20 * IN };
export const smallRackHolder = (alliance, i) => ({ x: sideSign(alliance) * (SMALL_RACK.cx + (i - 3.5) * SMALL_RACK.pitch), y: SMALL_RACK.cy });

// FRONT DESK (3.1.3): the Crescendo SOURCE. Each alliance's desk sits in the corner on the
// OPPOSING alliance's side; the chute opens toward the field at 60 degrees.
export const DESK = {
  // desk face on the corner at x > 0 (the BLUE desk): from the alliance wall to the guardrail
  p0: [FIELD.halfL, -3.016],
  p1: [6.383, -FIELD.halfW],
  mouthZ: 0.95,
};
export const deskEnd = (alliance) => -sideSign(alliance); // which end of the field the desk is on
export function deskGeom(alliance) {
  const e = deskEnd(alliance);
  const p0 = [e * DESK.p0[0], DESK.p0[1]];
  const p1 = [e * DESK.p1[0], DESK.p1[1]];
  const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
  const n = [-e * 0.5, Math.sqrt(3) / 2]; // into the field
  return { e, p0, p1, mid, n, len: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) };
}

// DUMBBELL RACKS (3.1.5): two neutral floor trays on the far guardrail, 18 DUMBBELLS each (3 x 6).
export const DUMBBELL_RACK = { cx: 1.71, cy: 3.65, x0: 0.88, x1: 2.54, y0: 3.19, cols: 6, rows: 3, dx: 0.225, dy: 0.21 };
export function dumbbellSpots(side) {
  const out = [];
  for (let r = 0; r < DUMBBELL_RACK.rows; r++)
    for (let c = 0; c < DUMBBELL_RACK.cols; c++)
      out.push({ x: side * (DUMBBELL_RACK.cx + (c - (DUMBBELL_RACK.cols - 1) / 2) * DUMBBELL_RACK.dx), y: DUMBBELL_RACK.cy + (r - 1) * DUMBBELL_RACK.dy });
  return out;
}

// GAINS TOWER (3.1.4): an overhead truss spanning the CENTERLINE on four truss legs, a NET GAINS
// panel hanging at each end, and one ALLIANCE rack per side. Each rack has two faces (+Y and -Y);
// each face is a pair of uprights with hooks at 14", 35", 56" and 77" (L1..L4), so 8 BARBELL spots
// per alliance. A BARBELL on a face lies along X, centered between the uprights.
export const TOWER = {
  legX0: 2.28,
  legX1: 2.61,
  legY0: 0.585,
  legY1: 0.89,
  trussZ0: 2.3,
  trussZ1: 2.6,
  netX0: 2.55,
  netX1: 2.61, // NET GAINS outer face (robots climb from the alliance-wall side)
  netY: 0.585,
  netZ0: 0.15,
  rackCX: 1.82, // center of the uprights
  uprightDX: 0.36, // uprights at rackCX +- 0.36
  rackX0: 1.43,
  rackX1: 2.21,
  rackY0: 0.22, // A-frame bases span y 0.22..1.56 on each face
  rackY1: 1.56,
  hookY: 1.4, // BARBELL axis line on each face
  postY: 1.3,
  levelZ: [14, 35, 56, 77].map((h) => (h + 1.25) * IN), // BARBELL center when resting on each hook level
};
export const barbellSpot = (alliance, face, level) => ({ x: sideSign(alliance) * TOWER.rackCX, y: face * TOWER.hookY, z: TOWER.levelZ[level - 1] });
export const RACK_SPOTS = []; // [face, level] for the 8 spots of a rack
for (const face of [1, -1]) for (let l = 1; l <= LEVELS; l++) RACK_SPOTS.push([face, l]);

// ---------------------------------------------------------------- zones (3.3)
const rect = (x0, x1, y0, y1) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
export const mirrorPoly = (poly, s) => poly.map(([x, y]) => [x * s, y]);
const FRONT_DESK_ZONE_POS_X = [
  [FIELD.halfL, -2.557],
  [7.18, -2.557],
  [6.32, -2.993],
  [6.32, -FIELD.halfW],
  [6.383, -FIELD.halfW],
  [FIELD.halfL, -3.016],
];
// protected zones: an opponent touching a robot in its own zone draws a FOUL
export const frontDeskZone = (alliance) => mirrorPoly(FRONT_DESK_ZONE_POS_X, deskEnd(alliance));
export const gainsZone = (alliance) => mirrorPoly(rect(0, 3.1, -1.83, 1.83), sideSign(alliance));
export const smallRackZone = (alliance) => mirrorPoly(rect(1.59, 4.19, -FIELD.halfW, -3.35), sideSign(alliance));
export const dumbbellZone = (side) => mirrorPoly(rect(DUMBBELL_RACK.x0, DUMBBELL_RACK.x1, DUMBBELL_RACK.y0, FIELD.halfW), side);
export const PROTECTED = [
  ['FRONT DESK ZONE', frontDeskZone],
  ['GAINS TOWER ZONE', gainsZone],
  ['SMALL RACK ZONE', smallRackZone],
];

// driver stations along each alliance wall (station 1 is farthest from the scoring table)
export const DRIVER_STATION_Y = [2.45, 0.35, -1.75];
// default start: frame perimeter on the STARTING LINE, facing the field
export const startPose = (alliance, station) => {
  const s = sideSign(alliance);
  return { x: s * STARTING_LINE_X, y: DRIVER_STATION_Y[station - 1], th: s > 0 ? Math.PI : 0 };
};

// ---------------------------------------------------------------- collision geometry
const boxOf = (x0, x1, y0, y1, kind, alliance) => ({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hx: Math.abs(x1 - x0) / 2, hy: Math.abs(y1 - y0) / 2, th: 0, kind, alliance });
export function staticObstacles() {
  const obs = [];
  for (const a of ALLIANCES) {
    const s = sideSign(a);
    obs.push(boxOf(s * FIELD.halfL, bigRackFront(a), BIG_RACK.y0, BIG_RACK.y1, 'bigrack', a));
    const sr = SMALL_RACK;
    obs.push(boxOf(s * (sr.cx - sr.len / 2), s * (sr.cx + sr.len / 2), sr.cy - sr.depth / 2, sr.cy + sr.depth / 2, 'smallrack', a));
    // FRONT DESK: a thick box whose inner face is the desk face
    const d = deskGeom(a);
    const ang = Math.atan2(d.p1[1] - d.p0[1], d.p1[0] - d.p0[0]);
    obs.push({ cx: d.mid[0] - d.n[0] * 0.6, cy: d.mid[1] - d.n[1] * 0.6, hx: d.len / 2 + 0.6, hy: 0.6, th: ang, kind: 'desk', alliance: a });
    // GAINS TOWER: rack faces, legs, net
    for (const f of [1, -1]) {
      obs.push(boxOf(s * TOWER.rackX0, s * TOWER.rackX1, f * TOWER.rackY0, f * TOWER.rackY1, 'rack', a));
      obs.push(boxOf(s * TOWER.legX0, s * TOWER.legX1, f * TOWER.legY0, f * TOWER.legY1, 'leg', a));
    }
    obs.push(boxOf(s * TOWER.netX0, s * TOWER.netX1, -TOWER.netY, TOWER.netY, 'net', a));
  }
  // perimeter walls (thick boxes just outside the carpet)
  const T = 0.5;
  const { halfL: L, halfW: W } = FIELD;
  obs.push({ cx: L + T, cy: 0, hx: T, hy: W + 2 * T, th: 0, kind: 'wall' });
  obs.push({ cx: -L - T, cy: 0, hx: T, hy: W + 2 * T, th: 0, kind: 'wall' });
  obs.push({ cx: 0, cy: W + T, hx: L + 2 * T, hy: T, th: 0, kind: 'wall' });
  obs.push({ cx: 0, cy: -W - T, hx: L + 2 * T, hy: T, th: 0, kind: 'wall' });
  return obs;
}

// ---------------------------------------------------------------- polygon helpers
export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
