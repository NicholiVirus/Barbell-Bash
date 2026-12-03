// Authoritative BARBELL DASH match simulation. Runs unchanged on the Node server (online play)
// and in the browser (offline practice). Fixed 60 Hz step, seeded RNG (deterministic replays).

import * as F from './field.js';
import { getRobotConfig, pushForce } from './robots.js';

export const TICK = 1 / 60;

const { BARBELL, PLATE, DUMBBELL, TOWER, BIG_RACK, SMALL_RACK, TIMING, POINTS } = F;
const HALF_BAR = BARBELL.length / 2;
const COLLAR = HALF_BAR - BARBELL.sleeve; // collar distance from the BARBELL's center
const BAR_I = BARBELL.length ** 2 / 12; // rod inertia / mass
const BAR_PTS = [-0.762, -0.57, -0.38, -0.19, 0, 0.19, 0.38, 0.57, 0.762]; // collision samples along a BARBELL
const BAR_R = 0.045;
const TIP_RADIUS = 1.22; // tipped BARBELLS scatter inside an 8 ft circle
export const PIN_TIME = 3.0; // s (REBUILT pinning rule)
export const PIN_RELEASE = 1.8; // m (6 ft) gap that ends a pin
const FACE_TOL = Math.cos((25 * Math.PI) / 180);
export const NET_OVERLAP = 0.05; // m of bumper that must sit in front of the NET to climb it

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const r3 = (v) => Math.round(v * 1000) / 1000;
const r2 = (v) => Math.round(v * 100) / 100;

export const SLOT_OF = { barbell: 'bar', light: 'plate', heavy: 'plate', dumbbell: 'db' };
export const TYPE_CHAR = { barbell: 'b', light: 'l', heavy: 'h', dumbbell: 'd' };
export const CHAR_TYPE = { b: 'barbell', l: 'light', h: 'heavy', d: 'dumbbell' };
const ST_CHAR = { floor: 'f', rack: 'r', small: 's', big: 'k', onbar: 'o', anim: 'a', held: 'h' };
export const pieceRadius = (t) => (t === 'light' ? PLATE.light.r : t === 'heavy' ? PLATE.heavy.r : t === 'dumbbell' ? DUMBBELL.r : BAR_R);
const pieceMass = (t) => (t === 'light' ? PLATE.light.mass : t === 'heavy' ? PLATE.heavy.mass : t === 'dumbbell' ? DUMBBELL.mass : BARBELL.mass);
const floorZ = (t) => (t === 'barbell' ? BARBELL.r : t === 'dumbbell' ? DUMBBELL.head / 2 : PLATE.thick / 2);
export const sleeveWeight = (types) => types.reduce((w, t) => w + F.PIECE_WEIGHT[t], 0);

export function rng(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

// ------------------------------------------------------------------ geometry helpers
export function robotBox(r) {
  return { cx: r.x, cy: r.y, hx: r.cfg.length / 2, hy: r.cfg.width / 2, th: r.th };
}
export function boxCorners(b) {
  const c = Math.cos(b.th);
  const s = Math.sin(b.th);
  const pts = [];
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ]) {
    const lx = sx * b.hx;
    const ly = sy * b.hy;
    pts.push([b.cx + lx * c - ly * s, b.cy + lx * s + ly * c]);
  }
  return pts;
}

// Separating-axis test between two oriented boxes. Returns the push for `a` out of `b`.
export function obbOverlap(a, b) {
  const axes = [
    [Math.cos(a.th), Math.sin(a.th)],
    [-Math.sin(a.th), Math.cos(a.th)],
    [Math.cos(b.th), Math.sin(b.th)],
    [-Math.sin(b.th), Math.cos(b.th)],
  ];
  const [ax, ay, bx, by] = axes;
  const dx = a.cx - b.cx;
  const dy = a.cy - b.cy;
  let best = Infinity;
  let nx = 0;
  let ny = 0;
  for (const [ux, uy] of axes) {
    const ra = a.hx * Math.abs(ax[0] * ux + ax[1] * uy) + a.hy * Math.abs(ay[0] * ux + ay[1] * uy);
    const rb = b.hx * Math.abs(bx[0] * ux + bx[1] * uy) + b.hy * Math.abs(by[0] * ux + by[1] * uy);
    const d = dx * ux + dy * uy;
    const o = ra + rb - Math.abs(d);
    if (o <= 0) return null;
    if (o < best) {
      best = o;
      const sg = d >= 0 ? 1 : -1;
      nx = ux * sg;
      ny = uy * sg;
    }
  }
  return { nx, ny, depth: best };
}

// Circle vs oriented box: contact normal (out of the box) and depth, or null.
export function circleBox(px, py, rad, b) {
  const c = Math.cos(b.th);
  const s = Math.sin(b.th);
  const rx = px - b.cx;
  const ry = py - b.cy;
  const lx = rx * c + ry * s;
  const ly = -rx * s + ry * c;
  const qx = clamp(lx, -b.hx, b.hx);
  const qy = clamp(ly, -b.hy, b.hy);
  let dx = lx - qx;
  let dy = ly - qy;
  const d = Math.hypot(dx, dy);
  let depth;
  if (d > 1e-9) {
    if (d >= rad) return null;
    dx /= d;
    dy /= d;
    depth = rad - d;
  } else {
    const ox = b.hx - Math.abs(lx);
    const oy = b.hy - Math.abs(ly);
    if (ox < oy) {
      dx = Math.sign(lx) || 1;
      dy = 0;
      depth = ox + rad;
    } else {
      dx = 0;
      dy = Math.sign(ly) || 1;
      depth = oy + rad;
    }
  }
  return { nx: dx * c - dy * s, ny: dx * s + dy * c, depth };
}

const STATIC = F.staticObstacles();
export const staticBoxes = () => STATIC;

// ------------------------------------------------------------------ drivetrain (shared with client prediction)
export function driveStep(r, inp, dt, enabled = true) {
  const c = r.cfg;
  let mx = enabled ? inp.mx || 0 : 0;
  let my = enabled ? inp.my || 0 : 0;
  const m = Math.hypot(mx, my);
  if (m > 1) {
    mx /= m;
    my /= m;
  }
  // a raised carriage makes the robot top-heavy: slower, gentler driving
  const tall = clamp((r.elev - 0.3) / 1.7, 0, 1);
  const vmax = c.maxSpeed * (1 - 0.4 * tall);
  const acc = c.accel * (1 - 0.3 * tall) * (enabled ? 1 : 1.6);
  let dvx = mx * vmax - r.vx;
  let dvy = my * vmax - r.vy;
  const dv = Math.hypot(dvx, dvy);
  const maxDv = acc * dt;
  if (dv > maxDv) {
    dvx *= maxDv / dv;
    dvy *= maxDv / dv;
  }
  r.vx += dvx;
  r.vy += dvy;
  const tw = (enabled ? clamp(inp.rot || 0, -1, 1) : 0) * c.maxOmega * (1 - 0.3 * tall);
  r.w += clamp(tw - r.w, -c.angAccel * dt, c.angAccel * dt);
  r.x += r.vx * dt;
  r.y += r.vy * dt;
  r.th = wrap(r.th + r.w * dt);
}

export function collideRobotStatic(r) {
  let hit = false;
  for (let iter = 0; iter < 2; iter++) {
    const rb = robotBox(r);
    for (const o of STATIC) {
      const m = obbOverlap(rb, o);
      if (!m) continue;
      hit = true;
      r.x += m.nx * m.depth;
      r.y += m.ny * m.depth;
      rb.cx = r.x;
      rb.cy = r.y;
      const vn = r.vx * m.nx + r.vy * m.ny;
      if (vn < 0) {
        r.vx -= vn * m.nx;
        r.vy -= vn * m.ny;
      }
    }
  }
  return hit;
}

