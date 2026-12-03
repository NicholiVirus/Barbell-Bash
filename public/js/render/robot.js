// Procedural robot: swerve base with bumpers, plus the mechanisms it has (elevator + carriage,
// PLATE gripper, DUMBBELL hopper, NET climber hooks, intake roller). Held pieces are drawn by
// PieceLayer at the same carry poses the sim uses.

import * as THREE from 'three';
import { IN } from '/shared/field.js';
import { mat, aluMat, labelSprite, allianceColor } from './util.js';

const BUMPER_T = 3.5 * IN;
const BUMPER_Z0 = 0.025;
const BUMPER_H = 0.13;

const box = (w, h, d, material) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};

export class RobotView {
  constructor(info, cfg) {
    this.info = info;
    this.cfg = cfg;
    this.group = new THREE.Group();
    this.wheels = [];
    this.wheelSpin = 0;
    this.rollerSpin = 0;
    const md = cfg.mods;
    const L = cfg.length;
    const W = cfg.width;
    const fl = L - 2 * BUMPER_T; // frame
    const fw = W - 2 * BUMPER_T;
    const hl = L / 2;
    const alu = aluMat();
    const dark = mat(0x22262c, { roughness: 0.7 });
    const team = mat(allianceColor(info.alliance), { roughness: 0.55 });
    const accent = mat(info.alliance === 'red' ? 0xffb3b5 : 0xb9d0ff, { roughness: 0.5 });

    // three.js local frame: +X = robot forward, +Y = up, -Z = robot left
    const body = new THREE.Group();
    this.body = body;
    this.group.add(body);
    // bumpers
    const bz = BUMPER_Z0 + BUMPER_H / 2;
    for (const sx of [1, -1]) {
      const b = box(BUMPER_T, BUMPER_H, W, team);
      b.position.set((sx * (L - BUMPER_T)) / 2, bz, 0);
      body.add(b);
      const c = box(fl, BUMPER_H, BUMPER_T, team);
      c.position.set(0, bz, (sx * (W - BUMPER_T)) / 2);
      body.add(c);
    }
    // frame + belly pan
    const pan = box(fl, 0.02, fw, dark);
    pan.position.y = 0.06;
    body.add(pan);
    for (const sz of [1, -1]) {
      const rail = box(fl, 0.05, 0.05, alu);
      rail.position.set(0, 0.1, (sz * (fw - 0.05)) / 2);
      body.add(rail);
    }
    for (const sx of [1, -1]) {
      const rail = box(0.05, 0.05, fw, alu);
      rail.position.set((sx * (fl - 0.05)) / 2, 0.1, 0);
      body.add(rail);
    }
    // swerve modules
    const wheelGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.04, 16);
    wheelGeo.rotateX(Math.PI / 2);
    for (const sx of [1, -1])
      for (const sz of [1, -1]) {
        const mod = new THREE.Group();
        mod.position.set(sx * (fl / 2 - 0.09), 0.05, sz * (fw / 2 - 0.09));
        const housing = box(0.11, 0.07, 0.11, alu);
        housing.position.y = 0.07;
        mod.add(housing);
        const wheel = new THREE.Mesh(wheelGeo, mat(0x15171b, { roughness: 0.9 }));
        wheel.castShadow = true;
        mod.add(wheel);
        this.wheels.push(wheel);
        body.add(mod);
      }
    // battery + electronics
    const batt = box(0.18, 0.17, 0.08, dark);
    batt.position.set(-fl / 2 + 0.2, 0.2, 0);
    body.add(batt);
    const rio = box(0.15, 0.03, 0.1, mat(0xe8e8e8));
    rio.position.set(-0.05, 0.13, fw / 4);
    body.add(rio);

    // intake roller across the front
    if (md.barbell || md.plate || md.dumbbell) {
      const rg = new THREE.CylinderGeometry(0.035, 0.035, fw - 0.08, 12);
      rg.rotateX(Math.PI / 2);
      this.roller = new THREE.Mesh(rg, mat(0x3c8f5a, { roughness: 0.7 }));
      this.roller.position.set(fl / 2 + 0.02, 0.14, 0);
      body.add(this.roller);
      for (const sz of [1, -1]) {
        const arm = box(0.16, 0.03, 0.02, alu);
        arm.position.set(fl / 2 - 0.05, 0.14, (sz * (fw - 0.06)) / 2);
        body.add(arm);
      }
    }

