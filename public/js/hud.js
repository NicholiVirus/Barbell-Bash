import * as F from '/shared/field.js';
import { boxCorners, parseHeld, sleeveWeight } from '/shared/sim.js';
import { getRobotConfig } from '/shared/robots.js';

const $ = (id) => document.getElementById(id);
const LEVEL_NAMES = ['STOW', 'L1', 'L2', 'L3', 'L4'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class Hud {
  constructor() {
    this.el = $('hud');
    this.bannerT = 0;
    this.hintT = 0;
    this.lastPhase = null;
    this.lastCount = null;
    this.minimap = $('minimap');
    this.mctx = this.minimap.getContext('2d');
    this.showMinimap = true;
    this.cache = {};
  }

  show(on) {
    this.el.classList.toggle('hidden', !on);
  }

  setText(id, v) {
    if (this.cache[id] === v) return;
    this.cache[id] = v;
    $(id).textContent = v;
  }
  setHTML(id, v) {
    if (this.cache[id] === v) return;
    this.cache[id] = v;
    $(id).innerHTML = v;
  }

  banner(text, color = '#fff', secs = 1.4) {
    const b = $('banner');
    b.textContent = text;
    b.style.color = color;
    b.classList.add('show');
    this.bannerT = secs;
  }

  hint(text) {
    const h = $('hint');
    h.textContent = text;
    h.classList.add('show');
    this.hintT = 2.4;
  }

  toast(text, cls) {
    const box = $('toasts');
    const t = document.createElement('div');
    t.className = `toast ${cls || ''}`;
    t.textContent = text;
    box.prepend(t);
    while (box.children.length > 5) box.lastChild.remove();
    setTimeout(() => t.remove(), 2600);
  }

  update(view, ctx, dt) {
    const s = view.snap;
    this.bannerT -= dt;
    if (this.bannerT <= 0) $('banner').classList.remove('show');
    this.hintT -= dt;
    if (this.hintT <= 0) $('hint').classList.remove('show');

    // scoreboard: s.s[a] = [total, auto, end, fouls, barbells, light, heavy, dumbbells, climbs, leaves]
    this.setText('score-red', String(s.s.red[0]));
    this.setText('score-blue', String(s.s.blue[0]));
    const endgame = s.ph === 'teleop' && s.pt >= F.TIMING.teleop - F.TIMING.endgame;
    const phaseName = { countdown: 'GET READY', auto: 'AUTO', teleop: endgame ? 'ENDGAME' : 'TELEOP', done: 'FINAL' }[s.ph] || s.ph;
    this.setText('phase', phaseName);
    $('phase').classList.toggle('endgame', endgame);
    const left = s.ph === 'countdown' ? F.MATCH_LENGTH : s.ph === 'auto' ? F.TIMING.auto - s.pt : s.ph === 'teleop' ? F.TIMING.teleop - s.pt : 0;
    const tl = Math.max(0, Math.ceil(left));
    this.setText('clock', `${Math.floor(tl / 60)}:${String(tl % 60).padStart(2, '0')}`);

    if (s.ph === 'countdown') {
      const n = Math.max(1, Math.ceil(F.TIMING.countdown - s.pt));
      if (n !== this.lastCount) {
        this.lastCount = n;
        this.banner(String(n), '#ffd84a', 0.9);
        ctx.audio?.beep(440, 0.12);
      }
    }
    if (s.ph !== this.lastPhase) {
      if (s.ph === 'auto') {
        this.banner('AUTO', '#ff8a1f');
        ctx.audio?.start();
      }
      if (s.ph === 'teleop' && this.lastPhase === 'auto') {
        this.banner('TELEOP', '#5ad16a');
        ctx.audio?.beep(660, 0.25);
      }
      if (s.ph === 'done') {
        this.banner('MATCH OVER', '#fff', 2.5);
        ctx.audio?.end();
      }
      this.lastPhase = s.ph;
    }

    for (const a of F.ALLIANCES) this.updateAlliance(a, s);
    this.updateRobot(view, ctx);
    if (this.showMinimap) this.drawMinimap(view, ctx);
  }

  updateAlliance(a, s) {
    const v = s.s[a];
    const [, , , , bars, light, heavy, dbs, climbs, leaves] = v;
    const M = F.RP.muscle;
    const B = F.RP.balanced;
    const muscle = bars >= M.barbells && light >= M.light && heavy >= M.heavy;
    const balanced = dbs >= B.dumbbells && bars >= B.barbells && light + heavy >= B.plates;
    const movePts = leaves * F.POINTS.leave + F.POINTS.climb[Math.min(3, climbs)];
    const pills = [
      `<span class="rp-pill ${muscle ? 'on' : ''}" title="MUSCLE BUILDER: ${M.barbells} BARBELLS, ${M.light} LIGHT + ${M.heavy} HEAVY PLATES">MUSCLE ${bars}/${M.barbells}·${light}/${M.light}·${heavy}/${M.heavy}</span>`,
      `<span class="rp-pill ${movePts >= F.RP.movement ? 'on' : ''}" title="MOVEMENT: ${F.RP.movement}+ points from LEAVE + NET climbs">MOVE ${movePts}/${F.RP.movement}</span>`,
      `<span class="rp-pill ${balanced ? 'on' : ''}" title="BALANCED LIFTER: ${B.dumbbells} DUMBBELLS, ${B.barbells} BARBELLS, ${B.plates} PLATES">BALANCED ${dbs}/${B.dumbbells}·${bars}/${B.barbells}·${light + heavy}/${B.plates}</span>`,
    ].join('');
    this.setHTML(`rp-${a}`, pills);
    const inv = s.inv?.[a] || [0, 0, 0];
    this.setHTML(
      `inv-${a}`,
      `<span>Desk <b>${inv[0]}</b> light</span><span>Big rack <b>${inv[1]}</b> heavy</span><span>Small rack <b>${inv[2]}</b> bars</span><span>Auto <b>${v[1]}</b></span><span>Fouls <b>+${v[3]}</b></span>`,
    );
  }

  updateRobot(view, ctx) {
    const me = ctx.you ? view.robots.get(ctx.you) : null;
    $('robot-status').classList.toggle('hidden', !me);
    if (!me) return;
    const info = view.rosterById.get(ctx.you);
    const cfg = getRobotConfig(info.robot, info.mods);
    this.setText('rs-title', `${info.team ? '#' + info.team + ' · ' : ''}${cfg.name}`);
    const h = parseHeld(me.held);
    // BARBELL: plates on each SLEEVE (left = end 1), with the TIP margin
    let held = '';
    if (h.bar) {
      const w = h.bar.map((types) => sleeveWeight(types));
      const diff = Math.abs(w[0] - w[1]);
      const plates = (types) => types.map((t) => `<i class="pl ${t}"></i>`).join('');
      held += `<div class="bar-row"><span class="sl l">${plates([...h.bar[1]].reverse())}</span><span class="bar"></span><span class="sl r">${plates(h.bar[0])}</span></div>`;
      held += `<div class="bar-w ${diff > F.BARBELL.tipDiff ? 'bad' : diff > F.BARBELL.tipDiff - 1.6 ? 'warn' : ''}">L ${w[1]} lb · R ${w[0]} lb · Δ${diff} (tips over ${F.BARBELL.tipDiff})</div>`;
    } else held += '<div class="muted small">No BARBELL</div>';
    held += `<div class="slots"><span class="${h.plate ? 'on ' + h.plate : ''}">${h.plate ? (h.plate === 'heavy' ? 'HEAVY' : 'LIGHT') + ' PLATE' : 'no plate'}</span><span class="${h.db ? 'on db' : ''}">${h.db ? 'DUMBBELL' : 'no dumbbell'}</span></div>`;
    this.setHTML('rs-held', held);
    let el = '';
    for (let l = 0; l <= cfg.mods.level; l++) {
      const at = Math.abs(me.elev - cfg.elevator.setpoints[l]) <= cfg.elevator.tolerance && me.lvl === l;
      el += `<span class="${at ? 'at' : me.lvl === l ? 'target' : ''}">${LEVEL_NAMES[l]}</span>`;
    }
    this.setHTML('rs-elev', cfg.mods.level ? el : '<span>no elevator</span>');
    const tags = [
      `<span class="${ctx.fieldOriented ? 'on' : ''}">${ctx.fieldOriented ? 'FIELD-ORIENTED' : 'ROBOT-ORIENTED'}</span>`,
      `<span>CAM: ${esc(ctx.camName)}</span>`,
      `<span class="${me.flags & 16 ? 'on' : ''}">LEAVE ${me.flags & 16 ? '✓' : '·'}</span>`,
      `<span class="${me.flags & 1 ? 'on' : ''}">INTAKE</span>`,
      me.flags & 64 ? '<span class="on">ALIGN</span>' : '',
      cfg.mods.climber ? `<span class="${me.flags & 12 ? 'on' : ''}">${me.flags & 8 ? 'HUNG ✓' : me.flags & 4 ? `CLIMB ${Math.round(me.climb * 100)}%` : 'CLIMB'}</span>` : '',
      me.busy ? `<span class="on">BUSY ${Math.round(me.busy * 100)}%</span>` : '',
    ].join('');
    this.setHTML('rs-tags', tags);
  }

  drawMinimap(view, ctx) {
    const c = this.mctx;
    const W = this.minimap.width;
    const H = this.minimap.height;
    const flip = ctx.alliance === 'red'; // your alliance wall on the left... drive "up" the map
    const sx = (W - 10) / (2 * F.FIELD.halfL);
    const sy = (H - 10) / (2 * F.FIELD.halfW);
    const P = (x, y) => (flip ? [W / 2 - x * sx, H / 2 + y * sy] : [W / 2 + x * sx, H / 2 - y * sy]);
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#3d434a';
    const [ax, ay] = P(-F.FIELD.halfL, F.FIELD.halfW);
    const [bx, by] = P(F.FIELD.halfL, -F.FIELD.halfW);
    c.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
    const poly = (pts, fill, stroke) => {
      c.beginPath();
      pts.forEach(([x, y], i) => {
        const [px, py] = P(x, y);
        if (i) c.lineTo(px, py);
        else c.moveTo(px, py);
      });
      c.closePath();
      if (fill) {
        c.fillStyle = fill;
        c.fill();
      }
      if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = 1;
        c.stroke();
      }
    };
    const rect = (x0, x1, y0, y1, fill) =>
      poly(
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
        fill,
      );
    for (const a of F.ALLIANCES) {
      const s = F.sideSign(a);
      const col = a === 'red' ? 'rgba(229,56,59,' : 'rgba(47,115,238,';
      poly(F.gainsZone(a), col + '0.18)', col + '0.8)');
      poly(F.smallRackZone(a), col + '0.22)', col + '0.8)');
      poly(F.frontDeskZone(a), col + '0.3)', col + '0.8)');
      rect(s * (F.FIELD.halfL - F.BIG_RACK.depth), s * F.FIELD.halfL, F.BIG_RACK.y0, F.BIG_RACK.y1, col + '0.9)');
      const sr = F.SMALL_RACK;
      rect(s * (sr.cx - sr.len / 2), s * (sr.cx + sr.len / 2), sr.cy - sr.depth / 2, sr.cy + sr.depth / 2, col + '0.9)');
      const d = F.deskGeom(a);
      poly([d.p0, d.p1, [d.e * F.FIELD.halfL, -F.FIELD.halfW]], col + '0.9)');
      const T = F.TOWER;
      for (const f of [1, -1]) rect(s * T.rackX0, s * T.rackX1, f * T.rackY0, f * T.rackY1, '#9aa3ad');
      rect(s * T.netX0, s * (T.netX1 + 0.04), -T.netY, T.netY, '#efe6cc');
      c.strokeStyle = 'rgba(255,255,255,0.6)';
      c.beginPath();
      c.moveTo(...P(s * F.STARTING_LINE_X, -F.FIELD.halfW));
      c.lineTo(...P(s * F.STARTING_LINE_X, F.FIELD.halfW));
      c.stroke();
    }
    c.strokeStyle = 'rgba(255,255,255,0.8)';
    c.beginPath();
    c.moveTo(...P(0, -F.FIELD.halfW));
    c.lineTo(...P(0, F.FIELD.halfW));
    c.stroke();
    const COL = { barbell: '#f4f4f4', light: '#f2c81d', heavy: '#2fa64a', dumbbell: '#111' };
    for (const p of view.pieces) {
      if (p.st === 'onbar') continue;
      const [px, py] = P(p.x, p.y);
      c.fillStyle = COL[p.type] || '#fff';
      const r = p.type === 'barbell' ? 2.5 : 2;
      c.fillRect(px - r, py - r, 2 * r, 2 * r);
    }
    for (const r of view.robots.values()) {
      const info = view.rosterById.get(r.id);
      if (!info) continue;
      const cfg = getRobotConfig(info.robot, info.mods);
      const pts = boxCorners({ cx: r.x, cy: r.y, hx: cfg.length / 2, hy: cfg.width / 2, th: r.th });
      poly(pts, info.alliance === 'red' ? '#ff5457' : '#4f8dff');
      const [hx, hy] = P(r.x + Math.cos(r.th) * cfg.length * 0.5, r.y + Math.sin(r.th) * cfg.length * 0.5);
      const [cx, cy] = P(r.x, r.y);
      c.strokeStyle = r.id === ctx.you ? '#fff' : 'rgba(255,255,255,0.6)';
      c.lineWidth = r.id === ctx.you ? 2.5 : 1.5;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(hx, hy);
      c.stroke();
    }
  }
}

