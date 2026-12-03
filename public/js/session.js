// Sessions feed the renderer/HUD with interpolated match state.
//   LocalSession — runs the shared Match in the browser (offline practice).
//   NetSession   — talks to the server; predicts your own drivetrain + elevator, interpolates the rest.

import { Match, TICK, driveStep, elevatorStep, collideRobotStatic, assistInput, obbOverlap, parseHeld, CHAR_TYPE } from '/shared/sim.js';
import { Bot } from '/shared/bot.js';
import { getRobotConfig, pushForce } from '/shared/robots.js';

const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const ST_NAME = { f: 'floor', h: 'held', r: 'rack', s: 'small', k: 'big', o: 'onbar', a: 'anim' };

// robot snapshot entry: [id, x, y, th, elev, flags, vx, vy, w, ack, lvl, climb, busyFrac, heldCode]
function robotFromArr(e) {
  return { id: e[0], x: e[1], y: e[2], th: e[3], elev: e[4], flags: e[5], vx: e[6], vy: e[7], w: e[8], ack: e[9], lvl: e[10], climb: e[11], busy: e[12], held: e[13] };
}
// piece snapshot entry: [id, typeChar, stChar, x, y, z, yaw, pitch]
function pieceFromArr(e) {
  return { id: e[0], type: CHAR_TYPE[e[1]], st: ST_NAME[e[2]] || 'floor', x: e[3], y: e[4], z: e[5], yaw: e[6], pitch: e[7] };
}

class Interp {
  constructor() {
    this.buf = [];
  }
  push(s) {
    this.buf.push(s);
    while (this.buf.length > 40) this.buf.shift();
  }
  get latest() {
    return this.buf[this.buf.length - 1];
  }
  sample(tk, maxExtrap = 0) {
    const b = this.buf;
    if (!b.length) return null;
    const last = b[b.length - 1];
    // late packet: briefly extrapolate robots with their velocity instead of freezing them
    if (maxExtrap > 0 && tk > last.tk) {
      const dt = Math.min(tk - last.tk, maxExtrap) / 60;
      const v = this.sample(last.tk);
      for (const r of v.robots.values()) {
        if (r.flags & 12) continue; // climbing / hung
        r.x += (r.vx || 0) * dt;
        r.y += (r.vy || 0) * dt;
        r.th += (r.w || 0) * dt;
      }
      return v;
    }
    let i = b.length - 1;
    while (i > 0 && b[i - 1].tk > tk) i--;
    const s1 = b[i];
    const s0 = i > 0 ? b[i - 1] : s1;
    const t = s1.tk === s0.tk ? 1 : Math.max(0, Math.min(1, (tk - s0.tk) / (s1.tk - s0.tk)));
    const robots = new Map();
    const r0 = new Map(s0.r.map((e) => [e[0], e]));
    for (const e of s1.r) {
      const a = r0.get(e[0]) || e;
      const r = robotFromArr(t > 0.5 ? e : a);
      r.x = lerp(a[1], e[1], t);
      r.y = lerp(a[2], e[2], t);
      r.th = lerpAngle(a[3], e[3], t);
      r.elev = lerp(a[4], e[4], t);
      r.climb = lerp(a[11], e[11], t);
      robots.set(e[0], r);
    }
    const p0 = new Map(s0.p.map((e) => [e[0], e]));
    const pieces = [];
    for (const e of s1.p) {
      const a = p0.get(e[0]);
      const p = pieceFromArr(e);
      if (a) {
        p.x = lerp(a[3], e[3], t);
        p.y = lerp(a[4], e[4], t);
        p.z = lerp(a[5], e[5], t);
        p.yaw = lerpAngle(a[6], e[6], t);
        p.pitch = lerp(a[7], e[7], t);
      }
      pieces.push(p);
    }
    return { robots, pieces, snap: s1 };
  }
}

export const toSimInput = (i) => ({
  seq: i.seq,
  mx: i.mx,
  my: i.my,
  rot: i.rot,
  intake: !!i.in,
  score: !!i.sc,
  eject: !!i.ej,
  align: !!i.al,
  climb: !!i.cl,
  loadL: !!i.ll,
  loadR: !!i.lr,
  lvl: Number.isInteger(i.lv) ? i.lv : undefined,
});

// ------------------------------------------------------------------ offline
export const BOT_POOL = ['ironlifter', 'plateloader', 'dasher', 'spotter', 'kitbot'];

export class LocalSession {
  constructor({ alliance = 'red', station = 2, robot = 'ironlifter', mods, name = 'You', team = '', allies = 2, opps = 3, skill = 0.9, preload = true, bots }) {
    this.opts = { alliance, station, robot, mods, name, team, allies, opps, skill, preload, bots };
    this.local = true;
    this.reset();
  }

