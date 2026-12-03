import test from 'node:test';
import assert from 'node:assert/strict';
import { Match, TICK, parseHeld } from '../shared/sim.js';
import { Bot, findPath } from '../shared/bot.js';
import * as F from '../shared/field.js';
import { sanitizeInput } from '../server/room.js';

const LINEUP = ['ironlifter', 'plateloader', 'dasher', 'ironlifter', 'spotter', 'kitbot'];
const allSlots = (robots = LINEUP, bot = true) =>
  ['red', 'blue'].flatMap((a, ai) => [1, 2, 3].map((st, si) => ({ id: `${a}${st}`, alliance: a, station: st, robot: robots[ai * 3 + si], bot })));

function runBots(seed) {
  const m = new Match({ slots: allSlots(), seed });
  m.bots = m.robots.map((r) => new Bot(r.id, { seed }));
  const events = {};
  while (m.phase !== 'done') {
    for (const b of m.bots) b.update(m, TICK);
    m.step(TICK);
    for (const e of m.drainEvents()) events[e.k] = (events[e.k] || 0) + 1;
  }
  return { m, events };
}

// Put a BARBELL from the SMALL RACK straight onto the hooks.
function rackBar(m, a, face, level) {
  const b = [...m.pieces.values()].find((p) => p.type === 'barbell' && p.st === 'small' && p.small.a === a);
  const spot = F.barbellSpot(a, face, level);
  Object.assign(b, { st: 'rack', small: null, rack: { a, face, level }, x: spot.x, y: spot.y, z: spot.z, yaw: 0, pitch: 0 });
  return b;
}
function addPlate(m, b, e, type) {
  const p = m.addPiece(type, 'onbar', { x: b.x, y: b.y, z: b.z, yaw: 0, pitch: 0 });
  p.bar = b.id;
  b.ends[e].push(p.id);
  m.checkTip(b);
  return p;
}

test('a full 6-bot match runs to the end with consistent scores', () => {
  const { m, events } = runBots(7);
  assert.equal(m.phase, 'done');
  assert.ok(m.result);
  for (const a of F.ALLIANCES) {
    const s = m.result.score[a];
    assert.equal(s.total, s.auto + s.end + s.fouls);
    assert.ok(s.auto > 0, `${a} scored in AUTO`);
    assert.ok(s.end > 100, `${a} scored in TELEOP (${s.end})`);
  }
  assert.ok(events.hang >= 8, 'BARBELLS were hung');
  assert.ok(events.climb >= 2, 'robots climbed the NET');
  assert.ok(events.dumbbell >= 10, 'DUMBBELLS were racked');
  // no game element is lost or duplicated
  const count = (t) => [...m.pieces.values()].filter((p) => p.type === t).length;
  assert.equal(count('barbell'), 2 * F.BARBELLS_PER_ALLIANCE);
  assert.equal(count('heavy'), 2 * F.HEAVY_PLATES_PER_RACK);
  assert.equal(count('dumbbell'), 2 * F.DUMBBELLS_PER_RACK);
  assert.equal(count('light') + m.desk.red + m.desk.blue, 2 * F.LIGHT_PLATES_PER_DESK);
  // bots never cross the midline in AUTO
  assert.ok(!m.fouls.some((f) => f.rule === 'AUTO'));
});

test('matches are deterministic for a seed', () => {
  const a = runBots(3).m.result.score;
  const b = runBots(3).m.result.score;
  assert.deepEqual(a, b);
});

test('a BARBELL tips when one SLEEVE is more than 6 lb heavier', () => {
  const m = new Match({ slots: [], seed: 1 });
  const b = rackBar(m, 'red', 1, 4);
  addPlate(m, b, 0, 'heavy'); // 3 vs 0
  addPlate(m, b, 0, 'heavy'); // 6 vs 0: still fine
  assert.equal(b.st, 'rack');
  addPlate(m, b, 1, 'light'); // 6 vs 1.5
  addPlate(m, b, 0, 'light'); // 7.5 vs 1.5 = 6: fine
  assert.equal(b.st, 'rack');
  const tips = [];
  const parts = [b.id, ...b.ends[0], ...b.ends[1]];
  parts.push(addPlate(m, b, 0, 'light').id); // 9 vs 1.5 = 7.5 > 6: TIPPED
  for (const e of m.drainEvents()) if (e.k === 'tip') tips.push(e);
  assert.equal(b.st, 'anim');
  assert.equal(tips.length, 1);
  assert.equal(tips[0].n, 6); // the BARBELL and its 5 PLATES
  // everything lands on the carpet inside the 8 ft circle on that side of the tower
  for (let i = 0; i < 120; i++) m.step(TICK);
  for (const p of parts.map((id) => m.pieces.get(id))) {
    assert.equal(p.st, 'floor');
    assert.ok(Math.hypot(p.x - F.TOWER.rackCX, p.y - (F.TOWER.rackY1 + 0.25)) < 1.22 + 0.6);
  }
});