    // elevator: fixed stage at the front + an inner stage and carriage that ride up to the hook levels
    if (md.level > 0) {
      const ex = hl - 0.16;
      const railH = 1.0;
      for (const sz of [1, -1]) {
        const rail = box(0.05, railH, 0.04, alu);
        rail.position.set(ex, 0.12 + railH / 2, (sz * (fw - 0.16)) / 2);
        body.add(rail);
      }
      const cross = box(0.05, 0.04, fw - 0.14, alu);
      cross.position.set(ex, 0.12 + railH, 0);
      body.add(cross);
      this.stage2 = new THREE.Group();
      for (const sz of [1, -1]) {
        const r2 = box(0.04, railH, 0.035, mat(0xd0d5db, { metalness: 0.6, roughness: 0.3 }));
        r2.position.set(0, railH / 2, (sz * (fw - 0.26)) / 2);
        this.stage2.add(r2);
      }
      this.stage2.position.set(ex + 0.045, 0.14, 0);
      body.add(this.stage2);
      this.carriage = new THREE.Group();
      const plate = box(0.04, 0.16, fw - 0.3, accent);
      this.carriage.add(plate);
      // BARBELL forks reaching to the bumper face
      for (const sz of [0.35, -0.35]) {
        const fork = box(0.2, 0.025, 0.03, alu);
        fork.position.set(0.1, -0.06, sz * (fw - 0.3));
        this.carriage.add(fork);
      }
      if (md.plate) {
        // PLATE gripper pads behind the BARBELL
        for (const sz of [1, -1]) {
          const pad = box(0.06, 0.12, 0.02, mat(0xf2c81d));
          pad.position.set(-0.1, 0.06, sz * 0.16);
          this.carriage.add(pad);
        }
      }
      body.add(this.carriage);
      this.carriageX = ex + 0.06;
    }

    // DUMBBELL hopper at the back
    if (md.dumbbell) {
      const hx = -hl * 0.35;
      const hopper = new THREE.Group();
      const m = mat(0x2d3138, { roughness: 0.6, transparent: true, opacity: 0.85 });
      const b = box(0.32, 0.02, 0.34, m);
      b.position.y = 0.3;
      hopper.add(b);
      for (const sx of [1, -1]) {
        const w = box(0.02, 0.2, 0.34, m);
        w.position.set((sx * 0.16) / 1, 0.4, 0);
        hopper.add(w);
        const s = box(0.32, 0.2, 0.02, m);
        s.position.set(0, 0.4, sx * 0.17);
        hopper.add(s);
      }
      hopper.position.x = hx;
      body.add(hopper);
    }

    // NET climber: two hooked arms near the front corners
    if (md.climber) {
      this.climber = new THREE.Group();
      for (const sz of [1, -1]) {
        const arm = box(0.04, 0.75, 0.04, mat(0x777e88, { metalness: 0.5 }));
        arm.position.set(0, 0.375, 0);
        const hook = box(0.14, 0.04, 0.04, mat(0xffd84a));
        hook.position.set(0.06, 0.75, 0);
        const g = new THREE.Group();
        g.add(arm, hook);
        g.position.set(hl - 0.3, 0.12, (sz * (fw - 0.06)) / 2);
        this.climber.add(g);
      }
      body.add(this.climber);
    }

    // name tag
    this.label = labelSprite(`${info.team || ''} ${info.name || ''}`.trim(), info.alliance === 'red' ? '#ffb3b5' : '#b9d0ff', 1.1);
    this.label.position.y = 2.35;
    this.group.add(this.label);
    // alliance light
    const light = box(0.08, 0.04, 0.08, new THREE.MeshStandardMaterial({ color: allianceColor(info.alliance), emissive: allianceColor(info.alliance), emissiveIntensity: 0.8 }));
    light.position.set(-hl + 0.25, 0.32, 0);
    body.add(light);
  }

  // st: interpolated robot state from the session view
  update(st, dt) {
    const lift = (st.climb || 0) * 0.4;
    this.group.position.set(st.x, lift, -st.y);
    this.group.rotation.y = st.th;
    const speed = Math.hypot(st.vx || 0, st.vy || 0);
    this.wheelSpin += (speed / 0.05) * dt;
    for (const w of this.wheels) w.rotation.z = -this.wheelSpin;
    if (this.roller) {
      if (st.flags & 1) this.rollerSpin += dt * 25;
      this.roller.rotation.z = this.rollerSpin;
    }
    if (this.carriage) {
      const z = Math.max(st.elev, 0.3);
      this.carriage.position.set(this.carriageX, z - 0.03, 0);
      // inner stage follows halfway (cascade)
      this.stage2.position.y = 0.14 + Math.max(0, z - 0.95) * 0.95;
    }
    if (this.climber) {
      const c = st.climb || 0;
      const hung = st.flags & 8;
      this.climber.position.y = (hung ? 1 : c) * 0.35; // arms reach up onto the NET
    }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material?.map) o.material.map.dispose();
    });
  }
}