  reset() {
    const { alliance, station, robot, mods, name, team, allies, opps, skill, preload } = this.opts;
    const other = alliance === 'red' ? 'blue' : 'red';
    const slots = [{ id: `${alliance}${station}`, alliance, station, robot, mods, name, team }];
    const bots = (this.opts.bots ??= { ally: ['plateloader', 'dasher'], opp: ['ironlifter', 'spotter', 'kitbot'] });
    const allyStations = [1, 2, 3].filter((s) => s !== station).slice(0, allies);
    allyStations.forEach((s, i) => slots.push({ id: `${alliance}${s}`, alliance, station: s, robot: bots.ally[i] || 'dasher', name: `Bot ${s}`, team: String(100 + s), bot: true }));
    [2, 1, 3].slice(0, opps).forEach((s, i) => slots.push({ id: `${other}${s}`, alliance: other, station: s, robot: bots.opp[i] || 'ironlifter', name: `Bot ${s}`, team: String(900 + s), bot: true }));
    this.you = slots[0].id;
    this.match = new Match({ slots, preload });
    this.bots = slots.filter((s) => s.bot).map((s) => new Bot(s.id, { skill, seed: this.match.seed }));
    this.match.bots = this.bots;
    this.roster = this.match.roster();
    this.interp = new Interp();
    this.interp.push(this.match.snapshot());
    this.events = [];
  }

  tick(inp) {
    const m = this.match;
    if (m.phase === 'done') return;
    m.setInput(this.you, toSimInput(inp));
    for (const b of this.bots) b.update(m, TICK);
    m.step(TICK);
    this.interp.push(m.snapshot());
    this.events.push(...m.drainEvents());
  }

  // alpha: ticks since the last one was simulated (can be slightly negative or above 1)
  view(_now, alpha) {
    const latest = this.interp.latest;
    const v = this.interp.sample(latest.tk - 1 + Math.max(-2, Math.min(1, alpha)));
    return { ...v, snap: latest };
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  get result() {
    return this.match.phase === 'done' ? { result: this.match.result, roster: this.roster } : null;
  }
}

// ------------------------------------------------------------------ online
const MIN_DELAY = 3; // ticks of interpolation delay (adapts upward with network jitter)
const MAX_DELAY = 14;
const MAX_EXTRAP = 6; // ticks (100 ms) of extrapolation when a snapshot is late

export class NetSession {
  constructor(net, start) {
    this.net = net;
    this.local = false;
    this.roster = start.roster;
    this.you = start.you;
    this.me = this.roster.find((r) => r.id === this.you) || null;
    this.cfg = this.me ? getRobotConfig(this.me.robot, this.me.mods) : null;
    this.cfgs = new Map(this.roster.map((r) => [r.id, getRobotConfig(r.robot, r.mods)]));
    this.interp = new Interp();
    this.events = [];
    this.seq = 0;
    this.pending = [];
    this.pred = null;
    this.off = { x: 0, y: 0, th: 0 };
    this.clock = null; // smoothed (server tick - local tick)
    this.jitter = 1; // smoothed |arrival deviation| in ticks
    this.delay = 5;
    this.full = null; // last full snapshot rebuilt from deltas
    if (start.snap) this.onSnap({ s: start.snap, ev: [] });
  }

  // Server sends deltas: rebuild the full snapshot the interpolator expects.
  rebuild(s) {
    const prev = this.full;
    let pieces;
    if (s.kf || !prev) pieces = new Map(s.p.map((e) => [e[0], e]));
    else {
      pieces = new Map(prev.pieces);
      for (const e of s.p) pieces.set(e[0], e);
      for (const id of s.pr || []) pieces.delete(id);
    }
    const full = { ...s, s: s.s ?? prev?.s, inv: s.inv ?? prev?.inv, p: [...pieces.values()], pieces };
    this.full = full;
    return full;
  }

  onSnap(msg) {
    const s = this.rebuild(msg.s);
    if (!s.s) return; // waiting for the first keyframe
    this.interp.push(s);
    if (msg.ev?.length) this.events.push(...msg.ev);
    const localTk = (performance.now() / 1000) * 60;
    const off = s.tk - localTk;
    // first snapshot, or the server clock jumped: resync at once
    if (this.clock === null || Math.abs(off - this.clock) > 30) this.clock = off;
    else {
      const dev = off - this.clock;
      this.jitter += (Math.abs(dev) - this.jitter) * 0.1;
      // follow the clock quickly when packets arrive early (less latency), slowly when late (jitter)
      this.clock += dev * (dev > 0 ? 0.2 : 0.02);
    }
    // server tick at which AUTO starts (robots enable), so prediction switches on at the same moment
    if (s.ph === 'countdown') this.enableAt = s.tk + Math.round((3 - s.pt) * 60);
    // keep enough buffered for the snapshot interval plus typical jitter
    const want = Math.max(MIN_DELAY, Math.min(MAX_DELAY, 2 + this.jitter * 2.5));
    this.delay += (want - this.delay) * 0.05;
    if (this.you) {
      const e = s.r.find((q) => q[0] === this.you);
      if (e) this.reconcile(e, s);
    }
  }

