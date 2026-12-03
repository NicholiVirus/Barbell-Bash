// Bot drivers: fill empty slots online and play practice partners/opponents.
// A bot picks a task from what its robot can do (lifter, plate feeder, DUMBBELL runner, climber),
// paths around the field with A*, then lines up and acts like a driver holding the buttons.

import * as F from './field.js';
import { steerTo, atLevel, sleeveWeight, circleBox, staticBoxes, NET_OVERLAP, rng } from './sim.js';

const CELL = 0.15;
const NX = Math.ceil((2 * F.FIELD.halfL) / CELL);
const NY = Math.ceil((2 * F.FIELD.halfW) / CELL);
const { TOWER, BIG_RACK, SMALL_RACK, BARBELL } = F;
const HALF_BAR = BARBELL.length / 2;
const LEVEL_ORDER = [4, 3, 1, 2]; // by points
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Never shove another robot on the way somewhere: once the gap to a robot ahead closes below YIELD_GAP,
// drop the part of the drive command that points into it, so the bot slides along it (or waits).
const YIELD_GAP = 0.12;
// half-size of a robot's bumper box along unit direction (nx, ny)
const extent = (q, nx, ny) => {
  const c = Math.cos(q.th);
  const s = Math.sin(q.th);
  return (q.cfg.length / 2) * Math.abs(nx * c + ny * s) + (q.cfg.width / 2) * Math.abs(-nx * s + ny * c);
};
function yieldTo(m, r, mx, my) {
  for (const q of m.robots) {
    if (q === r) continue;
    const dx = q.x - r.x;
    const dy = q.y - r.y;
    const d = Math.hypot(dx, dy);
    if (d > 2.5 || d < 1e-6) continue;
    const nx = dx / d;
    const ny = dy / d;
    const into = mx * nx + my * ny;
    if (into <= 0) continue;
    const gap = d - extent(r, nx, ny) - extent(q, nx, ny);
    if (gap >= YIELD_GAP) continue;
    const w = clamp((YIELD_GAP - gap) / 0.1, 0, 1);
    mx -= nx * into * w;
    my -= ny * into * w;
  }
  return [mx, my];
}

// ---------------------------------------------------------------- navigation grid + A*
const grids = new Map();
const ZONE_COST = 3; // extra cost per cell inside an opponent's protected zone (contact there is a FOUL)
const ZONE_MARGIN = 0.6; // the cost fades out over this distance outside the zone (robots in it stick out)

function distToPoly(x, y, poly) {
  if (F.pointInPoly(x, y, poly)) return 0;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}
function getGrid(inflate, alliance, auto) {
  const key = `${inflate.toFixed(2)}:${alliance}:${auto ? 1 : 0}`;
  if (grids.has(key)) return grids.get(key);
  const blocked = new Uint8Array(NX * NY);
  const cost = new Float32Array(NX * NY);
  const obs = staticBoxes();
  const opp = F.opponent(alliance);
  const zones = F.PROTECTED.map(([, fn]) => fn(opp));
  const s = F.sideSign(alliance);
  for (let j = 0; j < NY; j++)
    for (let i = 0; i < NX; i++) {
      const x = -F.FIELD.halfL + (i + 0.5) * CELL;
      const y = -F.FIELD.halfW + (j + 0.5) * CELL;
      const n = j * NX + i;
      // AUTO: stay on your own half (crossing the midline is a MAJOR FOUL)
      if (auto && s * x < inflate * 0.6) blocked[n] = 1;
      else if (obs.some((o) => circleBox(x, y, inflate, o))) blocked[n] = 1;
      const d = Math.min(...zones.map((z) => distToPoly(x, y, z)));
      if (d < ZONE_MARGIN) cost[n] = ZONE_COST * (1 - d / ZONE_MARGIN);
    }
  const g = { blocked, cost, inflate };
  grids.set(key, g);
  return g;
}
const cellOf = (x, y) => [clamp(Math.floor((x + F.FIELD.halfL) / CELL), 0, NX - 1), clamp(Math.floor((y + F.FIELD.halfW) / CELL), 0, NY - 1)];
const centerOf = (i, j) => [-F.FIELD.halfL + (i + 0.5) * CELL, -F.FIELD.halfW + (j + 0.5) * CELL];

