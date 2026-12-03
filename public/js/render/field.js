// Static field: carpet with tape lines and zones, guardrails, alliance walls, BIG RACKS, SMALL RACKS,
// FRONT DESKS, DUMBBELL RACKS and the GAINS TOWER (truss, NET GAINS, hook racks). All from shared/field.js.

import * as THREE from 'three';
import * as F from '/shared/field.js';
import { V, COLORS, mat, aluMat, fbox, fbar, signMesh } from './util.js';

const { FIELD, TOWER, BIG_RACK, SMALL_RACK, DUMBBELL_RACK, IN } = F;

function carpetTexture() {
  const W = 2048;
  const H = Math.round((W * FIELD.halfW) / FIELD.halfL);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const P = (x, y) => [((x + FIELD.halfL) / (2 * FIELD.halfL)) * W, ((FIELD.halfW - y) / (2 * FIELD.halfW)) * H];
  const S = W / (2 * FIELD.halfL); // px per meter
  g.fillStyle = '#4e545b';
  g.fillRect(0, 0, W, H);
  // carpet nap stripes
  g.fillStyle = 'rgba(255,255,255,0.025)';
  for (let x = 0; x < W; x += 64) g.fillRect(x, 0, 32, H);
  const poly = (pts, fill, stroke, lw = 0.05) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y))));
    g.closePath();
    if (fill) {
      g.fillStyle = fill;
      g.fill();
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = lw * S;
      g.stroke();
    }
  };
  const line = (x0, y0, x1, y1, color, lw = 0.05) => {
    g.strokeStyle = color;
    g.lineWidth = lw * S;
    g.beginPath();
    g.moveTo(...P(x0, y0));
    g.lineTo(...P(x1, y1));
    g.stroke();
  };
  for (const a of F.ALLIANCES) {
    const s = F.sideSign(a);
    const col = a === 'red' ? '216,51,58' : '43,99,217';
    // protected zones (contact with a robot in its own zone is a FOUL)
    poly(F.gainsZone(a), `rgba(${col},0.13)`, `rgba(${col},0.9)`);
    poly(F.smallRackZone(a), `rgba(${col},0.18)`, `rgba(${col},0.9)`);
    poly(F.frontDeskZone(a), `rgba(${col},0.22)`, `rgba(${col},0.9)`);
    // STARTING LINE
    line(s * F.STARTING_LINE_X, -FIELD.halfW, s * F.STARTING_LINE_X, FIELD.halfW, '#f4f4f4', F.LINE_W * 1.5);
    // alliance wall area tint
    poly(
      [
        [s * (FIELD.halfL - 0.02), -FIELD.halfW],
        [s * (FIELD.halfL - 0.02), FIELD.halfW],
        [s * (FIELD.halfL - 0.12), FIELD.halfW],
        [s * (FIELD.halfL - 0.12), -FIELD.halfW],
      ],
      `rgba(${col},0.8)`,
    );
  }
  // CENTERLINE
  line(0, -FIELD.halfW, 0, FIELD.halfW, '#f4f4f4', 0.05);
  for (const side of [1, -1]) poly(F.dumbbellZone(side), 'rgba(255,255,255,0.05)', 'rgba(255,255,255,0.55)', 0.03);
  // zone labels
  const font = (m) => `bold ${Math.round(m * S)}px "Barlow Condensed", Arial Narrow, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(255,255,255,0.35)';
  for (const a of F.ALLIANCES) {
    const s = F.sideSign(a);
    // each label stays inside its own zone (the two GAINS TOWER ZONES meet at the centerline)
    g.font = font(0.26);
    g.fillText('GAINS TOWER ZONE', ...P(s * 1.55, -1.68));
    g.font = font(0.22);
    g.fillText('SMALL RACK ZONE', ...P(s * 2.9, -3.55));
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Cargo-net texture for the NET GAINS.
function netTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = '#efe6cc';
  g.lineWidth = 7;
  for (let i = -256; i <= 512; i += 42) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 256, 256);
    g.stroke();
    g.beginPath();
    g.moveTo(i, 256);
    g.lineTo(i + 256, 0);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 5);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildField() {
  const root = new THREE.Group();
  const alu = aluMat();
  const steel = mat(COLORS.steel, { metalness: 0.5, roughness: 0.4 });

  // carpet
  const carpet = new THREE.Mesh(new THREE.PlaneGeometry(2 * FIELD.halfL, 2 * FIELD.halfW), new THREE.MeshStandardMaterial({ map: carpetTexture(), roughness: 0.95 }));
  carpet.rotation.x = -Math.PI / 2;
  carpet.receiveShadow = true;
  root.add(carpet);
  // arena floor around it
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), mat(0x23272e, { roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.01;
  floor.receiveShadow = true;
  root.add(floor);

  // guardrails (scoring-table side and far side) and alliance walls
  const poly = new THREE.MeshStandardMaterial({ color: 0xcfe3ff, transparent: true, opacity: 0.16, roughness: 0.1, depthWrite: false });
  for (const sy of [1, -1]) {
    const y = sy * (FIELD.halfW + 0.02);
    root.add(fbox(-FIELD.halfL, FIELD.halfL, y - 0.02, y + 0.02, 0, 0.5, poly, { cast: false }));
    root.add(fbox(-FIELD.halfL, FIELD.halfL, y - 0.03, y + 0.03, 0.48, 0.53, alu));
    root.add(fbox(-FIELD.halfL, FIELD.halfL, y - 0.03, y + 0.03, 0, 0.06, alu));
  }
  for (const a of F.ALLIANCES) {
    const s = F.sideSign(a);
    const x = s * (FIELD.halfL + 0.04);
    root.add(fbox(x - 0.04, x + 0.04, -FIELD.halfW, FIELD.halfW, 0, 0.95, mat(a === 'red' ? COLORS.redDark : COLORS.blueDark, { roughness: 0.7 })));
    root.add(fbox(x - 0.02, x + 0.02, -FIELD.halfW, FIELD.halfW, 0.95, 1.98, poly, { cast: false }));
    root.add(fbox(x - 0.05, x + 0.05, -FIELD.halfW, FIELD.halfW, 1.95, 2.02, alu));
    // driver station shelves
    for (const y of F.DRIVER_STATION_Y) {
      const st = fbox(x + s * 0.05, x + s * 0.45, y - 0.7, y + 0.7, 0.95, 1.0, mat(0x30353d));
      root.add(st);
    }
  }

  for (const a of F.ALLIANCES) buildAllianceSide(root, a, { alu, steel });
  buildTower(root, { alu, steel });
  for (const side of [1, -1]) {
    // DUMBBELL RACK tray (neutral)
    const r = DUMBBELL_RACK;
    const x0 = side * r.x0;
    const x1 = side * r.x1;
    root.add(fbox(x0, x1, r.y0, FIELD.halfW, 0, 0.012, mat(0x5a606a, { roughness: 0.8 }), { cast: false }));
    for (const [ya, yb] of [
      [r.y0, r.y0 + 0.03],
      [FIELD.halfW - 0.03, FIELD.halfW],
    ])
      root.add(fbox(x0, x1, ya, yb, 0, 0.05, mat(0x8a909a)));
    for (const x of [x0, x1]) root.add(fbox(x - 0.015, x + 0.015, r.y0, FIELD.halfW, 0, 0.05, mat(0x8a909a)));
  }
  return root;
}

function buildAllianceSide(root, a, { alu, steel }) {
  const s = F.sideSign(a);
  const team = mat(a === 'red' ? COLORS.red : COLORS.blue, { roughness: 0.55 });
  const teamDark = mat(a === 'red' ? COLORS.redDark : COLORS.blueDark, { roughness: 0.6 });
  const wood = mat(COLORS.wood, { roughness: 0.8 });

  // BIG RACK against the alliance wall: HEAVY PLATES stand on top, DUMBBELL slots along the front lip
  const bx0 = s * (FIELD.halfL - BIG_RACK.depth);
  const bx1 = s * FIELD.halfL;
  root.add(fbox(bx0, bx1, BIG_RACK.y0, BIG_RACK.y1, 0, BIG_RACK.height - 0.02, wood));
  root.add(fbox(bx0, bx1, BIG_RACK.y0, BIG_RACK.y1, BIG_RACK.height - 0.02, BIG_RACK.height, teamDark));
  root.add(fbox(bx0 - s * 0.01, bx0 + s * 0.02, BIG_RACK.y0, BIG_RACK.y1, 0.05, 0.12, team, { cast: false }));
  const lip = s * (FIELD.halfL - BIG_RACK.depth + 0.1);
  for (let i = 0; i <= BIG_RACK.slots; i++) {
    const y = BIG_RACK.y0 + ((BIG_RACK.y1 - BIG_RACK.y0) / BIG_RACK.slots) * i;
    root.add(fbox(lip - 0.09, lip + 0.09, y - 0.008, y + 0.008, BIG_RACK.height, BIG_RACK.height + 0.07, steel, { cast: false }));
  }
  // plate stand rail
  const px = s * (FIELD.halfL - BIG_RACK.depth * 0.55);
  root.add(fbox(px - 0.03, px + 0.03, BIG_RACK.y0 + 0.05, BIG_RACK.y1 - 0.05, BIG_RACK.height, BIG_RACK.height + 0.05, steel));
  const label = signMesh('BIG RACK', 1.6, 0.25, { bg: a === 'red' ? '#7d1a1f' : '#15347a' });
  label.position.copy(V(bx0 - s * 0.005, (BIG_RACK.y0 + BIG_RACK.y1) / 2, 0.3));
  label.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
  root.add(label);

  // SMALL RACK on the scoring-table guardrail: 8 upright holders
  const sr = SMALL_RACK;
  root.add(fbox(s * (sr.cx - sr.len / 2), s * (sr.cx + sr.len / 2), sr.cy - sr.depth / 2, sr.cy + sr.depth / 2, 0, 0.08, teamDark));
  root.add(fbox(s * (sr.cx - sr.len / 2), s * (sr.cx + sr.len / 2), sr.cy - sr.depth / 2, sr.cy - sr.depth / 2 + 0.03, 0.08, sr.holderZ, alu));
  for (let i = 0; i < sr.holders; i++) {
    const h = F.smallRackHolder(a, i);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(1.7 * IN, 1.7 * IN, sr.holderZ, 14, 1, true), mat(0x2a2f36, { side: THREE.DoubleSide }));
    tube.position.copy(V(h.x, h.y, sr.holderZ / 2));
    tube.castShadow = true;
    root.add(tube);
  }

  // FRONT DESK (in the corner across the field): angled wall with the LIGHT PLATE chute
  const d = F.deskGeom(a);
  const ang = Math.atan2(d.p1[1] - d.p0[1], d.p1[0] - d.p0[0]);
  const desk = new THREE.Group();
  const deskBody = new THREE.Mesh(new THREE.BoxGeometry(d.len, 1.95, 0.5), teamDark);
  deskBody.position.set(0, 0.975, -0.25);
  deskBody.castShadow = true;
  deskBody.receiveShadow = true;
  desk.add(deskBody);
  const face = new THREE.Mesh(new THREE.BoxGeometry(d.len, 0.12, 0.04), team);
  face.position.set(0, 0.12, 0.02);
  desk.add(face);
  const chute = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.5), mat(0x15181d));
  chute.position.set(0, F.DESK.mouthZ, 0.0);
  chute.rotation.x = 0.25;
  desk.add(chute);
  const sign = signMesh('FRONT DESK', 1.3, 0.26, { bg: a === 'red' ? '#d8333a' : '#2b63d9' });
  sign.position.set(0, 1.45, 0.012);
  desk.add(sign);
  // local +z = into the field (n), local +x along the desk face
  desk.position.copy(V(d.mid[0], d.mid[1], 0));
  desk.rotation.y = ang;
  // make sure local +z points along n
  const nz = new THREE.Vector3(0, 0, 1).applyEuler(desk.rotation);
  if (nz.x * d.n[0] + -nz.z * d.n[1] < 0) desk.rotation.y += Math.PI;
  root.add(desk);
}

function buildTower(root, { alu, steel }) {
  const T = TOWER;
  const truss = mat(0x9aa3ad, { metalness: 0.6, roughness: 0.35 });
  // truss across the CENTERLINE on four legs
  for (const f of [1, -1]) {
    const y0 = f * T.legY0;
    const y1 = f * T.legY1;
    root.add(fbox(-T.legX1, T.legX1, y0, y1, T.trussZ0, T.trussZ1, truss));
    for (const s of [1, -1]) root.add(fbox(s * T.legX0, s * T.legX1, y0, y1, 0, T.trussZ0, truss));
  }
  for (const s of [1, -1]) root.add(fbox(s * T.legX0, s * T.legX1, -T.legY1, T.legY1, T.trussZ0, T.trussZ1, truss));
  // truss lattice diagonals along the top beams
  for (const f of [1, -1])
    for (let x = -T.legX0; x < T.legX0 - 0.3; x += 0.5) root.add(fbar([x, f * (T.legY0 + T.legY1) * 0.5, T.trussZ0 - 0.02], [x + 0.5, f * (T.legY0 + T.legY1) * 0.5, T.trussZ1 + 0.02], 0.03, steel));
  const top = signMesh('GAINS TOWER', 1.8, 0.28, { bg: '#1d2128', color: '#ffd84a' });
  for (const f of [1, -1]) {
    const m = top.clone();
    m.position.copy(V(0, f * (T.legY1 + 0.005), (T.trussZ0 + T.trussZ1) / 2));
    m.rotation.y = f > 0 ? Math.PI : 0; // face outward so the text reads correctly from each side
    root.add(m);
  }

  for (const a of F.ALLIANCES) {
    const s = F.sideSign(a);
    const team = mat(a === 'red' ? COLORS.red : COLORS.blue, { roughness: 0.5 });
    // NET GAINS hanging from the truss at this alliance's end
    const net = new THREE.Mesh(
      new THREE.PlaneGeometry(2 * T.netY, T.trussZ0 - T.netZ0),
      new THREE.MeshStandardMaterial({ map: netTexture(), transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.9 }),
    );
    net.position.copy(V(s * (T.netX0 + T.netX1) * 0.5, 0, (T.netZ0 + T.trussZ0) / 2));
    net.rotation.y = Math.PI / 2;
    net.castShadow = true;
    root.add(net);
    root.add(fbox(s * T.netX0, s * T.netX1, -T.netY, T.netY, T.netZ0 - 0.04, T.netZ0, team));
    // the two rack faces: an A-frame upright on each side of the BARBELL, hooks at L1..L4
    for (const f of [1, -1]) {
      for (const dx of [-T.uprightDX, T.uprightDX]) {
        const x = s * (T.rackCX + dx);
        const post = f * T.postY;
        root.add(fbox(x - 0.025, x + 0.025, post - 0.025, post + 0.025, 0, T.levelZ[3] + 0.18, alu));
        root.add(fbar([x, f * T.rackY0, 0.02], [x, post, 1.55], 0.04, alu));
        root.add(fbox(x - 0.03, x + 0.03, f * T.rackY0, f * T.rackY1, 0, 0.04, steel));
        for (let l = 0; l < 4; l++) {
          const z = T.levelZ[l] - F.BARBELL.r - 0.012;
          root.add(fbox(x - 0.02, x + 0.02, Math.min(post, f * (T.hookY + 0.07)), Math.max(post, f * (T.hookY + 0.07)), z - 0.012, z, team, { cast: false }));
          root.add(fbox(x - 0.02, x + 0.02, f * (T.hookY + 0.055), f * (T.hookY + 0.075), z, z + 0.05, team, { cast: false }));
        }
      }
      // level numbers on the outside upright
      for (let l = 0; l < 4; l++) {
        const tag = signMesh(`L${l + 1}`, 0.16, 0.1, { bg: '#111', color: '#ffd84a' });
        tag.position.copy(V(s * (T.rackCX + T.uprightDX + 0.03), f * T.postY, T.levelZ[l] + 0.07));
        tag.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
        root.add(tag);
      }
    }
  }
}
