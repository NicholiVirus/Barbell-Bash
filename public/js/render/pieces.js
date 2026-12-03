// Game elements, drawn with one InstancedMesh per part so ~200 pieces cost a handful of draw calls.
// Every piece pose is (x, y, z, yaw, pitch) in field coords with the piece's axis along local +X:
// the BARBELL's length, a PLATE's hole axis (flat on the carpet = pitch pi/2), a DUMBBELL's handle.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as F from '/shared/field.js';
import { carryPose, sleevePose, parseHeld } from '/shared/sim.js';
import { mat, COLORS } from './util.js';

const { BARBELL, PLATE, DUMBBELL, IN } = F;
const HALF = BARBELL.length / 2;

const alongX = (g) => g.rotateZ(-Math.PI / 2); // cylinder axis Y -> X
function ring(rOut, rIn, thick, seg) {
  const pts = [new THREE.Vector2(rIn, -thick / 2), new THREE.Vector2(rOut, -thick / 2), new THREE.Vector2(rOut, thick / 2), new THREE.Vector2(rIn, thick / 2), new THREE.Vector2(rIn, -thick / 2)];
  return alongX(new THREE.LatheGeometry(pts, seg));
}

let G = null;
function parts() {
  if (G) return G;
  const shaft = alongX(new THREE.CylinderGeometry(0.75 * IN, 0.75 * IN, BARBELL.length - 2 * BARBELL.sleeve, 12));
  const ends = [];
  for (const sx of [1, -1]) {
    const sl = alongX(new THREE.CylinderGeometry(BARBELL.r, BARBELL.r, BARBELL.sleeve, 14));
    sl.translate(sx * (HALF - BARBELL.sleeve / 2), 0, 0);
    const collar = alongX(new THREE.CylinderGeometry(BARBELL.r + 0.6 * IN, BARBELL.r + 0.6 * IN, 0.75 * IN, 16));
    collar.translate(sx * (HALF - BARBELL.sleeve - 0.375 * IN), 0, 0);
    ends.push(sl, collar);
  }
  const headT = (DUMBBELL.length - 5 * IN) / 2;
  const db = [alongX(new THREE.CylinderGeometry(0.6 * IN, 0.6 * IN, 5 * IN, 10))];
  for (const sx of [1, -1]) {
    const h = alongX(new THREE.CylinderGeometry(DUMBBELL.head / 2, DUMBBELL.head / 2, headT, 6));
    h.translate(sx * (2.5 * IN + headT / 2), 0, 0);
    db.push(h);
  }
  G = {
    shaft,
    ends: mergeGeometries(ends),
    light: ring(PLATE.light.r, PLATE.hole, PLATE.thick, 32),
    heavy: ring(PLATE.heavy.r, PLATE.hole, PLATE.thick, 36),
    dumbbell: mergeGeometries(db.map((g) => g.toNonIndexed())),
  };
  return G;
}

const CAP = { shaft: 24, ends: 24, light: 2 * F.LIGHT_PLATES_PER_DESK + 4, heavy: 2 * F.HEAVY_PLATES_PER_RACK + 4, dumbbell: 2 * F.DUMBBELLS_PER_RACK + 4 };

export class PieceLayer {
  constructor(scene) {
    const g = parts();
    const make = (geo, material, cap) => {
      const m = new THREE.InstancedMesh(geo, material, cap);
      m.count = 0;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
      return m;
    };
    this.meshes = {
      shaft: make(g.shaft, mat(COLORS.pvc, { roughness: 0.45 }), CAP.shaft),
      ends: make(g.ends, mat(0x8f969e, { roughness: 0.4, metalness: 0.3 }), CAP.ends),
      light: make(g.light, mat(COLORS.light, { roughness: 0.55 }), CAP.light),
      heavy: make(g.heavy, mat(COLORS.heavy, { roughness: 0.55 }), CAP.heavy),
      dumbbell: make(g.dumbbell, mat(COLORS.dumbbell, { roughness: 0.5, metalness: 0.2 }), CAP.dumbbell),
    };
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler(0, 0, 0, 'YZX');
    this.p = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
  }

  put(kind, pose) {
    const m = this.meshes[kind];
    if (m.count >= m.instanceMatrix.count) return;
    this.e.set(0, pose.yaw, pose.pitch);
    this.q.setFromEuler(this.e);
    this.p.set(pose.x, pose.z, -pose.y);
    this.m4.compose(this.p, this.q, this.one);
    m.setMatrixAt(m.count++, this.m4);
  }

  // pieces: [{type, x, y, z, yaw, pitch}] from the snapshot; robots: Map of robot states (+ cfg) for held pieces
  update(pieces, robots, cfgs) {
    for (const m of Object.values(this.meshes)) m.count = 0;
    for (const p of pieces) this.piece(p.type, p);
    for (const r of robots.values()) {
      const cfg = cfgs.get(r.id);
      if (!cfg || !r.held) continue;
      const h = parseHeld(r.held);
      const rr = { x: r.x, y: r.y, th: r.th, elev: r.elev, climb: r.climb, cfg };
      if (h.bar) {
        const bp = carryPose(rr, 'bar');
        this.piece('barbell', bp);
        h.bar.forEach((types, e) => types.forEach((t, k) => this.piece(t, sleevePose(bp, e, k))));
      }
      if (h.plate) this.piece(h.plate, carryPose(rr, 'plate'));
      if (h.db) this.piece('dumbbell', carryPose(rr, 'db'));
    }
    for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true;
  }

  piece(type, pose) {
    if (type === 'barbell') {
      this.put('shaft', pose);
      this.put('ends', pose);
    } else this.put(type, pose);
  }

  clear() {
    for (const m of Object.values(this.meshes)) m.count = 0;
  }
}