// Parked (slow) robots become soft obstacles in this bot's plan, so it routes around them with room to
// spare instead of clipping them on every pass. Moving robots are left to local avoidance.
const PARKED_COST = 12;
const PARKED_MARGIN = 0.35;
function withParked(g, m, r) {
  const parked = m.robots.filter((q) => q !== r && Math.hypot(q.vx, q.vy) < 0.5);
  if (!parked.length) return g;
  const cost = g.cost.slice();
  for (const q of parked) {
    const core = Math.hypot(q.cfg.length, q.cfg.width) / 2 + g.inflate;
    const rad = core + PARKED_MARGIN;
    const [i0, j0] = cellOf(q.x - rad, q.y - rad);
    const [i1, j1] = cellOf(q.x + rad, q.y + rad);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const [x, y] = centerOf(i, j);
        const d = Math.hypot(x - q.x, y - q.y);
        if (d < rad) cost[j * NX + i] += d < core ? PARKED_COST : (PARKED_COST * (rad - d)) / PARKED_MARGIN;
      }
  }
  return { blocked: g.blocked, cost, inflate: g.inflate };
}

function nearestFree(g, i, j) {
  if (!g.blocked[j * NX + i]) return [i, j];
  for (let rad = 1; rad < 25; rad++)
    for (let dj = -rad; dj <= rad; dj++)
      for (let di = -rad; di <= rad; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== rad) continue;
        const a = i + di;
        const b = j + dj;
        if (a >= 0 && b >= 0 && a < NX && b < NY && !g.blocked[b * NX + a]) return [a, b];
      }
  return [i, j];
}

function losFree(g, x0, y0, x1, y1, maxCost) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (CELL * 0.5));
  for (let k = 1; k < n; k++) {
    const [i, j] = cellOf(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
    if (g.blocked[j * NX + i] || g.cost[j * NX + i] > maxCost) return false;
  }
  return true;
}

export function findPath(g, sx, sy, gx, gy) {
  const [si, sj] = nearestFree(g, ...cellOf(sx, sy));
  const [gi, gj] = nearestFree(g, ...cellOf(gx, gy));
  const start = sj * NX + si;
  const goal = gj * NX + gi;
  const gs = new Float32Array(NX * NY).fill(Infinity);
  const from = new Int32Array(NX * NY).fill(-1);
  const closed = new Uint8Array(NX * NY);
  const heap = [];
  const push = (n, f) => {
    heap.push([f, n]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = 2 * c + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top[1];
  };
  const h = (i, j) => {
    const dx = Math.abs(i - gi);
    const dy = Math.abs(j - gj);
    return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };
  gs[start] = 0;
  push(start, h(si, sj));
  let found = false;
  while (heap.length) {
    const n = pop();
    if (closed[n]) continue;
    closed[n] = 1;
    if (n === goal) {
      found = true;
      break;
    }
    const i = n % NX;
    const j = (n - i) / NX;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= NX || b >= NY) continue;
        const nn = b * NX + a;
        if (g.blocked[nn] || closed[nn]) continue;
        if (di && dj && (g.blocked[j * NX + a] || g.blocked[b * NX + i])) continue; // no corner cutting
        const ng = gs[n] + (di && dj ? Math.SQRT2 : 1) * (1 + g.cost[nn]);
        if (ng < gs[nn]) {
          gs[nn] = ng;
          from[nn] = n;
          push(nn, ng + h(a, b));
        }
      }
  }
  if (!found) return null;
  const cells = [];
  for (let n = goal; n !== -1; n = from[n]) cells.push(centerOf(n % NX, Math.floor(n / NX)));
  cells.reverse();
  // string-pull: keep only the waypoints needed for line of sight (without cutting into zones the path avoided)
  let maxCost = 0;
  for (const [x, y] of cells) {
    const [i, j] = cellOf(x, y);
    maxCost = Math.max(maxCost, g.cost[j * NX + i]);
  }
  const pts = [[sx, sy]];
  let k = 0;
  while (k < cells.length - 1) {
    let far = k + 1;
    for (let t = cells.length - 1; t > k + 1; t--)
      if (losFree(g, pts[pts.length - 1][0], pts[pts.length - 1][1], cells[t][0], cells[t][1], maxCost)) {
        far = t;
        break;
      }
    pts.push(cells[far]);
    k = far;
  }
  pts.push([gx, gy]);
  return pts;
}