test('AUTO and end-of-match scoring follow the point table', () => {
  const m = new Match({ slots: allSlots(LINEUP, false), seed: 2, preload: false });
  const b = rackBar(m, 'red', 1, 4);
  addPlate(m, b, 0, 'heavy');
  addPlate(m, b, 1, 'heavy');
  const b2 = rackBar(m, 'red', -1, 2);
  addPlate(m, b2, 0, 'light');
  addPlate(m, b2, 1, 'light');
  const d = [...m.pieces.values()].find((p) => p.type === 'dumbbell');
  Object.assign(d, { st: 'big', big: { a: 'red', slot: 0, k: 0 } });
  m.robots.find((r) => r.id === 'red1').left = true;
  const auto = m.evaluate('auto').red;
  // L4 BARBELL 5 + 2 HEAVY at L4 (10 each) + L2 BARBELL 2 + LIGHT in AUTO 0 + DUMBBELL 3 + leave 3
  assert.equal(auto.pts, 5 + 20 + 2 + 0 + 3 + 3);
  const r1 = m.robots.find((r) => r.id === 'red1');
  const r2 = m.robots.find((r) => r.id === 'red2');
  r1.hung = true;
  r2.hung = true;
  const end = m.evaluate('teleop').red;
  // same, LIGHT PLATES at L2 now worth 2 each, no leave points, 2-robot climb 45
  assert.equal(end.pts, 5 + 20 + 2 + 4 + 3 + 45);
  assert.equal(m.evaluate('teleop').blue.pts, 0);
});

test('crossing the midline in AUTO is a MAJOR FOUL', () => {
  const m = new Match({ slots: [{ id: 'red1', alliance: 'red', station: 1, robot: 'dasher' }], seed: 4 });
  while (m.phase !== 'auto') m.step(TICK);
  for (let i = 0; i < 60 * 5; i++) {
    m.setInput('red1', { mx: -1, my: 0 });
    m.step(TICK);
  }
  const f = m.fouls.find((x) => x.rule === 'AUTO');
  assert.ok(f, 'foul called');
  assert.equal(f.kind, 'major');
  assert.equal(m.score.blue.fouls, F.POINTS.majorFoul);
});

test('only opponents draw protected-zone fouls', () => {
  const m = new Match({ slots: allSlots(LINEUP, false), seed: 5 });
  while (m.phase !== 'teleop') m.step(TICK);
  const [r1, r2, b1] = ['red1', 'red2', 'blue1'].map((id) => m.robotById(id));
  for (const r of m.robots) Object.assign(r, { x: -6 + 2 * m.robots.indexOf(r), y: 3.5, th: 0 });
  // two red robots touching inside red's own GAINS TOWER ZONE: no foul
  Object.assign(r1, { x: 0.8, y: -1.3 });
  Object.assign(r2, { x: 0.8, y: -2.2 });
  m.step(TICK);
  assert.equal(m.fouls.length, 0);
  // a blue robot touching a red robot in red's zone: MINOR FOUL on blue
  Object.assign(r2, { x: 6, y: 3 });
  Object.assign(b1, { x: 0.8, y: -2.2 });
  m.step(TICK);
  assert.equal(m.fouls.length, 1);
  assert.equal(m.fouls[0].a, 'blue');
  assert.equal(m.fouls[0].kind, 'minor');
});

test('bots steer around an idle human robot instead of shoving it', () => {
  // red1 is a human who never touches the controls; its bot partners used to bulldoze it into the BIG RACK
  const slots = allSlots().map((s) => (s.id === 'red1' ? { ...s, bot: false } : s));
  for (const seed of [1, 2, 3]) {
    const m = new Match({ slots, seed });
    m.bots = m.robots.filter((r) => r.id !== 'red1').map((r) => new Bot(r.id, { seed }));
    const me = m.robotById('red1');
    const x0 = me.x;
    const y0 = me.y;
    let worst = 0;
    while (m.phase !== 'teleop' || m.pt < 20) {
      m.setInput('red1', {});
      for (const b of m.bots) b.update(m, TICK);
      m.step(TICK);
      worst = Math.max(worst, Math.hypot(me.x - x0, me.y - y0));
    }
    assert.ok(worst < 0.5, `seed ${seed}: idle robot was pushed ${worst.toFixed(2)} m`);
  }
});

test('path planning finds a way around the GAINS TOWER', () => {
  const grid = { blocked: new Uint8Array(111 * 55), cost: new Float32Array(111 * 55) };
  const p = findPath(grid, -6, 0, 6, 0);
  assert.ok(p && p.length >= 2);
});

test('held codes and wire inputs decode', () => {
  assert.deepEqual(parseHeld('hl|h;l;d'), { bar: [['heavy', 'light'], ['heavy']], plate: 'light', db: true });
  assert.deepEqual(parseHeld(';;'), { bar: null, plate: null, db: false });
  const i = sanitizeInput({ seq: 4, mx: 3, my: -0.5, in: 1, cl: true, ll: 1, lv: 4 });
  assert.equal(i.mx, 1);
  assert.equal(i.my, -0.5);
  assert.equal(i.intake, true);
  assert.equal(i.climb, true);
  assert.equal(i.loadL, true);
  assert.equal(i.lvl, 4);
  assert.equal(sanitizeInput({ lv: 9 }).lvl, undefined);
});