  reconcile(e, s) {
    const base = { id: this.you, cfg: this.cfg, alliance: this.me.alliance, x: e[1], y: e[2], th: e[3], elev: e[4], vx: e[6], vy: e[7], w: e[8], lvl: e[10], climb: e[11], flags: e[5], held: parseHeld(e[13]) };
    const ack = e[9];
    this.pending = this.pending.filter((p) => p.seq > ack);
    for (const p of this.pending) this.predictStep(base, p.inp, this.enabledFor(p.inp, s));
    if (this.pred) {
      const ex = this.pred.x + this.off.x - base.x;
      const ey = this.pred.y + this.off.y - base.y;
      const et = Math.atan2(Math.sin(this.pred.th + this.off.th - base.th), Math.cos(this.pred.th + this.off.th - base.th));
      if (Math.hypot(ex, ey) > 1.0) this.off = { x: 0, y: 0, th: 0 };
      else this.off = { x: ex, y: ey, th: et };
    }
    this.pred = base;
  }

  // Will the server have this robot enabled when this input is applied?
  enabledFor(inp, snap) {
    if (snap.ph === 'auto' || snap.ph === 'teleop') return true;
    return snap.ph === 'countdown' && this.enableAt !== undefined && inp.at >= this.enableAt;
  }

  tick(inp) {
    inp.seq = ++this.seq;
    // estimated server tick when this input gets applied: now + one round trip + input buffer
    inp.at = (performance.now() / 1000) * 60 + (this.clock ?? 0) + (this.net.rtt / 1000) * 60 + 2;
    this.net.send({ t: 'in', i: [inp] });
    const latest = this.interp.latest;
    if (this.pred && latest) {
      this.predictStep(this.pred, inp, this.enabledFor(inp, latest));
      this.pending.push({ seq: inp.seq, inp });
      if (this.pending.length > 120) this.pending.shift();
    }
    const k = Math.exp(-TICK * 9);
    this.off.x *= k;
    this.off.y *= k;
    this.off.th *= k;
  }

  // Same drivetrain + elevator model as the server, so your robot (and its elevator) respond instantly.
  predictStep(r, inp, en) {
    if (r.flags & 12) return; // climbing / hung: the server moves it
    const si = toSimInput(inp);
    elevatorStep(r, si.lvl, TICK, en);
    driveStep(r, assistInput(r, si, { bar: !!r.held.bar, plate: !!r.held.plate, db: r.held.db }), TICK, en);
    collideRobotStatic(r);
    this.collideOthers(r);
  }

  // Other robots at their latest server positions: bump off them like the server does (we only move
  // by our mass share), so pushing matches or getting hit doesn't snap your robot back afterwards.
  collideOthers(r) {
    const latest = this.interp.latest;
    if (!latest) return;
    const me = { cx: r.x, cy: r.y, hx: this.cfg.length / 2, hy: this.cfg.width / 2, th: r.th };
    for (const e of latest.r) {
      if (e[0] === this.you) continue;
      const oc = this.cfgs.get(e[0]);
      if (!oc) continue;
      const m = obbOverlap(me, { cx: e[1], cy: e[2], hx: oc.length / 2, hy: oc.width / 2, th: e[3] });
      if (!m) continue;
      const fixed = e[5] & 12;
      const share = fixed ? 1 : pushForce(oc) / (pushForce(oc) + pushForce(this.cfg));
      r.x += m.nx * m.depth * share;
      r.y += m.ny * m.depth * share;
      me.cx = r.x;
      me.cy = r.y;
      const vn = r.vx * m.nx + r.vy * m.ny;
      if (vn < 0) {
        r.vx -= vn * m.nx * share;
        r.vy -= vn * m.ny * share;
      }
    }
  }

  get stats() {
    return { rtt: Math.round(this.net.rtt), delayMs: Math.round((this.delay / 60) * 1000), jitterMs: Math.round((this.jitter / 60) * 1000) };
  }

  // alpha: ticks since your robot's last predicted tick (it's drawn moved on by its velocity for that
  // fraction, so it glides between 60 Hz steps instead of stepping)
  view(now, alpha = 0) {
    const latest = this.interp.latest;
    if (!latest) return null;
    const tk = now * 60 + (this.clock ?? 0) - this.delay;
    const v = this.interp.sample(tk, MAX_EXTRAP);
    if (this.you && this.pred) {
      const me = v.robots.get(this.you);
      const le = latest.r.find((q) => q[0] === this.you);
      if (me && le && !(le[5] & 12)) {
        Object.assign(me, robotFromArr(le));
        const dt = Math.max(-1, Math.min(1.5, alpha)) * TICK;
        me.x = this.pred.x + this.pred.vx * dt + this.off.x;
        me.y = this.pred.y + this.pred.vy * dt + this.off.y;
        me.th = this.pred.th + this.pred.w * dt + this.off.th;
        me.vx = this.pred.vx;
        me.vy = this.pred.vy;
        me.w = this.pred.w;
        me.elev = this.pred.elev;
        me.lvl = this.pred.lvl;
      }
    }
    return { ...v, snap: latest };
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}
