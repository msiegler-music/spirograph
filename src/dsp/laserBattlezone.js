/**
 * Authentic 1980 Vector Laser BATTLEZONE Engine (`battlezone.html`).
 *
 * Configurable complexity controls for galvo laser tuning:
 *  - horizonSamples: 6..40 mountain horizon vertices
 *  - mountainScale:  0.2..2.0 peak elevation
 *  - obstacleCount:  0..18 3D wireframe pyramids, cubes & obelisks
 *  - gridLines:      0..6 scrolling 3D perspective ground grid lines
 *  - full3dWire:     toggle full 3D back-face/edge wireframes vs minimal galvo silhouettes
 *  - showReticle:    toggle center target-lock brackets
 *  - exploreOnly:    peaceful free-roam mode (no enemy tanks)
 */

const ALL_OBSTACLES = [
  { x: 10, z: 14, kind: 'pyramid', r: 1.8 },
  { x: -12, z: 18, kind: 'cube', r: 1.6 },
  { x: 18, z: -10, kind: 'cube', r: 1.7 },
  { x: -16, z: -14, kind: 'pyramid', r: 2.0 },
  { x: 0, z: 26, kind: 'pyramid', r: 2.1 },
  { x: -24, z: 4, kind: 'cube', r: 1.6 },
  { x: 24, z: 16, kind: 'obelisk', r: 1.2 },
  { x: -8, z: -26, kind: 'pyramid', r: 2.2 },
  { x: 14, z: 30, kind: 'cube', r: 1.8 },
  { x: -28, z: 24, kind: 'pyramid', r: 2.4 },
  { x: 30, z: -22, kind: 'obelisk', r: 1.3 },
  { x: -4, z: 12, kind: 'obelisk', r: 1.1 },
  { x: 28, z: 4, kind: 'pyramid', r: 1.9 },
  { x: -22, z: -28, kind: 'cube', r: 1.9 },
  { x: 8, z: -22, kind: 'obelisk', r: 1.2 },
  { x: -34, z: -8, kind: 'pyramid', r: 2.3 },
  { x: 34, z: 28, kind: 'cube', r: 2.0 },
  { x: 0, z: -34, kind: 'pyramid', r: 2.5 },
];

export class LaserBattlezoneEngine {
  constructor() {
    this.maxVerts = 1024;
    this.xs = new Float32Array(this.maxVerts);
    this.ys = new Float32Array(this.maxVerts);
    this.vertCount = 0;

    // Complexity & visual tuning parameters
    this.horizonSamples = 20;
    this.mountainScale = 1.0;
    this.obstacleCount = 8;
    this.gridLines = 2;
    this.viewRange = 40;
    this.full3dWire = true;
    this.showReticle = true;
    this.exploreOnly = true;

    this.horizonCount = 24;
    this.horizonH = new Float32Array([
      0.10, 0.18, 0.12, 0.28, 0.34, 0.20, 0.11, 0.15,
      0.22, 0.14, 0.09, 0.16, 0.26, 0.18, 0.10, 0.14,
      0.20, 0.12, 0.08, 0.17, 0.24, 0.15, 0.11, 0.13,
    ]);

    this.obstacles = ALL_OBSTACLES.slice(0, this.obstacleCount);
    this.reset();
  }

  setComplexity(opts) {
    if (opts.horizonSamples !== undefined) this.horizonSamples = Math.max(6, Math.min(40, opts.horizonSamples | 0));
    if (opts.mountainScale !== undefined) this.mountainScale = Math.max(0.2, Math.min(2.0, opts.mountainScale));
    if (opts.obstacleCount !== undefined) {
      this.obstacleCount = Math.max(0, Math.min(ALL_OBSTACLES.length, opts.obstacleCount | 0));
      this.obstacles = ALL_OBSTACLES.slice(0, this.obstacleCount);
    }
    if (opts.gridLines !== undefined) this.gridLines = Math.max(0, Math.min(6, opts.gridLines | 0));
    if (opts.viewRange !== undefined) this.viewRange = Math.max(10, Math.min(80, opts.viewRange));
    if (opts.full3dWire !== undefined) this.full3dWire = Boolean(opts.full3dWire);
    if (opts.showReticle !== undefined) this.showReticle = Boolean(opts.showReticle);
  }

  setExploreOnly(enabled) {
    this.exploreOnly = Boolean(enabled);
    if (this.exploreOnly) {
      this.enemies = [];
      this.shells = this.shells.filter((s) => s.fromPlayer);
    } else if (this.enemies.length === 0) {
      this._spawnWave(Math.min(5, 1 + this.wave));
    }
  }