// ------------------------------------------------------------------ results table
export function renderResults(res) {
  const { result } = res;
  const banner = $('res-banner');
  banner.className = `res-banner ${result.winner === 'tie' ? '' : result.winner}`;
  banner.textContent = result.winner === 'tie' ? 'TIE MATCH' : `${result.winner.toUpperCase()} ALLIANCE WINS`;
  $('res-red').textContent = result.score.red.total;
  $('res-blue').textContent = result.score.blue.total;
  const rows = [];
  const row = (label, fr, fb) => rows.push(`<tr><td>${fr}</td><td>${label}</td><td>${fb}</td></tr>`);
  const A = result.breakdown.auto;
  const E = result.breakdown.end;
  const lv = (b, k) => b[k].map((n, i) => `L${i + 1}:${n}`).join(' ');
  row('AUTO · leave', A.red.leave, A.blue.leave);
  row('AUTO · BARBELLS', lv(A.red, 'barbells'), lv(A.blue, 'barbells'));
  row('AUTO · HEAVY PLATES', lv(A.red, 'heavy'), lv(A.blue, 'heavy'));
  row('AUTO · DUMBBELLS', A.red.dumbbells, A.blue.dumbbells);
  row('AUTO points', A.red.pts, A.blue.pts);
  row('END · BARBELLS', lv(E.red, 'barbells'), lv(E.blue, 'barbells'));
  row('END · LIGHT PLATES', lv(E.red, 'light'), lv(E.blue, 'light'));
  row('END · HEAVY PLATES', lv(E.red, 'heavy'), lv(E.blue, 'heavy'));
  row('END · DUMBBELLS', E.red.dumbbells, E.blue.dumbbells);
  row('END · NET climbs', E.red.climbs, E.blue.climbs);
  row('END points', E.red.pts, E.blue.pts);
  const fc = (a) => {
    const off = result.fouls.filter((f) => f.a !== a);
    return `${off.filter((f) => f.kind === 'minor').length} min · ${off.filter((f) => f.kind === 'major').length} maj · ${result.score[a].fouls}`;
  };
  row('Foul points (from opponent fouls)', fc('red'), fc('blue'));
  rows.push(`<tr class="total"><td>${result.score.red.total}</td><td>TOTAL</td><td>${result.score.blue.total}</td></tr>`);
  $('res-table').innerHTML = rows.join('');
  const rp = (a) => {
    const x = result.rp[a];
    const pill = (on, t) => `<span class="rp-pill ${on ? 'on' : ''}">${t}</span>`;
    return `<span class="rp-total" style="color:${a === 'red' ? '#ff8a8c' : '#8db5ff'}">${x.total} RP</span>${pill(x.win > 0, x.win === 3 ? 'WIN' : x.win ? 'TIE' : 'LOSS')}${pill(x.muscle, 'MUSCLE BUILDER')}${pill(x.movement, `MOVEMENT ${x.movementPts}`)}${pill(x.balanced, 'BALANCED LIFTER')}`;
  };
  $('res-rp').innerHTML = `<div>${rp('red')}</div><div>${rp('blue')}</div>`;
}