// Elevator: carriage moves toward the selected level's height.
export function elevatorStep(r, lvl, dt, enabled = true) {
  const e = r.cfg.elevator;
  if (enabled && Number.isInteger(lvl) && lvl >= 0 && lvl <= r.cfg.mods.level) r.lvl = lvl;
  const target = e.setpoints[r.lvl] ?? e.setpoints[0];
  r.elev += clamp(target - r.elev, -e.speed * dt, e.speed * dt);
}
export const atLevel = (r, lvl) => r.lvl === lvl && Math.abs(r.elev - r.cfg.elevator.setpoints[lvl]) <= r.cfg.elevator.tolerance;

// Where a robot carries each kind of game element (robot frame -> world). The renderer uses the same.
export function carryPose(r, slot) {
  const c = Math.cos(r.th);
  const s = Math.sin(r.th);
  const hl = r.cfg.length / 2;
  const lift = (r.climb || 0) * 0.4;
  if (slot === 'bar') {
    const d = hl - 0.06; // across the front, on the carriage
    return { x: r.x + c * d, y: r.y + s * d, z: Math.max(r.elev, 0.3) + lift, yaw: r.th + Math.PI / 2, pitch: 0 };
  }
  if (slot === 'plate') {
    const d = hl - 0.3; // standing upright behind the BARBELL, facing forward
    return { x: r.x + c * d, y: r.y + s * d, z: Math.max(r.elev, 0.3) + lift, yaw: r.th, pitch: 0 };
  }
  const d = -hl * 0.35; // DUMBBELL hopper
  return { x: r.x + c * d, y: r.y + s * d, z: 0.42 + lift, yaw: r.th + Math.PI / 2, pitch: 0 };
}

// Point on a BARBELL's axis `o` meters from its center (o > 0 toward end 1).
export function barPoint(b, o) {
  const cp = Math.cos(b.pitch);
  return { x: b.x + Math.cos(b.yaw) * cp * o, y: b.y + Math.sin(b.yaw) * cp * o, z: b.z + Math.sin(b.pitch) * o };
}
// Pose of the k-th PLATE (from the collar out) on end e (0/1) of a BARBELL pose.
export function sleevePose(b, e, k) {
  const o = (e ? 1 : -1) * (COLLAR + PLATE.thick * (k + 0.5));
  return { ...barPoint(b, o), yaw: b.yaw, pitch: b.pitch };
}
export const rackPose = (alliance, face, level, yaw) => ({ ...F.barbellSpot(alliance, face, level), yaw, pitch: 0 });
export const smallRackPose = (alliance, i) => ({ ...F.smallRackHolder(alliance, i), z: HALF_BAR, yaw: 0, pitch: Math.PI / 2 });
export function bigPlatePose(alliance, i) {
  const s = F.sideSign(alliance);
  return { x: s * (F.FIELD.halfL - BIG_RACK.depth * 0.55), y: F.bigRackPlateY(i), z: BIG_RACK.height + 0.12, yaw: Math.PI / 2, pitch: -0.25 * s };
}
export function bigSlotPose(alliance, slot, k) {
  const s = F.sideSign(alliance);
  return { x: s * (F.FIELD.halfL - BIG_RACK.depth + 0.1), y: F.bigRackSlotY(slot) + (k - 0.5) * 0.09, z: BIG_RACK.height + 0.03, yaw: 0, pitch: 0 };
}

// ------------------------------------------------------------------ auto-align (shared with client prediction)
// Holding ALIGN steers the robot onto the nearest spot for what it carries / can pick up.
export function alignTargets(r, held) {
  const a = r.alliance;
  const s = F.sideSign(a);
  const hl = r.cfg.length / 2;
  const m = r.cfg.mods;
  const wallTh = s > 0 ? 0 : Math.PI; // facing your own alliance wall
  const centerTh = s > 0 ? Math.PI : 0; // facing the field center
  const T = [];
  if (held.bar && m.level > 0) for (const f of [1, -1]) T.push({ kind: 'face', f, x: s * TOWER.rackCX, y: f * (TOWER.rackY1 + hl + 0.03), th: (-f * Math.PI) / 2 });
  if (held.plate && m.level > 0)
    for (const f of [1, -1]) {
      T.push({ kind: 'end', f, end: 'inner', x: s * (TOWER.rackCX - HALF_BAR - 0.05 - hl), y: f * TOWER.hookY, th: wallTh });
      T.push({ kind: 'end', f, end: 'outer', x: s * (TOWER.rackCX + HALF_BAR + 0.05 + hl), y: f * TOWER.hookY, th: centerTh });
    }
  if (held.db || (m.plate && !held.plate)) T.push({ kind: 'big', slide: 'y', x: s * (F.FIELD.halfL - BIG_RACK.depth - hl - 0.03), y: clamp(r.y, BIG_RACK.y0 + 0.25, BIG_RACK.y1 - 0.25), th: wallTh });
  if (m.barbell && !held.bar) {
    const lo = SMALL_RACK.cx - 3.5 * SMALL_RACK.pitch;
    const hi = SMALL_RACK.cx + 3.5 * SMALL_RACK.pitch;
    T.push({ kind: 'small', slide: 'x', x: s * clamp(s * r.x, lo, hi), y: SMALL_RACK.cy + SMALL_RACK.depth / 2 + hl + 0.03, th: -Math.PI / 2 });
  }
  if (m.plate && !held.plate) {
    const d = F.deskGeom(a);
    T.push({ kind: 'desk', x: d.mid[0] + d.n[0] * (hl + 0.04), y: d.mid[1] + d.n[1] * (hl + 0.04), th: Math.atan2(-d.n[1], -d.n[0]) });
  }
  if (m.climber) T.push({ kind: 'net', slide: 'y', x: s * (TOWER.netX1 + hl + 0.02), y: clamp(r.y, -0.9, 0.9), th: centerTh });
  return T;
}