  reset() {
    this.px = 0;
    this.pz = 0;
    this.angle = 0;
    this.score = 0;
    this.lives = 3;
    this.wave = 1;
    this.fireCooldown = 0;
    this.targetLocked = false;
    this.explosions = [];
    this.shells = [];
    this.enemies = [];
    if (!this.exploreOnly) {
      this._spawnWave(2);
    }
  }

  _spawnWave(count) {
    this.enemies = [];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + 0.6;
      const dist = 16 + i * 5;
      this.enemies.push({
        x: this.px + Math.sin(ang) * dist,
        z: this.pz + Math.cos(ang) * dist,
        angle: ang + Math.PI,
        alive: true,
        fireTimer: 2.2 + i * 1.1,
      });
    }
  }

  shoot() {
    if (this.fireCooldown > 0 || this.lives <= 0) return false;
    this.fireCooldown = 0.45;
    this.shells.push({
      x: this.px + Math.sin(this.angle) * 1.2,
      z: this.pz + Math.cos(this.angle) * 1.2,
      vx: Math.sin(this.angle) * 26,
      vz: Math.cos(this.angle) * 26,
      fromPlayer: true,
      life: 2.2,
    });
    return true;
  }

  step(keys, dt) {
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);

    if (this.lives > 0) {
      const turnSpeed = 1.65;
      const driveSpeed = 8.5;
      if (keys.left) this.angle -= turnSpeed * dt;
      if (keys.right) this.angle += turnSpeed * dt;

      let fwd = 0;
      if (keys.forward) fwd += 1;
      if (keys.backward) fwd -= 0.7;
      if (fwd !== 0) {
        const nx = this.px + Math.sin(this.angle) * fwd * driveSpeed * dt;
        const nz = this.pz + Math.cos(this.angle) * fwd * driveSpeed * dt;
        let blocked = false;
        for (let i = 0; i < this.obstacles.length; i++) {
          const ob = this.obstacles[i];
          if (Math.hypot(nx - ob.x, nz - ob.z) < ob.r + 1.1) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          this.px = Math.max(-44, Math.min(44, nx));
          this.pz = Math.max(-44, Math.min(44, nz));
        }
      }

      if (!this.exploreOnly) {
        let aliveCount = 0;
        for (let i = 0; i < this.enemies.length; i++) {
          const e = this.enemies[i];
          if (!e.alive) continue;
          aliveCount += 1;
          const dx = this.px - e.x;
          const dz = this.pz - e.z;
          const dist = Math.hypot(dx, dz);
          const desiredAng = Math.atan2(dx, dz);
          let diff = desiredAng - e.angle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          e.angle += Math.max(-1.1 * dt, Math.min(1.1 * dt, diff));

          if (dist > 11) {
            e.x += Math.sin(e.angle) * 3.0 * dt;
            e.z += Math.cos(e.angle) * 3.0 * dt;
          }
          e.fireTimer -= dt;
          if (e.fireTimer <= 0 && dist < 34 && Math.abs(diff) < 0.35) {
            e.fireTimer = 3.2;
            this.shells.push({
              x: e.x + Math.sin(e.angle) * 1.4,
              z: e.z + Math.cos(e.angle) * 1.4,
              vx: Math.sin(e.angle) * 16,
              vz: Math.cos(e.angle) * 16,
              fromPlayer: false,
              life: 2.5,
            });
          }
        }
        if (aliveCount === 0) {
          this.wave += 1;
          this._spawnWave(Math.min(5, 1 + this.wave));
        }
      }
    }

    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      s.life -= dt;
      let hit = s.life <= 0;

      for (let j = 0; !hit && j < this.obstacles.length; j++) {
        const ob = this.obstacles[j];
        if (Math.hypot(s.x - ob.x, s.z - ob.z) < ob.r) hit = true;
      }

      if (!hit && s.fromPlayer) {
        for (let j = 0; j < this.enemies.length; j++) {
          const e = this.enemies[j];
          if (e.alive && Math.hypot(s.x - e.x, s.z - e.z) < 1.8) {
            e.alive = false;
            this.score += 1000;
            this.explosions.push({ x: e.x, z: e.z, t: 0.45 });
            hit = true;
            break;
          }
        }
      } else if (!hit && !s.fromPlayer && this.lives > 0) {
        if (Math.hypot(s.x - this.px, s.z - this.pz) < 1.3) {
          this.lives = Math.max(0, this.lives - 1);
          this.explosions.push({ x: this.px + Math.sin(this.angle) * 2, z: this.pz + Math.cos(this.angle) * 2, t: 0.35 });
          hit = true;
        }
      }

      if (hit) this.shells.splice(i, 1);
    }

    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].t -= dt;
      if (this.explosions[i].t <= 0) this.explosions.splice(i, 1);
    }

    this._buildVectorFrame();
  }

  _push(x, y) {
    if (this.vertCount >= this.maxVerts) return;
    this.xs[this.vertCount] = Math.max(-0.96, Math.min(0.96, x));
    this.ys[this.vertCount] = Math.max(-0.96, Math.min(0.96, y));
    this.vertCount += 1;
  }

  _project(wx, wy, wz) {
    const dx = wx - this.px;
    const dz = wz - this.pz;
    const ca = Math.cos(this.angle);
    const sa = Math.sin(this.angle);
    const rx = dx * ca - dz * sa;
    const rz = dx * sa + dz * ca;
    if (rz < 0.6) return null;
    const f = 1.45 / rz;
    return { x: rx * f, y: -wy * f, z: rz };
  }

  _push3D(wx, wy, wz) {
    const p = this._project(wx, wy, wz);
    if (p && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05) {
      this._push(p.x, p.y);
      return true;
    }
    return false;
  }

  _buildVectorFrame() {
    this.vertCount = 0;
    this.targetLocked = false;

    // 1. Jagged 360° Mountain Horizon (Left -> Right)
    const horizonY = -0.04;
    const fov = 1.25;
    const samples = this.horizonSamples;
    const mScale = this.mountainScale;
    for (let i = 0; i <= samples; i++) {
      const u = (i / samples) * 2.0 - 1.0;
      const worldAng = this.angle + u * (fov * 0.5);
      let norm = (worldAng / (Math.PI * 2)) % 1.0;
      if (norm < 0) norm += 1.0;
      const fIdx = norm * this.horizonCount;
      const i0 = fIdx | 0;
      const i1 = (i0 + 1) % this.horizonCount;
      const frac = fIdx - i0;
      const peak = (this.horizonH[i0] + (this.horizonH[i1] - this.horizonH[i0]) * frac) * mScale;
      this._push(u * 0.94, horizonY - peak);
    }
    this._push(0.94, horizonY);
    this._push(-0.94, horizonY);

    // 2. Scrolling 3D Perspective Ground Grid (Tron / Battlezone plain)
    if (this.gridLines > 0) {
      const spacing = 6.0;
      const zOff = ((this.pz * Math.cos(this.angle) + this.px * Math.sin(this.angle)) % spacing + spacing) % spacing;
      for (let g = 0; g < this.gridLines; g++) {
        const zDepth = (g + 1) * spacing - zOff + 2.2;
        if (zDepth < 1.2 || zDepth > this.viewRange) continue;
        const y = Math.min(0.92, 1.65 / zDepth);
        if (g % 2 === 0) {
          this._push(-0.92, y);
          this._push(0.92, y);
        } else {
          this._push(0.92, y);
          this._push(-0.92, y);
        }
      }
    }

    // 3. 3D Wireframe Obstacles (Pyramids, Cubes & Obelisks)
    const rightX = Math.cos(this.angle);
    const rightZ = -Math.sin(this.angle);
    for (let i = 0; i < this.obstacles.length; i++) {
      const ob = this.obstacles[i];
      const center = this._project(ob.x, 0, ob.z);
      if (!center || center.z > this.viewRange || Math.abs(center.x) > 0.92) continue;
      const r = ob.r;
      const y0 = -1.1;

      if (!this.full3dWire) {
        // Camera-facing crisp front silhouette (always clean from 360° with minimal galvo vertices)
        const lx = ob.x - rightX * r;
        const lz = ob.z - rightZ * r;
        const rx = ob.x + rightX * r;
        const rz = ob.z + rightZ * r;
        if (ob.kind === 'pyramid') {
          this._push3D(lx, y0, lz);
          this._push3D(ob.x, 1.65, ob.z);
          this._push3D(rx, y0, rz);
          this._push3D(lx, y0, lz);
        } else if (ob.kind === 'obelisk') {
          const rTop = r * 0.38;
          this._push3D(lx, y0, lz);
          this._push3D(ob.x - rightX * rTop, 2.6, ob.z - rightZ * rTop);
          this._push3D(ob.x + rightX * rTop, 2.6, ob.z + rightZ * rTop);
          this._push3D(rx, y0, rz);
          this._push3D(lx, y0, lz);
        } else {
          const topY = 1.1;
          this._push3D(lx, y0, lz);
          this._push3D(rx, y0, rz);
          this._push3D(rx, topY, rz);
          this._push3D(lx, topY, lz);
          this._push3D(lx, y0, lz);
        }
        continue;
      }

      if (ob.kind === 'pyramid') {
        const topY = 1.65;
        this._push3D(ob.x - r, y0, ob.z - r);
        this._push3D(ob.x + r, y0, ob.z - r);
        this._push3D(ob.x, topY, ob.z);
        this._push3D(ob.x - r, y0, ob.z - r);
        this._push3D(ob.x - r, y0, ob.z + r);
        this._push3D(ob.x, topY, ob.z);
        this._push3D(ob.x + r, y0, ob.z + r);
        this._push3D(ob.x + r, y0, ob.z - r);
      } else if (ob.kind === 'obelisk') {
        const topY = 2.6;
        const rTop = r * 0.4;
        this._push3D(ob.x - r, y0, ob.z - r);
        this._push3D(ob.x - rTop, topY, ob.z - rTop);
        this._push3D(ob.x + rTop, topY, ob.z - rTop);
        this._push3D(ob.x + r, y0, ob.z - r);
        this._push3D(ob.x + r, y0, ob.z + r);
        this._push3D(ob.x + rTop, topY, ob.z + rTop);
        this._push3D(ob.x - rTop, topY, ob.z + rTop);
        this._push3D(ob.x - r, y0, ob.z + r);
      } else {
        const topY = 1.1;
        this._push3D(ob.x - r, y0, ob.z - r);
        this._push3D(ob.x + r, y0, ob.z - r);
        this._push3D(ob.x + r, topY, ob.z - r);
        this._push3D(ob.x - r, topY, ob.z - r);
        this._push3D(ob.x - r, y0, ob.z - r);
        this._push3D(ob.x - r, topY, ob.z - r);
        this._push3D(ob.x - r, topY, ob.z + r);
        this._push3D(ob.x + r, topY, ob.z + r);
        this._push3D(ob.x + r, topY, ob.z - r);
        this._push3D(ob.x + r, topY, ob.z + r);
        this._push3D(ob.x + r, y0, ob.z + r);
        this._push3D(ob.x - r, y0, ob.z + r);
        this._push3D(ob.x - r, topY, ob.z + r);
      }
    }

    // 4. 3D Wireframe Enemy Tanks
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const center = this._project(e.x, 0, e.z);
      if (!center || center.z > this.viewRange || Math.abs(center.x) > 0.92) continue;
      if (Math.abs(center.x) < 0.12) this.targetLocked = true;

      const s = 1.3;
      const yBase = -1.05;
      const yMid = -0.35;
      const yTop = 0.25;
      const ca = Math.cos(e.angle);
      const sa = Math.sin(e.angle);

      const pt = (lx, ly, lz) => this._push3D(e.x + lx * ca + lz * sa, ly, e.z - lx * sa + lz * ca);
      pt(-s, yBase, -s * 1.1);
      pt(s, yBase, -s * 1.1);
      pt(s, yBase, s * 1.1);
      pt(-s, yBase, s * 1.1);
      pt(-s, yBase, -s * 1.1);
      pt(-s * 0.75, yMid, -s * 0.8);
      pt(s * 0.75, yMid, -s * 0.8);
      pt(s * 0.75, yMid, s * 0.8);
      pt(-s * 0.75, yMid, s * 0.8);
      pt(-s * 0.45, yTop, -s * 0.4);
      pt(s * 0.45, yTop, -s * 0.4);
      pt(0, yTop, s * 1.65);
      pt(0, yTop, 0);
    }

    // 5. Flying 3D Cannon Shells
    for (let i = 0; i < this.shells.length; i++) {
      const s = this.shells[i];
      const p = this._project(s.x, -0.2, s.z);
      if (!p || Math.abs(p.x) > 0.95) continue;
      const r = Math.min(0.08, 0.35 / p.z);
      this._push(p.x - r, p.y);
      this._push(p.x, p.y - r);
      this._push(p.x + r, p.y);
      this._push(p.x, p.y + r);
      this._push(p.x - r, p.y);
    }

    // 6. Explosion Starbursts
    for (let i = 0; i < this.explosions.length; i++) {
      const ex = this.explosions[i];
      const p = this._project(ex.x, 0, ex.z);
      if (!p || Math.abs(p.x) > 0.92) continue;
      const r = (0.5 - ex.t) * 0.7;
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        this._push(p.x, p.y);
        this._push(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r);
      }
    }

    // 7. Optional Center Target-Lock Reticle
    if (this.showReticle) {
      const lock = this.targetLocked ? 0.065 : 0.095;
      this._push(-lock, -lock);
      this._push(-lock * 0.45, -lock);
      this._push(-lock, -lock);
      this._push(-lock, lock);
      this._push(-lock * 0.45, lock);

      this._push(lock, -lock);
      this._push(lock * 0.45, -lock);
      this._push(lock, -lock);
      this._push(lock, lock);
      this._push(lock * 0.45, lock);
    }

    if (this.vertCount > 1) {
      this._push(this.xs[0], this.ys[0]);
    }
  }
}