// ---------------------------------------------------------------- the bot
export class Bot {
  constructor(id, { skill = 0.9, seed = 0 } = {}) {
    this.id = id;
    this.skill = skill;
    let h = seed >>> 0;
    for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 2654435761) >>> 0;
    this.rand = rng(h);
    this.task = null;
    this.path = null;
    this.pathGoal = null;
    this.think = 0;
    this.stuck = 0;
    this.lastDist = Infinity;
    this.wiggle = 0;
  }

  update(m, dt) {
    const r = m.robotById(this.id);
    if (!r) return;
    if (m.phase !== 'auto' && m.phase !== 'teleop') return m.setInput(this.id, {});
    if (r.hung) return m.setInput(this.id, { climb: true });
    this.think -= dt;
    if (!this.task || this.think <= 0 || this.taskDone(m, r)) {
      this.think = 0.3;
      const t = this.choose(m, r);
      if (!this.task || !t || t.kind !== this.task.kind || t.key !== this.task.key) {
        this.task = t;
        this.path = null;
        this.stuck = 0;
        this.lastDist = Infinity;
      }
    }
    m.setInput(this.id, this.task ? this.act(m, r, dt) : {});
  }

  taskDone(m, r) {
    const t = this.task;
    if (!t) return true;
    switch (t.kind) {
      case 'getBar':
        return !!r.bar;
      case 'getPlate':
      case 'getLight':
        return !!r.plate;
      case 'getDumbbell':
        return !!r.db || m.pieces.get(t.piece)?.st !== 'floor';
      case 'hang':
        return !r.bar;
      case 'feed':
        return !r.plate;
      case 'dumbbell':
        return !r.db;
      default:
        return false;
    }
  }

  // ---------------------------------------------------------------- strategy
  choose(m, r) {
    const md = r.cfg.mods;
    const a = r.alliance;
    const s = F.sideSign(a);
    const auto = m.phase === 'auto';
    const left = m.timeLeft;
    const hl = r.cfg.length / 2;
    if (r.climbing) return { kind: 'climb', key: 'c', ...this.climbSpot(m, r) };
    // ENDGAME: go hang on the NET in time
    if (md.climber && !auto && left <= this.climbReserve(r, r.x, r.y)) return { kind: 'climb', key: 'c', ...this.climbSpot(m, r) };
    // no time left for a trip to the far FRONT DESK and back
    const deskOk = !auto && m.desk[a] > 0 && left > this.tripTime(r, F.deskGeom(a).mid) + (md.climber ? this.climbReserve(r, F.deskGeom(a).mid[0], F.deskGeom(a).mid[1]) : 4);
    if (auto && !r.left && !r.bar && !md.dumbbell) return { kind: 'leave', key: 'l', x: s * (F.STARTING_LINE_X - hl - 0.6), y: r.y };
    if (r.db) return { kind: 'dumbbell', key: 'd' };
    if (r.bar) {
      const want = this.platesWanted(m, r);
      if (want) {
        if (r.plate) return { kind: 'onboard', key: 'o' };
        if (want === 'heavy') return { kind: 'getPlate', key: 'h' };
        if (deskOk) return { kind: 'getLight', key: 'l' };
      }
      const spot = this.bestSpot(m, r);
      if (spot) return { kind: 'hang', key: `${spot.face}${spot.level}`, ...spot };
      return { kind: 'eject', key: 'e' };
    }
    if (r.plate && md.level > 0) {
      const f = this.bestFeed(m, r);
      if (f) return { kind: 'feed', key: `${f.bar.id}:${f.e}`, ...f };
    }
    // nothing useful aboard: start a new cycle
    if (md.barbell && md.level > 0 && this.smallLeft(m, a) && this.bestSpot(m, r)) return { kind: 'getBar', key: 'b' };
    if (md.plate && md.level > 0 && !r.plate && this.anyFeedable(m, r)) {
      if (this.heavyLeft(m, a) > 0) return { kind: 'getPlate', key: 'h' };
      if (deskOk) return { kind: 'getLight', key: 'l' };
    }
    if (md.dumbbell) {
      const d = this.pickDumbbell(m, r);
      if (d) return { kind: 'getDumbbell', key: String(d.id), piece: d.id };
    }
    if (auto && !r.left) return { kind: 'leave', key: 'l', x: s * (F.STARTING_LINE_X - hl - 0.6), y: r.y };
    // out of the lanes to the NET, the FRONT DESKS and the BIG RACK
    return { kind: 'park', key: 'p', x: s * (5.0 + 0.3 * r.station), y: 3.55 - 0.05 * r.station };
  }

  // Seconds to drive somewhere (rough, with traffic) and the time needed to reach the NET and climb from (x, y).
  tripTime(r, [x, y]) {
    return Math.hypot(x - r.x, y - r.y) / (r.cfg.maxSpeed * 0.4) + 1.5;
  }
  climbReserve(r, x, y) {
    const nx = F.sideSign(r.alliance) * (TOWER.netX1 + 0.5);
    return Math.hypot(nx - x, y) / (r.cfg.maxSpeed * 0.4) + 2 + r.cfg.times.climb + 7;
  }

  smallLeft(m, a) {
    for (const p of m.pieces.values()) if (p.st === 'small' && p.small.a === a) return true;
    return false;
  }
  heavyLeft(m, a) {
    let n = 0;
    for (const p of m.pieces.values()) if (p.st === 'big' && p.type === 'heavy' && p.big.a === a) n++;
    return n;
  }

  // Lifters load their BARBELL before hanging it: HEAVY PLATES from the BIG RACK (4 while they last),
  // then LIGHT PLATES from the FRONT DESK in TELEOP. Returns the type wanted next, or null.
  platesWanted(m, r) {
    const md = r.cfg.mods;
    if (!md.plate || !md.loader) return null;
    const b = m.pieces.get(r.bar);
    if (!b || b.st !== 'held') return null;
    const n = b.ends[0].length + b.ends[1].length;
    const heavyOn = [...b.ends[0], ...b.ends[1]].filter((id) => m.pieces.get(id).type === 'heavy').length;
    const left = m.timeLeft;
    if (m.phase === 'auto') return n < 2 && this.heavyLeft(m, r.alliance) > 0 && F.TIMING.auto - m.pt > 9 ? 'heavy' : null;
    if (left < 25) return null;
    if (heavyOn < 4 && n < 4 && this.heavyLeft(m, r.alliance) > 0) return 'heavy';
    if (n < 4 && m.desk[r.alliance] > 0 && left > 45) return 'light';
    return null;
  }

  // Highest-value free hook level this robot can reach.
  bestSpot(m, r) {
    const s = F.sideSign(r.alliance);
    for (const level of LEVEL_ORDER) {
      if (level > r.cfg.mods.level) continue;
      const faces = [1, -1].filter((f) => !m.spotTaken(r.alliance, f, level));
      if (!faces.length) continue;
      faces.sort((f1, f2) => Math.hypot(s * TOWER.rackCX - r.x, f1 * 2 - r.y) - Math.hypot(s * TOWER.rackCX - r.x, f2 * 2 - r.y));
      return { face: faces[0], level };
    }
    return null;
  }

  // Racked BARBELL ends that can take this PLATE without TIPPING, best level first.
  feedOptions(m, r, weight) {
    const out = [];
    for (const b of m.pieces.values()) {
      if (b.st !== 'rack' || b.rack.a !== r.alliance || b.rack.level > r.cfg.mods.level) continue;
      const w = [0, 1].map((e) => sleeveWeight(b.ends[e].map((id) => m.pieces.get(id).type)));
      for (const e of [0, 1]) {
        if (b.ends[e].length >= BARBELL.sleeveCap) continue;
        if (Math.abs(w[e] + weight - w[1 - e]) > BARBELL.tipDiff) continue;
        out.push({ bar: b, e, level: b.rack.level, light: w[e] <= w[1 - e] });
      }
    }
    out.sort((p, q) => LEVEL_ORDER.indexOf(p.level) - LEVEL_ORDER.indexOf(q.level) || q.light - p.light);
    return out;
  }
  anyFeedable(m, r) {
    return this.feedOptions(m, r, 1.5).length > 0;
  }
  bestFeed(m, r) {
    const p = m.pieces.get(r.plate);
    if (!p) return null;
    const opts = this.feedOptions(m, r, F.PIECE_WEIGHT[p.type]);
    if (!opts.length) return null;
    // prefer the best level; among ends at that level, the closer one
    const lvl = opts[0].level;
    const same = opts.filter((o) => o.level === lvl);
    same.sort((p1, p2) => this.endDist(r, p1) - this.endDist(r, p2));
    return same[0];
  }
  endPos(o) {
    const sg = o.e ? 1 : -1;
    return { x: o.bar.x + Math.cos(o.bar.yaw) * sg * HALF_BAR, y: o.bar.y + Math.sin(o.bar.yaw) * sg * HALF_BAR, ux: Math.cos(o.bar.yaw) * sg, uy: Math.sin(o.bar.yaw) * sg };
  }
  endDist(r, o) {
    const e = this.endPos(o);
    return Math.hypot(e.x - r.x, e.y - r.y);
  }

  pickDumbbell(m, r) {
    const s = F.sideSign(r.alliance);
    const auto = m.phase === 'auto';
    const claimed = new Set(m.bots.filter((b) => b !== this && b.task?.kind === 'getDumbbell').map((b) => b.task.piece));
    let best = null;
    let bd = Infinity;
    for (const p of m.pieces.values()) {
      if (p.type !== 'dumbbell' || p.st !== 'floor' || claimed.has(p.id)) continue;
      if (auto && s * p.x < 0.9) continue;
      if (Math.abs(p.x) > F.FIELD.halfL - BIG_RACK.depth - 0.25 && Math.abs(p.y) < 4) continue; // jammed against a BIG RACK
      const d = Math.hypot(p.x - r.x, p.y - r.y) + (s * p.x < 0 ? 1.5 : 0);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  // Climbers pack side by side in front of the NET in up to 3 slots (each keeps at least NET_OVERLAP of
  // bumper in front of the NET). Robots already climbing hold the slot they are in; the others fill the
  // free slots in the order they come from, so their paths don't cross. A bot locks its slot once close.
  climbSpot(m, r) {
    const s = F.sideSign(r.alliance);
    const x = s * (TOWER.netX1 + r.cfg.length / 2 + 0.03);
    const th = s > 0 ? Math.PI : 0;
    if (r.climbing || r.hung) return { x: r.x, y: r.y, th };
    const mates = m.robots.filter((q) => q.alliance === r.alliance && q.cfg.mods.climber);
    const n = Math.min(3, mates.length);
    const wMid = Math.max(...mates.map((q) => q.cfg.width));
    const slotY = (k, q) => {
      const hw = q.cfg.width / 2;
      const lim = TOWER.netY - NET_OVERLAP - 0.01 + hw;
      if (n === 1) return 0;
      if (n === 2) return k === 0 ? -(hw + 0.015) : hw + 0.015;
      return k === 1 ? 0 : clamp((k === 0 ? -1 : 1) * (wMid / 2 + 0.03 + hw), -lim, lim);
    };
    const botOf = (q) => m.bots.find((b) => b.id === q.id);
    const taken = new Map(); // slot -> robot
    for (const q of mates)
      if (q.climbing || q.hung) {
        let best = -1;
        for (let k = 0; k < n; k++) if (!taken.has(k) && (best < 0 || Math.abs(slotY(k, q) - q.y) < Math.abs(slotY(best, q) - q.y))) best = k;
        if (best >= 0) taken.set(best, q);
      }
    for (const q of mates) {
      const lock = botOf(q)?.climbLock;
      if (q.climbing || q.hung || !lock) continue;
      if (taken.has(lock.k)) botOf(q).climbLock = null;
      else taken.set(lock.k, q);
    }
    let k = this.climbLock?.k;
    if (taken.get(k) !== r) {
      const free = [];
      for (let j = 0; j < n; j++) if (!taken.has(j)) free.push(j);
      const rest = mates.filter((q) => ![...taken.values()].includes(q)).sort((p, q) => p.y - q.y);
      k = free[Math.max(0, rest.indexOf(r))] ?? 1;
    }
    const y = slotY(k, r);
    if (Math.hypot(x - r.x, y - r.y) < 1.2) this.climbLock = { k };
    return { x, y, th };
  }

  // ---------------------------------------------------------------- execution
  act(m, r, dt) {
    const t = this.task;
    const s = F.sideSign(r.alliance);
    const hl = r.cfg.length / 2;
    const wallTh = s > 0 ? 0 : Math.PI;
    const inp = { mx: 0, my: 0, rot: 0 };
    switch (t.kind) {
      case 'leave':
      case 'park':
        return this.goto(m, r, { x: t.x, y: t.y, th: s > 0 ? Math.PI : 0 }, inp, dt, 0.25);
      case 'climb': {
        const near = this.goto(m, r, t, inp, dt, 0.06, 0.45);
        if (near.arrived || r.climbing) return { ...near, climb: true };
        return near;
      }
      case 'getBar': {
        let best = null;
        let bd = Infinity;
        for (const p of m.pieces.values()) {
          if (p.st !== 'small' || p.small.a !== r.alliance) continue;
          const d = Math.abs(p.x - r.x) + (m.robots.some((q) => q !== r && q.alliance === r.alliance && Math.abs(q.x - p.x) < 0.5 && q.y < -2.8) ? 3 : 0);
          if (d < bd) {
            bd = d;
            best = p;
          }
        }
        if (!best) return inp;
        const goal = { x: best.x, y: SMALL_RACK.cy + SMALL_RACK.depth / 2 + hl + 0.04, th: -Math.PI / 2 };
        const out = this.goto(m, r, goal, inp, dt, 0.05, 0.5);
        return { ...out, intake: out.close };
      }
      case 'getPlate': {
        let best = null;
        let bd = Infinity;
        for (const p of m.pieces.values()) {
          if (p.st !== 'big' || p.type !== 'heavy' || p.big.a !== r.alliance) continue;
          const d = Math.abs(p.y - r.y);
          if (d < bd) {
            bd = d;
            best = p;
          }
        }
        if (!best) return inp;
        const goal = { x: s * (F.FIELD.halfL - BIG_RACK.depth - hl - 0.04), y: best.y, th: wallTh };
        const out = this.goto(m, r, goal, inp, dt, 0.05, 0.5);
        return { ...out, intake: out.close };
      }
      case 'getLight': {
        const d = F.deskGeom(r.alliance);
        const goal = { x: d.mid[0] + d.n[0] * (hl + 0.05), y: d.mid[1] + d.n[1] * (hl + 0.05), th: Math.atan2(-d.n[1], -d.n[0]) };
        const out = this.goto(m, r, goal, inp, dt, 0.08, 0.6);
        return { ...out, intake: out.close };
      }
      case 'onboard': {
        const b = m.pieces.get(r.bar);
        const w = [0, 1].map((e) => sleeveWeight(b.ends[e].map((id) => m.pieces.get(id).type)));
        return { ...inp, loadL: w[1] <= w[0], loadR: w[1] > w[0] };
      }
      case 'hang': {
        const goal = { x: s * TOWER.rackCX, y: t.face * (TOWER.rackY1 + hl + 0.04), th: (-t.face * Math.PI) / 2 };
        const out = this.goto(m, r, goal, inp, dt, 0.05, 0.4);
        out.lvl = Math.hypot(goal.x - r.x, goal.y - r.y) < 3 ? t.level : 0;
        out.score = out.close && atLevel(r, t.level);
        return out;
      }
      case 'feed': {
        const e = this.endPos(t);
        const goal = { x: e.x + e.ux * (hl + 0.06), y: e.y + e.uy * (hl + 0.06), th: Math.atan2(-e.uy, -e.ux) };
        const out = this.goto(m, r, goal, inp, dt, 0.05, 0.4);
        out.lvl = Math.hypot(goal.x - r.x, goal.y - r.y) < 3 ? t.level : 0;
        out.score = out.close && atLevel(r, t.level);
        return out;
      }
      case 'dumbbell': {
        const counts = m.slotCounts(r.alliance);
        const gx = s * (F.FIELD.halfL - BIG_RACK.depth - hl - 0.04);
        let best = null;
        let bd = Infinity;
        for (let i = 0; i < BIG_RACK.slots; i++) {
          if (counts[i] >= BIG_RACK.perSlot) continue;
          const y = F.bigRackSlotY(i);
          // skip past slots another robot is parked in front of
          const taken = m.robots.some((q) => q !== r && Math.abs(q.x - gx) < 0.9 && Math.abs(q.y - y) < (q.cfg.width + r.cfg.width) / 2);
          const d = Math.abs(y - r.y) + (taken ? 4 : 0);
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        if (best === null) return { ...inp, eject: true };
        const goal = { x: gx, y: F.bigRackSlotY(best), th: wallTh };
        const out = this.goto(m, r, goal, inp, dt, 0.06, 0.4);
        return { ...out, score: out.close };
      }
      case 'getDumbbell': {
        const p = m.pieces.get(t.piece);
        if (!p) return inp;
        const th = Math.atan2(p.y - r.y, p.x - r.x);
        const back = hl + 0.05;
        const goal = { x: p.x - Math.cos(th) * back, y: p.y - Math.sin(th) * back, th };
        const out = this.goto(m, r, goal, inp, dt, 0.12, 0.7);
        return { ...out, intake: Math.hypot(p.x - r.x, p.y - r.y) < hl + 0.6 };
      }
      case 'eject':
        return { ...inp, eject: true };
      default:
        return inp;
    }
  }

  // Drive toward a pose: A* when far, direct + precise near the end.
  // Returns an input with `.close` (within ~tol) and `.arrived` flags.
  goto(m, r, goal, inp, dt, tol = 0.08, angTol = 0.3) {
    const dist = Math.hypot(goal.x - r.x, goal.y - r.y);
    const speed = 0.7 + 0.3 * this.skill;
    let out;
    if (dist < 0.9) out = steerTo(r, inp, { x: goal.x, y: goal.y, th: goal.th ?? r.th });
    else {
      const g = getGrid(Math.round((r.cfg.width / 2 + 0.06) / 0.05) * 0.05, r.alliance, m.phase === 'auto');
      const moved = !this.pathGoal || Math.hypot(this.pathGoal.x - goal.x, this.pathGoal.y - goal.y) > 0.3;
      if (!this.path || moved || (this.replan -= dt) <= 0) {
        this.path = findPath(withParked(g, m, r), r.x, r.y, goal.x, goal.y) || [
          [r.x, r.y],
          [goal.x, goal.y],
        ];
        this.pathGoal = { x: goal.x, y: goal.y };
        this.replan = 1.0;
        this.wp = 1;
      }
      while (this.wp < this.path.length - 1 && Math.hypot(this.path[this.wp][0] - r.x, this.path[this.wp][1] - r.y) < 0.35) this.wp++;
      const [wx, wy] = this.path[Math.min(this.wp, this.path.length - 1)];
      const dx = wx - r.x;
      const dy = wy - r.y;
      const d = Math.hypot(dx, dy) || 1;
      const slow = clamp(dist / 1.2, 0.35, 1);
      let ux = dx / d;
      let uy = dy / d;
      // steer around other robots, giving opponents in their protected zones (and climbers) extra room
      for (const q of m.robots) {
        if (q === r) continue;
        const ox = r.x - q.x;
        const oy = r.y - q.y;
        const od = Math.hypot(ox, oy) || 1e-3;
        const opp = q.alliance !== r.alliance;
        const guarded = opp && (q.climbing || q.hung || F.PROTECTED.some(([, fn]) => F.pointInPoly(q.x, q.y, fn(q.alliance))));
        const R = (r.cfg.width + q.cfg.width) / 2 + (guarded ? 0.9 : 0.45);
        if (od >= R || (ox * ux + oy * uy) / od > 0.2) continue; // far, or already behind us
        const k = (guarded ? 1.6 : 0.8) * (1 - od / R);
        ux += (ox / od) * k;
        uy += (oy / od) * k;
        // and slip past it: keep right unless it is already on our right
        const lat = ux * -oy - uy * -ox; // > 0: it is on our left
        const sg = lat >= 0 ? 1 : -1;
        const px = uy * sg;
        const py = -ux * sg;
        ux += px * k;
        uy += py * k;
      }
      const un = Math.hypot(ux, uy) || 1;
      out = { ...inp, mx: (ux / un) * speed * slow, my: (uy / un) * speed * slow };
      const th = goal.th ?? Math.atan2(dy, dx);
      out.rot = clamp((wrap(th - r.th) * 3) / r.cfg.maxOmega, -1, 1);
    }
    // unstick: no progress for a while -> sidestep
    if (dist > tol + 0.05) {
      if (dist > this.lastDist - 0.15 * dt) this.stuck += dt;
      else this.stuck = Math.max(0, this.stuck - dt * 2);
      this.lastDist = Math.min(this.lastDist, dist);
      if (this.stuck > 1.2) {
        this.wiggle = 0.6;
        this.stuck = 0;
        this.lastDist = Infinity;
        this.path = null;
        this.side = this.rand() < 0.5 ? 1 : -1;
      }
    }
    if (this.wiggle > 0) {
      this.wiggle -= dt;
      const ang = Math.atan2(goal.y - r.y, goal.x - r.x) + (this.side || 1) * Math.PI / 2;
      out.mx = Math.cos(ang) * 0.6;
      out.my = Math.sin(ang) * 0.6;
    }
    // the last few decimetres may nudge a neighbour (NET slots sit 3 cm apart); anywhere else, yield
    if (dist > 0.45) [out.mx, out.my] = yieldTo(m, r, out.mx || 0, out.my || 0);
    const angErr = Math.abs(wrap((goal.th ?? r.th) - r.th));
    out.close = dist < tol + 0.08 && angErr < angTol;
    out.arrived = dist < tol && angErr < angTol * 0.6;
    return out;
  }
}
