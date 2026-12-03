// Robot presets: a swerve drivetrain plus a set of mechanisms (MODS). Physics only uses these
// numbers; the 3D model is procedural. Robot rules (section 8): frame perimeter <= 120",
// start <= 42" tall, may grow to 84" and extend 14" past the frame perimeter in one direction.

import { IN, TOWER } from './field.js';

const BUMPER = 3.5 * IN; // bumper thickness each side

// Elevator carriage heights: index 0 = stowed, 1..4 = holding a BARBELL / PLATE level with that hook level.
const LEVEL_Z = [0.3, ...TOWER.levelZ];

// Mechanisms a robot can have. `level` = highest hook level its elevator reaches (0 = no elevator).
export const MOD_INFO = {
  barbell: 'BARBELL gripper (SMALL RACK + carpet)',
  plate: 'PLATE gripper (carpet, FRONT DESK, own BIG RACK)',
  dumbbell: 'DUMBBELL intake (carpet + DUMBBELL RACKS)',
  loader: 'Onboard loader (slides the held PLATE onto the held BARBELL)',
  climber: 'NET climber',
};
export const MOD_DEFAULTS = { barbell: true, plate: true, dumbbell: true, level: 4, loader: true, climber: true };

export function sanitizeMods(m) {
  const out = { ...MOD_DEFAULTS };
  if (!m || typeof m !== 'object') return out;
  for (const k of ['barbell', 'plate', 'dumbbell', 'loader', 'climber']) if (k in m) out[k] = !!m[k];
  if (Number.isInteger(m.level)) out.level = Math.max(0, Math.min(4, m.level));
  return out;
}

const frame = (l, w) => ({ frameL: l, frameW: w, length: l * IN + 2 * BUMPER, width: w * IN + 2 * BUMPER });

const base = {
  drive: 'swerve',
  ...frame(30, 30),
  height: 0.5,
  mass: 62, // kg incl. battery + bumpers
  maxSpeed: 4.3,
  accel: 9,
  maxOmega: 6,
  angAccel: 24,
  reach: 0.36, // 14" extension past the frame perimeter (G12)
  elevator: { speed: 1.8, setpoints: LEVEL_Z, tolerance: 0.04 },
  times: {
    grabBarbell: 0.55, // lift a BARBELL straight up out of a SMALL RACK holder
    grabPiece: 0.25, // carpet / BIG RACK pickup
    hang: 0.45, // set a BARBELL on the hooks
    loadPlate: 0.5, // slide a PLATE onto a SLEEVE
    dropDumbbell: 0.3,
    climb: 3.0,
    deskGap: 0.9, // s between LIGHT PLATES from the human player
  },
};

export const ROBOTS = {
  ironlifter: {
    ...base,
    id: 'ironlifter',
    name: 'Iron Lifter',
    blurb: 'Does it all: BARBELL + PLATE + DUMBBELL grippers, onboard loader, L4 elevator and a NET climber.',
    mods: { ...MOD_DEFAULTS },
  },
  plateloader: {
    ...base,
    id: 'plateloader',
    ...frame(32, 28),
    name: 'Plate Loader',
    blurb: 'Builds loaded BARBELLS: grabs a BARBELL, slides PLATES on both SLEEVES, hangs it up to L4. No DUMBBELLS.',
    maxSpeed: 4.0,
    mods: { barbell: true, plate: true, dumbbell: false, level: 4, loader: true, climber: true },
  },
  dasher: {
    ...base,
    id: 'dasher',
    ...frame(24, 24),
    name: 'Dumbbell Dasher',
    blurb: 'Small, quick DUMBBELL runner with a climber. No elevator.',
    mass: 50,
    maxSpeed: 5.0,
    accel: 11,
    mods: { barbell: false, plate: false, dumbbell: true, level: 0, loader: false, climber: true },
  },
  spotter: {
    ...base,
    id: 'spotter',
    ...frame(28, 28),
    name: 'Spotter',
    blurb: 'PLATE specialist: feeds PLATES onto racked BARBELLS from the ends (L1-L3) and climbs.',
    maxSpeed: 4.5,
    mods: { barbell: false, plate: true, dumbbell: false, level: 3, loader: false, climber: true },
  },
  kitbot: {
    ...base,
    id: 'kitbot',
    ...frame(28, 28),
    name: 'Kitbot',
    blurb: 'Simple DUMBBELL bot. No elevator, no climber.',
    maxSpeed: 3.6,
    accel: 7,
    mods: { barbell: false, plate: false, dumbbell: true, level: 0, loader: false, climber: false },
  },
  custom: {
    ...base,
    id: 'custom',
    name: 'Custom robot',
    blurb: 'Your own build: pick its mechanisms below.',
    custom: true,
    mods: { ...MOD_DEFAULTS },
  },
};
export const ROBOT_IDS = Object.keys(ROBOTS);

// Full config for a robot id (+ the custom mods when the preset allows changes).
export function getRobotConfig(id, mods) {
  const p = ROBOTS[id] || ROBOTS.ironlifter;
  const m = p.custom ? sanitizeMods(mods) : { ...p.mods };
  if (m.level === 0) m.loader = m.loader && m.barbell; // loader works at any height
  return { ...p, mods: m };
}

export const pushForce = (cfg) => cfg.mass * 9.81 * 1.1;

export function modsLabel(m) {
  const parts = [];
  if (m.barbell) parts.push('Barbell');
  if (m.plate) parts.push('Plate');
  if (m.dumbbell) parts.push('Dumbbell');
  parts.push(m.level ? `L${m.level}` : 'no elevator');
  if (m.loader) parts.push('loader');
  if (m.climber) parts.push('climb');
  return parts.join(' · ');
}

// Random but sensible build for practice bots.
export function randomPreset(rand = Math.random) {
  const pool = ['ironlifter', 'plateloader', 'dasher', 'spotter', 'ironlifter', 'kitbot'];
  return pool[Math.floor(rand() * pool.length)];
}