export function pickTarget(r, held, kinds = null) {
  let best = null;
  let bd = 2.6;
  for (const t of alignTargets(r, held)) {
    if (kinds && !kinds.includes(t.kind)) continue;
    const d = Math.hypot(t.x - r.x, t.y - r.y);
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

export function assistInput(r, inp, held) {
  if (!inp.align) return inp;
  const t = pickTarget(r, held);
  if (!t) return inp;
  return steerTo(r, inp, t);
}
export function steerTo(r, inp, t) {
  const c = r.cfg;
  const toCmd = (err, gain) => clamp((err * gain) / c.maxSpeed, -1, 1);
  const out = { ...inp, rot: clamp((wrap(t.th - r.th) * 4) / c.maxOmega, -1, 1) };
  if (t.slide === 'x') {
    out.mx = clamp(inp.mx || 0, -1, 1) * 0.6;
    out.my = toCmd(t.y - r.y, 3.5);
  } else if (t.slide === 'y') {
    out.my = clamp(inp.my || 0, -1, 1) * 0.6;
    out.mx = toCmd(t.x - r.x, 3.5);
  } else {
    out.mx = toCmd(t.x - r.x, 3.5);
    out.my = toCmd(t.y - r.y, 3.5);
  }
  return out;
}

// held-code helpers (robot snapshot field): "<end0>|<end1>;<plate>;<dumbbell>"
export function parseHeld(code) {
  const [bar = '', plate = '', db = ''] = String(code || ';;').split(';');
  return { bar: bar ? bar.split('|').map((s) => [...s].map((ch) => CHAR_TYPE[ch])) : null, plate: plate ? CHAR_TYPE[plate] : null, db: db === 'd' };
}

// ------------------------------------------------------------------ the match
export class Match {
  /**
   * @param {object} opts
   * @param {Array<{id:string, alliance:'red'|'blue', station:number, robot:string, mods?:object, name?:string, team?:string, bot?:boolean}>} opts.slots
   */
  constructor({ slots, seed = (Math.random() * 2 ** 32) >>> 0, preload = true } = {}) {
    this.seed = seed;
    this.rand = rng(seed);
    this.time = 0;
    this.tk = 0;
    this.phase = 'countdown';
    this.pt = 0;
    this.events = [];
    this.fouls = [];
    this.foulPts = { red: 0, blue: 0 }; // points awarded TO an alliance for opponent fouls
    this.desk = { red: F.LIGHT_PLATES_PER_DESK, blue: F.LIGHT_PLATES_PER_DESK };
    this.deskCool = { red: 0, blue: 0 };
    this.pieces = new Map();
    this.nextId = 1;
    this.cool = new Map(); // foul cooldowns
    this.pins = new Map();
    this.touching = [];
    this.autoScore = null;
    this.endScore = null;
    this.result = null;
    this.bots = [];

    for (const a of F.ALLIANCES) {
      for (let i = 0; i < F.BARBELLS_PER_ALLIANCE; i++) this.addPiece('barbell', 'small', smallRackPose(a, i), { small: { a, i } });
      for (let i = 0; i < F.HEAVY_PLATES_PER_RACK; i++) this.addPiece('heavy', 'big', bigPlatePose(a, i), { big: { a, i } });
    }
    for (const side of [-1, 1]) for (const p of F.dumbbellSpots(side)) this.addPiece('dumbbell', 'floor', { x: p.x, y: p.y, z: floorZ('dumbbell'), yaw: 0, pitch: 0 });

    this.robots = slots.map((sl) => {
      const cfg = getRobotConfig(sl.robot, sl.mods);
      const p = F.startPose(sl.alliance, sl.station);
      return {
        id: sl.id,
        alliance: sl.alliance,
        station: sl.station,
        robot: sl.robot,
        mods: cfg.mods,
        cfg,
        name: sl.name || sl.id,
        team: sl.team || '',
        bot: !!sl.bot,
        x: p.x,
        y: p.y,
        th: p.th,
        vx: 0,
        vy: 0,
        w: 0,
        elev: cfg.elevator.setpoints[0],
        lvl: 0,
        bar: null,
        plate: null,
        db: null,
        busy: null,
        climb: 0,
        climbing: false,
        hung: false,
        left: false,
        autoFoul: false,
        inp: {},
        ack: 0,
        hitStatic: false,
      };
    });
    this.byId = new Map(this.robots.map((r) => [r.id, r]));
    // Each robot may start with one BARBELL from its own SMALL RACK, no PLATES (4.1).
    if (preload)
      for (const r of this.robots) {
        if (!r.cfg.mods.barbell) continue;
        const b = [...this.pieces.values()].filter((p) => p.st === 'small' && p.small.a === r.alliance).sort((p, q) => q.small.i - p.small.i)[0];
        if (!b) continue;
        b.st = 'held';
        b.small = null;
        b.hold = r.id;
        r.bar = b.id;
      }
    this.recomputeScore();
  }

  addPiece(type, st, pose, extra = {}) {
    const p = { id: this.nextId++, type, st, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, vx: 0, vy: 0, w: 0, ...extra };
    if (type === 'barbell') p.ends = [[], []];
    this.pieces.set(p.id, p);
    return p;
  }

  robotById(id) {
    return this.byId.get(id);
  }

  setInput(id, inp) {
    const r = this.byId.get(id);
    if (!r) return;
    r.inp = inp || {};
    if (Number.isInteger(inp?.seq)) r.ack = inp.seq;
  }

  emit(e) {
    this.events.push(e);
    if (this.events.length > 200) this.events.shift();
  }
  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  get timeLeft() {
    if (this.phase === 'countdown') return TIMING.auto + TIMING.teleop;
    if (this.phase === 'auto') return TIMING.auto - this.pt + TIMING.teleop;
    if (this.phase === 'teleop') return Math.max(0, TIMING.teleop - this.pt);
    return 0;
  }

  heldFlags(r) {
    return { bar: !!r.bar, plate: !!r.plate, db: !!r.db };
  }

  // ---------------------------------------------------------------- main loop
  step(dt = TICK) {
    if (this.phase === 'done') return;
    this.tk++;
    this.time += dt;
    this.pt += dt;
    this.updatePhase();
    if (this.phase === 'done') return;
    const en = this.phase === 'auto' || this.phase === 'teleop';
    for (const r of this.robots) this.updateRobot(r, dt, en);
    this.collideRobots();
    for (const r of this.robots) r.hitStatic = r.hung || r.climbing ? false : collideRobotStatic(r);
    this.updatePieces(dt);
    this.updateHumanPlayers(dt);
    if (en) this.checkRules(dt);
    this.recomputeScore();
  }

  updatePhase() {
    if (this.phase === 'countdown' && this.pt >= TIMING.countdown) this.setPhase('auto');
    else if (this.phase === 'auto' && this.pt >= TIMING.auto) {
      this.autoScore = this.evaluate('auto');
      this.setPhase('teleop');
    } else if (this.phase === 'teleop') {
      if (!this.endgame && this.pt >= TIMING.teleop - TIMING.endgame) {
        this.endgame = true;
        this.emit({ k: 'endgame' });
      }
      if (this.pt >= TIMING.teleop) this.finish();
    }
  }

  setPhase(ph) {
    this.phase = ph;
    this.pt = 0;
    this.emit({ k: 'phase', ph });
  }

  // ---------------------------------------------------------------- robots
  updateRobot(r, dt, en) {
    const inp = r.inp || {};
    if (r.climbing || r.hung) {
      this.updateClimb(r, inp, dt);
      return;
    }
    elevatorStep(r, inp.lvl, dt, en);
    driveStep(r, assistInput(r, inp, this.heldFlags(r)), dt, en);
    if (r.busy) {
      r.busy.t += dt;
      if (r.busy.t >= r.busy.dur) {
        const then = r.busy.then;
        r.busy = null;
        then?.();
      }
    }
    if (!en) return;
    if (this.phase === 'auto' && !r.left && this.leftStartLine(r)) {
      r.left = true;
      this.emit({ k: 'leave', id: r.id, a: r.alliance });
    }
    if (inp.climb && r.cfg.mods.climber && !r.busy) {
      if (this.phase !== 'teleop') this.denied(r, 'Climbing opens in TELEOP');
      else if (this.canClimb(r)) {
        r.climbing = true;
        r.vx = r.vy = r.w = 0;
        this.emit({ k: 'climbStart', id: r.id });
        return;
      } else this.denied(r, 'Line up square on your own NET GAINS to climb');
    }
    if (r.busy) return;
    if (inp.eject) this.eject(r);
    else if (inp.loadL || inp.loadR) this.onboardLoad(r, inp.loadL ? 1 : 0);
    else if (inp.score) this.tryScore(r);
    if (inp.intake && !r.busy) this.tryIntake(r);
  }

  denied(r, msg) {
    if (r.bot) return;
    if (this.time - (r.deniedAt || -9) < 0.8 && r.deniedMsg === msg) return;
    r.deniedAt = this.time;
    r.deniedMsg = msg;
    this.emit({ k: 'denied', id: r.id, msg });
  }

  leftStartLine(r) {
    const s = F.sideSign(r.alliance);
    return boxCorners(robotBox(r)).every(([x]) => s * x < F.STARTING_LINE_X - F.LINE_W / 2);
  }

  // Front of the robot (bumper face) and a heading test.
  front(r, extra = 0) {
    const d = r.cfg.length / 2 + extra;
    return { x: r.x + Math.cos(r.th) * d, y: r.y + Math.sin(r.th) * d };
  }
  facing(r, th) {
    return Math.cos(r.th - th) >= FACE_TOL;
  }

  canClimb(r) {
    const s = F.sideSign(r.alliance);
    const hl = r.cfg.length / 2;
    const hw = r.cfg.width / 2;
    if (!this.facing(r, s > 0 ? Math.PI : 0)) return false;
    const gap = s * r.x - (TOWER.netX1 + hl); // front bumper to the net face
    if (gap < -0.05 || gap > 0.25) return false;
    const overlap = Math.min(r.y + hw, TOWER.netY) - Math.max(r.y - hw, -TOWER.netY);
    return overlap >= NET_OVERLAP;
  }

  updateClimb(r, inp, dt) {
    r.vx = r.vy = r.w = 0;
    if (r.hung) return;
    const en = this.phase === 'teleop';
    if (en && inp.climb) r.climb = Math.min(1, r.climb + dt / r.cfg.times.climb);
    else r.climb = Math.max(0, r.climb - dt / 1.0);
    if (r.climb >= 1) {
      r.hung = true;
      r.climbing = false;
      this.emit({ k: 'climb', id: r.id, a: r.alliance });
    } else if (r.climb <= 0) r.climbing = false;
  }

  // ---------------------------------------------------------------- intake
  canTake(r, type) {
    const m = r.cfg.mods;
    return type === 'barbell' ? m.barbell : type === 'dumbbell' ? m.dumbbell : m.plate;
  }

  tryIntake(r) {
    const m = r.cfg.mods;
    if (m.barbell && !r.bar) {
      const b = this.smallRackCandidate(r);
      if (b) return this.grab(r, b, 'bar', r.cfg.times.grabBarbell);
    }
    if (m.plate && !r.plate) {
      const p = this.bigRackPlateCandidate(r);
      if (p) return this.grab(r, p, 'plate', r.cfg.times.grabPiece);
    }
    let best = null;
    let bd = Infinity;
    for (const p of this.pieces.values()) {
      if (p.st !== 'floor') continue;
      const slot = SLOT_OF[p.type];
      if (r[slot] || !this.canTake(r, p.type)) continue;
      const d = this.inIntake(r, p);
      if (d !== null && d < bd) {
        bd = d;
        best = p;
      }
    }
    if (best) this.grab(r, best, SLOT_OF[best.type], r.cfg.times.grabPiece);
  }

  // Distance score if the floor piece is inside the intake window in front of the bumper, else null.
  inIntake(r, p) {
    const c = Math.cos(r.th);
    const s = Math.sin(r.th);
    const dx = p.x - r.x;
    const dy = p.y - r.y;
    const lx = dx * c + dy * s;
    const ly = -dx * s + dy * c;
    const hl = r.cfg.length / 2;
    if (p.type === 'barbell') {
      if (lx < hl - 0.12 || lx > hl + 0.32 || Math.abs(ly) > 0.35) return null;
      if (Math.abs(Math.sin(p.yaw - (r.th + Math.PI / 2))) > 0.5) return null; // must lie across the intake
      return (lx - hl) ** 2 + ly * ly;
    }
    const rad = pieceRadius(p.type);
    if (lx < hl - 0.12 || lx > hl + 0.06 + rad || Math.abs(ly) > r.cfg.width * 0.42) return null;
    return (lx - hl - rad) ** 2 + ly * ly;
  }

  smallRackCandidate(r) {
    if (!this.facing(r, -Math.PI / 2)) return null;
    const f = this.front(r);
    const faceY = SMALL_RACK.cy + SMALL_RACK.depth / 2;
    if (f.y - faceY > r.cfg.reach + 0.12 || f.y < faceY - 0.06) return null;
    let best = null;
    let bd = 0.32;
    for (const p of this.pieces.values()) {
      if (p.st !== 'small' || p.small.a !== r.alliance) continue;
      const d = Math.abs(p.x - r.x);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  bigRackPlateCandidate(r) {
    const s = F.sideSign(r.alliance);
    if (!this.facing(r, s > 0 ? 0 : Math.PI)) return null;
    const f = this.front(r);
    const gap = s * (F.bigRackFront(r.alliance) - f.x);
    if (gap > r.cfg.reach + 0.12 || gap < -0.06) return null;
    let best = null;
    let bd = 0.45;
    for (const p of this.pieces.values()) {
      if (p.st !== 'big' || p.type !== 'heavy' || p.big.a !== r.alliance) continue; // only your own BIG RACK (G05)
      const d = Math.abs(p.y - r.y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  grab(r, p, slot, dur) {
    const from = this.poseOf(p);
    if (p.st === 'small') p.small = null;
    if (p.st === 'big') p.big = null;
    p.st = 'anim';
    p.vx = p.vy = p.w = 0;
    p.anim = { kind: 'grab', t: 0, dur, from, robot: r.id, slot };
    r[slot] = p.id;
    r.busy = { kind: 'grab', t: 0, dur };
    this.emit({ k: 'grab', id: r.id, type: p.type });
  }

  // ---------------------------------------------------------------- scoring actions
  tryScore(r) {
    const m = r.cfg.mods;
    if (r.plate && m.level > 0) {
      const t = this.barEndCandidate(r);
      if (t) return this.loadRackedBar(r, t.bar, t.e);
    }
    if (r.bar && m.level > 0) {
      const t = this.faceCandidate(r);
      if (t) return this.hang(r, t.f, t.L);
    }
    if (r.db) {
      const t = this.bigSlotCandidate(r);
      if (t !== null) return this.dropDumbbell(r, t);
    }
    if (r.bar && r.plate && m.loader) return this.onboardLoad(r, null);
    if (r.lastWhy) this.denied(r, r.lastWhy);
    else if (!r.bar && !r.plate && !r.db) this.denied(r, 'Nothing to score');
    else this.denied(r, 'Line up with your rack, a BARBELL end or your BIG RACK (hold Space)');
  }

  // A racked BARBELL end the robot faces, with its carriage at that BARBELL's level.
  barEndCandidate(r) {
    r.lastWhy = null;
    const f = this.front(r);
    let found = null;
    for (const b of this.pieces.values()) {
      if (b.st !== 'rack' || b.rack.a !== r.alliance) continue; // G101: never the opposing tower
      const ux0 = Math.cos(b.yaw);
      const uy0 = Math.sin(b.yaw);
      for (const e of [0, 1]) {
        const sg = e ? 1 : -1;
        const ux = ux0 * sg;
        const uy = uy0 * sg;
        const ex = b.x + ux * HALF_BAR;
        const ey = b.y + uy * HALF_BAR;
        if (Math.cos(r.th) * -ux + Math.sin(r.th) * -uy < FACE_TOL) continue;
        const along = (f.x - ex) * ux + (f.y - ey) * uy;
        const lat = Math.abs(-(f.x - ex) * uy + (f.y - ey) * ux);
        if (along < -0.08 || along > r.cfg.reach + 0.1 || lat > 0.18) continue;
        const L = b.rack.level;
        if (r.lvl !== L) {
          r.lastWhy = r.lastWhy || `Raise to L${L} to load this BARBELL (or pick another level)`;
          continue;
        }
        if (!atLevel(r, L)) {
          r.lastWhy = 'Elevator still moving';
          continue;
        }
        if (b.ends[e].length >= BARBELL.sleeveCap) {
          r.lastWhy = 'That SLEEVE is full';
          continue;
        }
        found = { bar: b, e };
      }
    }
    return found;
  }

  faceCandidate(r) {
    const s = F.sideSign(r.alliance);
    const f = this.front(r);
    for (const face of [1, -1]) {
      if (!this.facing(r, (-face * Math.PI) / 2)) continue;
      if (Math.abs(r.x - s * TOWER.rackCX) > 0.35) continue;
      const out = face * f.y - TOWER.rackY1;
      if (out < -0.08 || out > r.cfg.reach + 0.12) continue;
      const L = r.lvl;
      if (L < 1) {
        r.lastWhy = 'Pick a hook level first (1-4)';
        return null;
      }
      if (!atLevel(r, L)) {
        r.lastWhy = 'Elevator still moving';
        return null;
      }
      if (this.spotTaken(r.alliance, face, L)) {
        r.lastWhy = `L${L} hooks on this face are taken`;
        return null;
      }
      return { f: face, L };
    }
    return null;
  }

  spotTaken(a, face, L) {
    for (const b of this.pieces.values()) {
      if (b.type !== 'barbell') continue;
      if (b.st === 'rack' && b.rack.a === a && b.rack.face === face && b.rack.level === L) return true;
      if (b.st === 'anim' && b.anim.kind === 'hang' && b.anim.a === a && b.anim.face === face && b.anim.level === L) return true;
    }
    return false;
  }

  bigSlotCandidate(r) {
    const s = F.sideSign(r.alliance);
    if (!this.facing(r, s > 0 ? 0 : Math.PI)) return null;
    const f = this.front(r);
    const gap = s * (F.bigRackFront(r.alliance) - f.x);
    if (gap > r.cfg.reach + 0.12 || gap < -0.06) return null;
    const counts = this.slotCounts(r.alliance);
    let best = null;
    let bd = 0.6;
    for (let i = 0; i < BIG_RACK.slots; i++) {
      if (counts[i] >= BIG_RACK.perSlot) continue;
      const d = Math.abs(F.bigRackSlotY(i) - r.y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best === null) r.lastWhy = 'No open DUMBBELL slot within reach';
    return best;
  }

  slotCounts(a) {
    const n = new Array(BIG_RACK.slots).fill(0);
    for (const p of this.pieces.values()) {
      if (p.type !== 'dumbbell') continue;
      if (p.st === 'big' && p.big.a === a) n[p.big.slot]++;
      if (p.st === 'anim' && p.anim.kind === 'slot' && p.anim.a === a) n[p.anim.slot]++;
    }
    return n;
  }

  hang(r, face, L) {
    const b = this.pieces.get(r.bar);
    const from = carryPose(r, 'bar');
    // the BARBELL keeps its orientation: end 1 (the robot's left) stays on that side
    const yaw = Math.cos(r.th + Math.PI / 2) >= 0 ? 0 : Math.PI;
    b.st = 'anim';
    b.hold = null;
    b.anim = { kind: 'hang', t: 0, dur: r.cfg.times.hang, from, to: rackPose(r.alliance, face, L, yaw), a: r.alliance, face, level: L, by: r.id };
    r.bar = null;
    r.busy = { kind: 'hang', t: 0, dur: r.cfg.times.hang };
  }

  loadRackedBar(r, b, e) {
    const p = this.pieces.get(r.plate);
    const from = carryPose(r, 'plate');
    p.st = 'anim';
    p.hold = null;
    p.anim = { kind: 'load', t: 0, dur: r.cfg.times.loadPlate, from, bar: b.id, e, by: r.id };
    b.touch = (b.touch || 0) + 1; // a robot is touching it until the PLATE is on
    r.plate = null;
    r.busy = { kind: 'load', t: 0, dur: r.cfg.times.loadPlate };
  }

  // Slide the held PLATE onto the held BARBELL (end 1 = robot's left, 0 = right, null = lighter end).
  onboardLoad(r, e) {
    if (!r.cfg.mods.loader) return this.denied(r, 'No onboard loader on this robot');
    const b = r.bar && this.pieces.get(r.bar);
    const p = r.plate && this.pieces.get(r.plate);
    if (!b || !p || b.st !== 'held' || p.st !== 'held') return this.denied(r, 'Need a BARBELL and a PLATE aboard');
    if (e === null) {
      const w0 = sleeveWeight(b.ends[0].map((id) => this.pieces.get(id).type));
      const w1 = sleeveWeight(b.ends[1].map((id) => this.pieces.get(id).type));
      e = w1 < w0 ? 1 : w0 < w1 ? 0 : b.ends[1].length <= b.ends[0].length ? 1 : 0;
    }
    if (b.ends[e].length >= BARBELL.sleeveCap) return this.denied(r, 'That SLEEVE is full');
    r.busy = { kind: 'onboard', t: 0, dur: r.cfg.times.loadPlate, then: () => this.finishOnboard(r, b.id, p.id, e) };
  }

  finishOnboard(r, barId, plateId, e) {
    const b = this.pieces.get(barId);
    const p = this.pieces.get(plateId);
    if (!b || !p || r.bar !== barId || r.plate !== plateId) return;
    p.st = 'onbar';
    p.hold = null;
    p.bar = b.id;
    b.ends[e].push(p.id);
    r.plate = null;
    this.emit({ k: 'loaded', id: r.id, type: p.type });
  }

  dropDumbbell(r, slot) {
    const p = this.pieces.get(r.db);
    const counts = this.slotCounts(r.alliance);
    p.st = 'anim';
    p.hold = null;
    p.anim = { kind: 'slot', t: 0, dur: r.cfg.times.dropDumbbell, from: carryPose(r, 'db'), to: bigSlotPose(r.alliance, slot, counts[slot]), a: r.alliance, slot, k: counts[slot], by: r.id };
    r.db = null;
    r.busy = { kind: 'slot', t: 0, dur: r.cfg.times.dropDumbbell };
  }

  eject(r) {
    const slot = r.plate ? 'plate' : r.db ? 'db' : r.bar ? 'bar' : null;
    if (!slot) return;
    const p = this.pieces.get(r[slot]);
    if (!p || p.st !== 'held') return;
    const from = carryPose(r, slot);
    r[slot] = null;
    p.hold = null;
    const c = Math.cos(r.th);
    const s = Math.sin(r.th);
    const hl = r.cfg.length / 2;
    const out = slot === 'bar' ? hl + 0.12 : hl + pieceRadius(p.type) + 0.05;
    if (slot === 'bar') this.dropPlatesOff(p, from);
    this.fall(p, from, { x: r.x + c * out, y: r.y + s * out, yaw: slot === 'bar' ? from.yaw : this.rand() * 6.28 }, 0.3, { vx: r.vx + c * 0.8, vy: r.vy + s * 0.8 });
    r.busy = { kind: 'eject', t: 0, dur: 0.25 };
  }

  // PLATES slide off an uncapped BARBELL that drops to the carpet.
  dropPlatesOff(b, pose) {
    for (const e of [0, 1]) {
      const sg = e ? 1 : -1;
      b.ends[e].forEach((id, k) => {
        const p = this.pieces.get(id);
        const from = sleevePose(pose, e, k);
        const out = HALF_BAR + 0.15 + k * 0.1 + this.rand() * 0.2;
        this.fall(p, from, { x: pose.x + Math.cos(pose.yaw) * sg * out, y: pose.y + Math.sin(pose.yaw) * sg * out, yaw: this.rand() * 6.28 }, 0.4);
      });
      b.ends[e] = [];
    }
  }

  // Animate a piece dropping to the carpet, then hand it to floor physics.
  fall(p, from, to, dur, vel = { vx: 0, vy: 0 }) {
    p.st = 'anim';
    p.bar = null;
    const pitch = p.type === 'light' || p.type === 'heavy' ? Math.PI / 2 : 0; // PLATES always land flat
    p.anim = { kind: 'fall', t: 0, dur, from, to: { x: to.x, y: to.y, z: floorZ(p.type), yaw: to.yaw, pitch }, vel };
  }

  checkTip(b) {
    if (b.st !== 'rack') return;
    const w0 = sleeveWeight(b.ends[0].map((id) => this.pieces.get(id).type));
    const w1 = sleeveWeight(b.ends[1].map((id) => this.pieces.get(id).type));
    if (Math.abs(w0 - w1) > BARBELL.tipDiff + 1e-9) this.tip(b, Math.abs(w0 - w1));
  }

  // A TIPPED BARBELL and everything on it falls inside an 8 ft circle on that side of the tower.
  tip(b, diff) {
    const { a, face, level } = b.rack;
    const s = F.sideSign(a);
    const cx = s * TOWER.rackCX;
    const cy = face * (TOWER.rackY1 + 0.25);
    const pose = { x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: 0 };
    const parts = [];
    for (const e of [0, 1]) b.ends[e].forEach((id, k) => parts.push([this.pieces.get(id), sleevePose(pose, e, k)]));
    b.ends = [[], []];
    b.rack = null;
    parts.push([b, pose]);
    for (const [p, from] of parts) {
      const spot = this.scatterSpot(cx, cy, pieceRadius(p.type));
      this.fall(p, from, { x: spot.x, y: spot.y, yaw: this.rand() * Math.PI * 2 }, 0.45 + this.rand() * 0.3);
    }
    this.emit({ k: 'tip', a, face, level, n: parts.length, diff: r2(diff) });
  }

  scatterSpot(cx, cy, rad) {
    for (let i = 0; i < 30; i++) {
      const ang = this.rand() * Math.PI * 2;
      const d = Math.sqrt(this.rand()) * TIP_RADIUS;
      const x = cx + Math.cos(ang) * d;
      const y = cy + Math.sin(ang) * d;
      if (Math.abs(x) > F.FIELD.halfL - rad || Math.abs(y) > F.FIELD.halfW - rad) continue;
      if (STATIC.some((o) => circleBox(x, y, rad + 0.02, o))) continue;
      return { x, y };
    }
    return { x: cx, y: cy + Math.sign(cy) * 1.0 };
  }

  // ---------------------------------------------------------------- pieces
  poseOf(p) {
    if (p.st === 'held') {
      const r = this.byId.get(p.hold);
      if (r) return carryPose(r, SLOT_OF[p.type]);
    }
    if (p.st === 'onbar') {
      const b = this.pieces.get(p.bar);
      if (b) {
        const bp = this.poseOf(b);
        const e = b.ends[1].includes(p.id) ? 1 : 0;
        return sleevePose(bp, e, b.ends[e].indexOf(p.id));
      }
    }
    return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch };
  }

  updatePieces(dt) {
    for (const p of this.pieces.values()) if (p.st === 'anim') this.updateAnim(p, dt);
    const floor = [];
    for (const p of this.pieces.values()) if (p.st === 'floor') floor.push(p);
    for (const p of floor) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.yaw += p.w * dt;
      const sp = Math.hypot(p.vx, p.vy);
      const dec = 3.2 * dt;
      if (sp <= dec) p.vx = p.vy = 0;
      else {
        p.vx *= (sp - dec) / sp;
        p.vy *= (sp - dec) / sp;
      }
      p.w *= Math.exp(-5 * dt);
      if (Math.abs(p.w) < 0.01) p.w = 0;
    }
    for (const p of floor) {
      for (const r of this.robots) if (!r.hung && !r.climbing) this.pushByBox(p, robotBox(r), r);
      for (const o of STATIC) this.pushByBox(p, o, null);
    }
    for (let i = 0; i < floor.length; i++) {
      const a = floor[i];
      const ma = a.vx || a.vy || a.w;
      for (let j = i + 1; j < floor.length; j++) {
        const b = floor[j];
        if (!ma && !(b.vx || b.vy || b.w)) continue;
        this.collidePieces(a, b);
      }
    }
  }

  updateAnim(p, dt) {
    const an = p.anim;
    an.t += dt;
    const k = clamp(an.t / an.dur, 0, 1);
    let to = an.to;
    if (an.kind === 'grab') {
      const r = this.byId.get(an.robot);
      to = r ? carryPose(r, an.slot) : an.from;
    } else if (an.kind === 'load') {
      const b = this.pieces.get(an.bar);
      to = b && b.st === 'rack' ? sleevePose(b, an.e, b.ends[an.e].length) : { ...an.from, z: floorZ(p.type) };
    }
    const e = k * k * (3 - 2 * k);
    const lift = an.kind === 'fall' ? 0 : Math.sin(Math.PI * k) * 0.08;
    p.x = an.from.x + (to.x - an.from.x) * e;
    p.y = an.from.y + (to.y - an.from.y) * e;
    p.z = an.from.z + (to.z - an.from.z) * e + lift;
    p.yaw = an.from.yaw + wrap(to.yaw - an.from.yaw) * e;
    p.pitch = an.from.pitch + (to.pitch - an.from.pitch) * e;
    if (k < 1) return;
    p.anim = null;
    Object.assign(p, { x: to.x, y: to.y, z: to.z, yaw: to.yaw, pitch: to.pitch });
    switch (an.kind) {
      case 'grab': {
        const r = this.byId.get(an.robot);
        if (r && r[an.slot] === p.id) {
          p.st = 'held';
          p.hold = r.id;
        } else this.toFloor(p);
        break;
      }
      case 'hang':
        p.st = 'rack';
        p.rack = { a: an.a, face: an.face, level: an.level };
        this.emit({ k: 'hang', a: an.a, face: an.face, level: an.level, id: an.by, n: p.ends[0].length + p.ends[1].length });
        this.checkTip(p);
        break;
      case 'load': {
        const b = this.pieces.get(an.bar);
        if (b) b.touch = Math.max(0, (b.touch || 1) - 1);
        if (b && b.st === 'rack') {
          p.st = 'onbar';
          p.bar = b.id;
          b.ends[an.e].push(p.id);
          this.emit({ k: 'plate', a: b.rack.a, type: p.type, level: b.rack.level, id: an.by });
          this.checkTip(b);
        } else this.fall(p, this.poseOf(p), { x: p.x, y: p.y, yaw: p.yaw }, 0.3);
        break;
      }
      case 'slot':
        p.st = 'big';
        p.big = { a: an.a, slot: an.slot, k: an.k };
        this.emit({ k: 'dumbbell', a: an.a, id: an.by });
        break;
      case 'fall':
        this.toFloor(p, an.vel);
        break;
      default:
        this.toFloor(p);
    }
  }

  toFloor(p, vel = { vx: 0, vy: 0 }) {
    p.st = 'floor';
    p.z = floorZ(p.type);
    p.pitch = p.type === 'light' || p.type === 'heavy' ? Math.PI / 2 : 0;
    p.vx = vel.vx || 0;
    p.vy = vel.vy || 0;
    p.w = 0;
    p.bar = null;
  }

  // Sample points of a floor piece: [offset along axis, x, y, radius]
  samples(p) {
    if (p.type !== 'barbell') return [[0, p.x, p.y, pieceRadius(p.type)]];
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    return BAR_PTS.map((o) => [o, p.x + c * o, p.y + s * o, BAR_R]);
  }

  // Resolve a floor piece out of a box (robot or field element); robots shove pieces along.
  pushByBox(p, box, r) {
    if (Math.abs(p.x - box.cx) > box.hx + box.hy + 1 || Math.abs(p.y - box.cy) > box.hx + box.hy + 1) return;
    const bar = p.type === 'barbell';
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    for (const [o, x, y, rad] of this.samples(p)) {
      const ox = bar ? p.x + c * o : x;
      const oy = bar ? p.y + s * o : y;
      const h = circleBox(ox, oy, rad, box);
      if (!h) continue;
      const lever = bar ? o * (c * h.ny - s * h.nx) : 0; // contact arm x normal
      const inv = 1 + (lever * lever) / BAR_I;
      const corr = h.depth / inv;
      p.x += h.nx * corr;
      p.y += h.ny * corr;
      if (bar) p.yaw += (corr * lever) / BAR_I;
      // velocity of the contact point vs the pusher's surface
      let svx = 0;
      let svy = 0;
      if (r) {
        svx = r.vx - r.w * (oy - r.y);
        svy = r.vy + r.w * (ox - r.x);
      }
      const pvx = p.vx - (bar ? p.w * s * o : 0);
      const pvy = p.vy + (bar ? p.w * c * o : 0);
      const vrel = (pvx - svx) * h.nx + (pvy - svy) * h.ny;
      if (vrel < 0) {
        const j = (-(1 + (r ? 0.15 : 0.25)) * vrel) / inv;
        p.vx += j * h.nx;
        p.vy += j * h.ny;
        if (bar) p.w += (j * lever) / BAR_I;
      }
    }
  }

  collidePieces(a, b) {
    const ra = a.type === 'barbell' ? HALF_BAR + BAR_R : pieceRadius(a.type);
    const rb = b.type === 'barbell' ? HALF_BAR + BAR_R : pieceRadius(b.type);
    if (Math.abs(a.x - b.x) > ra + rb || Math.abs(a.y - b.y) > ra + rb) return;
    const ma = pieceMass(a.type);
    const mb = pieceMass(b.type);
    for (const [, ax, ay, arad] of this.samples(a)) {
      for (const [, bx, by, brad] of this.samples(b)) {
        const dx = ax - bx;
        const dy = ay - by;
        const d = Math.hypot(dx, dy);
        const pen = arad + brad - d;
        if (pen <= 0) continue;
        const nx = d > 1e-9 ? dx / d : 1;
        const ny = d > 1e-9 ? dy / d : 0;
        const wa = mb / (ma + mb);
        const wb = ma / (ma + mb);
        a.x += nx * pen * wa;
        a.y += ny * pen * wa;
        b.x -= nx * pen * wb;
        b.y -= ny * pen * wb;
        const vrel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (vrel < 0) {
          const j = -1.2 * vrel;
          a.vx += j * nx * wa;
          a.vy += j * ny * wa;
          b.vx -= j * nx * wb;
          b.vy -= j * ny * wb;
        }
      }
    }
  }

  // ---------------------------------------------------------------- robots vs robots
  collideRobots() {
    this.touching = [];
    const R = this.robots;
    for (let i = 0; i < R.length; i++) {
      for (let j = i + 1; j < R.length; j++) {
        const a = R[i];
        const b = R[j];
        if (Math.abs(a.x - b.x) > 1.6 || Math.abs(a.y - b.y) > 1.6) continue;
        const m = obbOverlap(robotBox(a), robotBox(b));
        if (!m) continue;
        if (a.alliance !== b.alliance) this.touching.push([a, b]);
        const fixedA = a.hung || a.climbing;
        const fixedB = b.hung || b.climbing;
        if (fixedA && fixedB) continue;
        const fa = pushForce(a.cfg);
        const fb = pushForce(b.cfg);
        const sa = fixedA ? 0 : fixedB ? 1 : fb / (fa + fb);
        const sb = fixedB ? 0 : fixedA ? 1 : fa / (fa + fb);
        a.x += m.nx * m.depth * sa;
        a.y += m.ny * m.depth * sa;
        b.x -= m.nx * m.depth * sb;
        b.y -= m.ny * m.depth * sb;
        const rvn = (a.vx - b.vx) * m.nx + (a.vy - b.vy) * m.ny;
        if (rvn < 0) {
          a.vx -= rvn * m.nx * sa;
          a.vy -= rvn * m.ny * sa;
          b.vx += rvn * m.nx * sb;
          b.vy += rvn * m.ny * sb;
        }
      }
    }
  }

  // ---------------------------------------------------------------- human players
  // FRONT DESK: in TELEOP the human player slides one LIGHT PLATE at a time down the chute into a
  // robot of their alliance that is lined up at the chute with its intake running.
  updateHumanPlayers(dt) {
    for (const a of F.ALLIANCES) {
      this.deskCool[a] = Math.max(0, this.deskCool[a] - dt);
      if (this.phase !== 'teleop' || this.deskCool[a] > 0 || this.desk[a] <= 0) continue;
      const d = F.deskGeom(a);
      for (const r of this.robots) {
        if (r.alliance !== a || !r.cfg.mods.plate || r.plate || r.busy || r.climbing || r.hung) continue;
        if (!(r.inp.intake || r.inp.align)) continue;
        if (!this.atDesk(r, d)) continue;
        const p = this.addPiece('light', 'anim', { x: d.mid[0] + d.n[0] * 0.05, y: d.mid[1] + d.n[1] * 0.05, z: F.DESK.mouthZ, yaw: Math.atan2(d.n[1], d.n[0]), pitch: 0 });
        p.anim = { kind: 'grab', t: 0, dur: 0.35, from: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch }, robot: r.id, slot: 'plate' };
        r.plate = p.id;
        r.busy = { kind: 'grab', t: 0, dur: 0.35 };
        this.desk[a]--;
        this.deskCool[a] = r.cfg.times.deskGap;
        this.emit({ k: 'desk', id: r.id, a, left: this.desk[a] });
        break;
      }
    }
  }

  atDesk(r, d = F.deskGeom(r.alliance)) {
    if (Math.cos(r.th - Math.atan2(-d.n[1], -d.n[0])) < Math.cos((30 * Math.PI) / 180)) return false;
    const f = this.front(r);
    const along = (f.x - d.mid[0]) * d.n[0] + (f.y - d.mid[1]) * d.n[1];
    const lat = Math.abs(-(f.x - d.mid[0]) * d.n[1] + (f.y - d.mid[1]) * d.n[0]);
    return along > -0.05 && along < 0.4 && lat < 0.4;
  }

  // ---------------------------------------------------------------- rules / fouls
  checkRules(dt) {
    // AUTO: crossing the midline is a MAJOR FOUL (4.1)
    if (this.phase === 'auto')
      for (const r of this.robots) {
        if (r.autoFoul) continue;
        const s = F.sideSign(r.alliance);
        if (boxCorners(robotBox(r)).every(([x]) => s * x < 0)) {
          r.autoFoul = true;
          this.foul(r, null, 'AUTO', 'crossed the midline in AUTO', 'major');
        }
      }
    for (const [a, b] of this.touching) {
      for (const [off, vic] of [
        [a, b],
        [b, a],
      ]) {
        if (off.alliance === vic.alliance) continue; // only opponent contact is penalized
        // G06: no contact with an opponent climbing its NET GAINS
        if (vic.climbing || vic.hung) this.foul(off, vic, 'G06', 'touched a robot climbing its NET', 'major', 5);
        const z = F.PROTECTED.find(([, fn]) => F.pointInPoly(vic.x, vic.y, fn(vic.alliance)));
        if (z) this.foul(off, vic, 'ZONE', `contacted a robot in its ${z[0]}`, 'minor', 3);
      }
    }
    this.checkPins(dt);
  }

  // REBUILT pinning: holding a stuck opponent for more than 3 s (back off 6 ft to reset).
  checkPins(dt) {
    const touchingKeys = new Set();
    for (const [a, b] of this.touching) {
      for (const [agg, vic] of [
        [a, b],
        [b, a],
      ]) {
        const dx = vic.x - agg.x;
        const dy = vic.y - agg.y;
        const d = Math.hypot(dx, dy) || 1;
        const pushing = ((agg.inp.mx || 0) * dx + (agg.inp.my || 0) * dy) / d > 0.3;
        const stuck = Math.hypot(vic.vx, vic.vy) < 0.35 && vic.hitStatic;
        if (!pushing || !stuck) continue;
        const key = `${agg.id}>${vic.id}`;
        touchingKeys.add(key);
        const st = this.pins.get(key) || { t: 0, called: false };
        st.t += dt;
        if (st.t > PIN_TIME && !st.called) {
          st.called = true;
          this.foul(agg, vic, 'PIN', 'pinned an opponent for 3 s', 'minor', 0);
        }
        this.pins.set(key, st);
      }
    }
    for (const [key, st] of this.pins) {
      if (touchingKeys.has(key)) continue;
      const [ai, vi] = key.split('>');
      const agg = this.byId.get(ai);
      const vic = this.byId.get(vi);
      if (!st.called || !agg || !vic || Math.hypot(agg.x - vic.x, agg.y - vic.y) > PIN_RELEASE) this.pins.delete(key);
    }
  }

  // Foul by robot `off`: the points go to the other alliance.
  foul(off, vic, rule, desc, kind, cooldown = 0) {
    if (cooldown) {
      const key = `${rule}:${off.id}:${vic?.id}`;
      if (this.time < (this.cool.get(key) ?? -1)) return;
      this.cool.set(key, this.time + cooldown);
    }
    const to = F.opponent(off.alliance);
    const pts = kind === 'major' ? POINTS.majorFoul : POINTS.minorFoul;
    this.foulPts[to] += pts;
    const f = { t: r2(this.time), id: off.id, a: off.alliance, rule, desc, kind, pts };
    this.fouls.push(f);
    this.emit({ k: 'foul', ...f });
  }

  // ---------------------------------------------------------------- scoring
  // Count the field as it stands. kind 'auto' = the AUTO column, 'teleop' = the end-of-match column.
  evaluate(kind) {
    const out = {};
    for (const a of F.ALLIANCES) out[a] = { leave: 0, barbells: [0, 0, 0, 0], light: [0, 0, 0, 0], heavy: [0, 0, 0, 0], dumbbells: 0, climbs: 0, pts: 0 };
    for (const p of this.pieces.values()) {
      if (p.type === 'barbell' && p.st === 'rack' && !(p.touch > 0)) {
        const b = out[p.rack.a];
        const L = p.rack.level - 1;
        b.barbells[L]++;
        for (const e of [0, 1]) for (const id of p.ends[e]) b[this.pieces.get(id).type][L]++;
      } else if (p.type === 'dumbbell' && p.st === 'big') out[p.big.a].dumbbells++;
    }
    for (const r of this.robots) {
      if (kind === 'auto' && r.left) out[r.alliance].leave++;
      if (kind === 'teleop' && r.hung) out[r.alliance].climbs++;
    }
    for (const a of F.ALLIANCES) {
      const b = out[a];
      let pts = b.leave * POINTS.leave + b.dumbbells * POINTS.dumbbell[kind];
      for (let L = 0; L < 4; L++) pts += b.barbells[L] * POINTS.barbell[kind][L] + b.light[L] * POINTS.light[kind][L] + b.heavy[L] * POINTS.heavy[kind][L];
      if (kind === 'teleop') pts += POINTS.climb[Math.min(3, b.climbs)];
      b.pts = pts;
    }
    return out;
  }

  recomputeScore() {
    const live = this.phase === 'countdown' || this.phase === 'auto';
    const auto = this.autoScore || this.evaluate('auto');
    const end = this.endScore || (live ? null : this.evaluate('teleop'));
    this.breakdown = { auto, end };
    this.score = {};
    for (const a of F.ALLIANCES) {
      const ap = auto[a].pts;
      const ep = end ? end[a].pts : 0;
      this.score[a] = { auto: ap, end: ep, fouls: this.foulPts[a], total: ap + ep + this.foulPts[a] };
    }
  }

  finish() {
    this.endScore = this.evaluate('teleop');
    this.phase = 'done';
    this.pt = 0;
    for (const r of this.robots) {
      r.vx = r.vy = r.w = 0;
      r.busy = null;
    }
    this.recomputeScore();
    const red = this.score.red.total;
    const blue = this.score.blue.total;
    const winner = red > blue ? 'red' : blue > red ? 'blue' : 'tie';
    const rp = {};
    for (const a of F.ALLIANCES) {
      const e = this.endScore[a];
      const au = this.autoScore?.[a] || this.evaluate('auto')[a];
      const sum = (v) => v.reduce((x, y) => x + y, 0);
      const bars = sum(e.barbells);
      const light = sum(e.light);
      const heavy = sum(e.heavy);
      const movement = au.leave * POINTS.leave + POINTS.climb[Math.min(3, e.climbs)];
      const muscle = bars >= F.RP.muscle.barbells && light >= F.RP.muscle.light && heavy >= F.RP.muscle.heavy;
      const balanced = e.dumbbells >= F.RP.balanced.dumbbells && bars >= F.RP.balanced.barbells && light + heavy >= F.RP.balanced.plates;
      const win = winner === a ? F.RP.win : winner === 'tie' ? F.RP.tie : 0;
      rp[a] = { win, muscle: muscle ? 1 : 0, movement: movement >= F.RP.movement ? 1 : 0, balanced: balanced ? 1 : 0, movementPts: movement };
      rp[a].total = rp[a].win + rp[a].muscle + rp[a].movement + rp[a].balanced;
    }
    this.result = { winner, rp, score: this.score, breakdown: this.breakdown, fouls: this.fouls };
    this.emit({ k: 'phase', ph: 'done' });
  }

  // ---------------------------------------------------------------- network views
  heldCode(r) {
    const enc = (ids) => ids.map((id) => TYPE_CHAR[this.pieces.get(id).type]).join('');
    const b = r.bar && this.pieces.get(r.bar);
    const p = r.plate && this.pieces.get(r.plate);
    const d = r.db && this.pieces.get(r.db);
    const bar = b && b.st === 'held' ? `${enc(b.ends[0])}|${enc(b.ends[1])}` : '';
    return `${bar};${p && p.st === 'held' ? TYPE_CHAR[p.type] : ''};${d && d.st === 'held' ? 'd' : ''}`;
  }

  snapshot() {
    const robots = this.robots.map((r) => {
      let flags = 0;
      if (r.inp.intake) flags |= 1;
      if (r.busy) flags |= 2;
      if (r.climbing) flags |= 4;
      if (r.hung) flags |= 8;
      if (r.left) flags |= 16;
      if (r.inp.align) flags |= 64;
      return [r.id, r3(r.x), r3(r.y), r3(r.th), r3(r.elev), flags, r2(r.vx), r2(r.vy), r2(r.w), r.ack, r.lvl, r2(r.climb), r.busy ? r2(r.busy.t / r.busy.dur) : 0, this.heldCode(r)];
    });
    const pieces = [];
    for (const p of this.pieces.values()) {
      if (p.st === 'held') continue;
      if (p.st === 'onbar') {
        const b = this.pieces.get(p.bar);
        if (!b || b.st === 'held') continue;
      }
      const q = this.poseOf(p);
      pieces.push([p.id, TYPE_CHAR[p.type], ST_CHAR[p.st] || 'f', r3(q.x), r3(q.y), r3(q.z), r2(q.yaw), r2(q.pitch)]);
    }
    const inv = {};
    for (const a of F.ALLIANCES) {
      let heavy = 0;
      let small = 0;
      for (const p of this.pieces.values()) {
        if (p.st === 'big' && p.type === 'heavy' && p.big.a === a) heavy++;
        if (p.st === 'small' && p.small.a === a) small++;
      }
      inv[a] = [this.desk[a], heavy, small];
    }
    return { tk: this.tk, ph: this.phase, pt: r2(this.pt), r: robots, p: pieces, s: this.scoreView(), inv };
  }

  scoreView() {
    const out = {};
    for (const a of F.ALLIANCES) {
      const sc = this.score[a];
      const live = this.breakdown.end?.[a] || this.breakdown.auto[a];
      const sum = (v) => v.reduce((x, y) => x + y, 0);
      out[a] = [sc.total, sc.auto, sc.end, sc.fouls, sum(live.barbells), sum(live.light), sum(live.heavy), live.dumbbells, live.climbs, this.breakdown.auto[a].leave];
    }
    return out;
  }

  roster() {
    return this.robots.map((r) => ({ id: r.id, alliance: r.alliance, station: r.station, robot: r.robot, mods: r.mods, name: r.name, team: r.team, bot: r.bot }));
  }
}
