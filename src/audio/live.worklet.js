/**
 * Zero-allocation Live MilkDrop / 4D Oscilloscope-Music X-Y Laser AudioWorkletProcessor.
 *
 * 12 Continuous, Galvo-Safe Parametric Scenes with Smooth Per-Sample Crossfading:
 *   0: Pulse Ring       — radial oscilloscope halo
 *   1: MilkDrop Star    — reactive hypotrochoid starburst
 *   2: Lissajous Knot   — phase-reactive quadrature knot
 *   3: Tunnel Poly      — pulsing, twisting smooth polygon
 *   4: 3D Torus Knot    — continuous 3D (2, petals) knot tumbling in perspective
 *   5: 3D Hypercube     — 16-edge Euler-walk wireframe cube with cosine-eased corners
 *   6: 3D Wormhole      — spiraling 3D vortex funnel
 *   7: 3D DNA Helix     — twisting oscilloscope-music double helix
 *   8: 4D Tesseract     — true 4D hypercube rotating in XW/ZW planes (turns inside-out!)
 *   9: 3D Octahedron    — sacred polyhedron continuous 12-edge Euler circuit
 *  10: Beam-Split Orbit — time-multiplexed pulsing core + orbiting outer halo
 *  11: Polar FFT Halo   — live 16-band audio spectrum sculpted directly onto the beam
 *
 * Plus:
 *  - Smooth ~0.9s X-Y vector crossfade between scenes (zero jumps!)
 *  - Global 3D Perspective Tilt, Snare Wavefold & Audio-Rate FM Texture FX
 *  - Critically-damped 2nd-order Galvo LPF + Euclidean slew-rate limiter
 */

const CUBE_VX = new Float32Array([-1, 1, 1, -1, -1, 1, 1, -1]);
const CUBE_VY = new Float32Array([-1, -1, 1, 1, -1, -1, 1, 1]);
const CUBE_VZ = new Float32Array([-1, -1, -1, -1, 1, 1, 1, 1]);
const CUBE_ORDER = new Uint8Array([0, 1, 2, 3, 0, 4, 5, 1, 5, 6, 2, 6, 7, 3, 7, 4]);

// 4D Tesseract: 16 vertices (bit 0=x, bit 1=y, bit 2=z, bit 3=w)
// 24-edge continuous Gray-code-like closed tour hitting inner cube, outer cube, and 4D struts
const TESS_ORDER = new Uint8Array([
  0, 1, 3, 2, 0, 4, 5, 7, 6, 4, 12, 13, 15, 14, 12, 8, 9, 11, 10, 8, 9, 1, 5, 13,
  15, 7, 3, 11, 10, 2, 6, 14,
]);

// 3D Octahedron: 6 vertices (±1 on each axis), 12-edge continuous Eulerian circuit
const OCT_VX = new Float32Array([1, -1, 0, 0, 0, 0]);
const OCT_VY = new Float32Array([0, 0, 1, -1, 0, 0]);
const OCT_VZ = new Float32Array([0, 0, 0, 0, 1, -1]);
const OCT_ORDER = new Uint8Array([4, 0, 2, 4, 1, 3, 4, 2, 1, 5, 0, 3, 5, 2, 0, 4]);

// Reusable 2-element scratch pairs (zero heap allocation inside process())
const _ptA = new Float64Array(2);
const _ptB = new Float64Array(2);

function evalScene(
  outPt,
  mode,
  theta,
  petals,
  punch,
  morph,
  twist,
  lissPhase,
  cX,
  sX,
  cY,
  sY,
  cW,
  sW,
  react,
  fftBands,
  beatPhase,
  barPhase
) {
  const twoPi = 6.283185307179586;

  if (mode === 0) {
    const r = (
      0.38 +
      punch * 0.44 * react +
      morph * 0.22 * react * Math.cos(petals * theta + twist * 2.4 * react)
    );
    outPt[0] = r * Math.cos(theta);
    outPt[1] = r * Math.sin(theta);
    return;
  }

  if (mode === 1) {
    const a1 = 0.40 + punch * 0.36 * react;
    const a2 = 0.10 + morph * 0.34 * react;
    const k = -(petals - 1);
    const tw = twist * 2.8 * react;
    outPt[0] = a1 * Math.cos(theta) + a2 * Math.cos(k * theta + tw);
    outPt[1] = a1 * Math.sin(theta) + a2 * Math.sin(k * theta + tw);
    return;
  }

  if (mode === 2) {
    const rY = petals >= 6 ? 5 : 3;
    const sc = 0.42 + punch * 0.40 * react;
    outPt[0] = sc * Math.cos(2 * theta + lissPhase);
    outPt[1] = sc * Math.sin(rY * theta + morph * 1.4 * react);
    return;
  }

  if (mode === 3) {
    const baseR = 0.38 + punch * 0.44 * react;
    const polyMod = 1.0 / (1.0 + (0.08 + morph * 0.28 * react) * Math.cos(petals * theta + twist * 2.0));
    const r = Math.min(0.94, baseR * polyMod * 0.88);
    outPt[0] = r * Math.cos(theta);
    outPt[1] = r * Math.sin(theta);
    return;
  }

  if (mode === 4) {
    const q = Math.max(3, Math.min(9, petals));
    const r = Math.cos(q * theta) * (0.85 + morph * 0.55 * react) + 2.15;
    const sc = 0.82 + punch * 0.36 * react;
    const x3 = r * Math.cos(2 * theta) * sc;
    const y3 = r * Math.sin(2 * theta) * sc;
    const z3 = -Math.sin(q * theta) * (1.1 + twist * 0.6 * react);

    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 1.15 / (4.4 - z2 * 0.42);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 5) {
    let uCycle = (theta / twoPi) % 1.0;
    if (uCycle < 0) uCycle += 1.0;
    const edgeFloat = uCycle * 16.0;
    const eIdx = edgeFloat | 0;
    const lin = edgeFloat - eIdx;
    const ease = 0.5 - 0.5 * Math.cos(lin * 3.141592653589793);
    const a = CUBE_ORDER[eIdx & 15];
    const b = CUBE_ORDER[(eIdx + 1) & 15];
    const sc = 0.48 + punch * 0.28 * react;
    const shear = morph * 0.25 * react;

    const x3 = (CUBE_VX[a] + (CUBE_VX[b] - CUBE_VX[a]) * ease) * sc;
    const y3 = (CUBE_VY[a] + (CUBE_VY[b] - CUBE_VY[a]) * ease) * sc + x3 * shear;
    const z3 = (CUBE_VZ[a] + (CUBE_VZ[b] - CUBE_VZ[a]) * ease) * sc;

    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.3 / (3.2 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 6) {
    const turns = Math.max(3, petals);
    const wave = 0.5 + 0.5 * Math.sin(theta + lissPhase);
    const r = 0.18 + wave * (0.52 + punch * 0.30 * react);
    const ang = turns * theta + twist * 2.2 * react;
    const x3 = r * Math.cos(ang);
    const y3 = r * Math.sin(ang);
    const z3 = (wave - 0.5) * (1.5 + morph * 0.9 * react);

    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.5 / (3.1 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 7) {
    let u = (theta / twoPi) % 1.0;
    if (u < 0) u += 1.0;
    const strand = u < 0.5 ? 0 : 1;
    const s = strand === 0 ? (u * 2.0) : (2.0 - u * 2.0);
    const y3 = (s - 0.5) * (1.4 + punch * 0.35 * react);
    const helixAng = s * twoPi * 2.5 + lissPhase + (strand === 1 ? 3.141592653589793 : 0);
    const rad = 0.32 + morph * 0.24 * react + punch * 0.14 * react;
    const x3 = Math.cos(helixAng) * rad;
    const z3 = Math.sin(helixAng) * rad;

    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.4 / (3.0 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 8) {
    // 8: 4D Tesseract (XW & ZW rotation + stereographic 4D->3D->2D)
    let uCycle = (theta / twoPi) % 1.0;
    if (uCycle < 0) uCycle += 1.0;
    const edgeFloat = uCycle * 32.0;
    const eIdx = edgeFloat | 0;
    const lin = edgeFloat - eIdx;
    const ease = 0.5 - 0.5 * Math.cos(lin * 3.141592653589793);
    const a = TESS_ORDER[eIdx & 31];
    const b = TESS_ORDER[(eIdx + 1) & 31];

    const ax = (a & 1) ? 1 : -1;
    const ay = (a & 2) ? 1 : -1;
    const az = (a & 4) ? 1 : -1;
    const aw = (a & 8) ? 1 : -1;
    const bx = (b & 1) ? 1 : -1;
    const by = (b & 2) ? 1 : -1;
    const bz = (b & 4) ? 1 : -1;
    const bw = (b & 8) ? 1 : -1;

    const x4 = ax + (bx - ax) * ease;
    const y4 = ay + (by - ay) * ease;
    const z4 = az + (bz - az) * ease;
    const w4 = aw + (bw - aw) * ease;

    // 4D XW rotation
    const rx4 = x4 * cW - w4 * sW;
    const rw4 = x4 * sW + w4 * cW;
    // Stereographic 4D -> 3D
    const p4 = (1.15 + punch * 0.35 * react) / (2.55 - rw4 * (0.75 + morph * 0.25 * react));
    const x3 = rx4 * p4;
    const y3 = y4 * p4;
    const z3 = z4 * p4;

    // 3D tumbling -> 2D
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 1.9 / (3.3 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 9) {
    // 9: 3D Octahedron (sacred polyhedron continuous Euler circuit)
    let uCycle = (theta / twoPi) % 1.0;
    if (uCycle < 0) uCycle += 1.0;
    const edgeFloat = uCycle * 16.0;
    const eIdx = edgeFloat | 0;
    const lin = edgeFloat - eIdx;
    const ease = 0.5 - 0.5 * Math.cos(lin * 3.141592653589793);
    const a = OCT_ORDER[eIdx & 15];
    const b = OCT_ORDER[(eIdx + 1) & 15];
    const sc = 0.68 + punch * 0.34 * react;
    const breathe = 1.0 + morph * 0.28 * react * Math.sin(lin * 3.141592653589793);

    const x3 = (OCT_VX[a] + (OCT_VX[b] - OCT_VX[a]) * ease) * sc * breathe;
    const y3 = (OCT_VY[a] + (OCT_VY[b] - OCT_VY[a]) * ease) * sc * breathe;
    const z3 = (OCT_VZ[a] + (OCT_VZ[b] - OCT_VZ[a]) * ease) * sc * breathe;

    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.3 / (3.1 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 10) {
    // 10: Beam-Split Orbit (time-multiplexed pulsing inner star + outer polygonal halo)
    let u = (theta / twoPi) % 1.0;
    if (u < 0) u += 1.0;
    if (u < 0.45) {
      const a = (u / 0.45) * twoPi;
      const r = 0.20 + punch * 0.26 * react + morph * 0.10 * react * Math.cos(petals * a);
      outPt[0] = r * Math.cos(a);
      outPt[1] = r * Math.sin(a);
    } else if (u < 0.50) {
      // Smooth flyback bridge out
      const t = 0.5 - 0.5 * Math.cos(((u - 0.45) / 0.05) * 3.141592653589793);
      const rIn = 0.20 + punch * 0.26 * react + morph * 0.10 * react;
      const rOut = 0.66 + morph * 0.22 * react;
      outPt[0] = rIn + (rOut - rIn) * t;
      outPt[1] = 0;
    } else if (u < 0.95) {
      const a = -((u - 0.50) / 0.45) * twoPi;
      const r = 0.66 + morph * 0.22 * react + 0.09 * Math.cos(petals * a + lissPhase);
      outPt[0] = r * Math.cos(a);
      outPt[1] = r * Math.sin(a);
    } else {
      // Smooth flyback bridge in
      const t = 0.5 - 0.5 * Math.cos(((u - 0.95) / 0.05) * 3.141592653589793);
      const rOut = 0.66 + morph * 0.22 * react;
      const rIn = 0.20 + punch * 0.26 * react + morph * 0.10 * react;
      outPt[0] = rOut + (rIn - rOut) * t;
      outPt[1] = 0;
    }
    return;
  }

  if (mode === 11) {
    // 11: Polar FFT Halo (live 16-band spectrum sculpted directly onto a 3D-tilted ring)
    let uF = (theta / twoPi) % 1.0;
    if (uF < 0) uF += 1.0;
    const sym = uF < 0.5 ? uF * 2.0 : (1.0 - uF) * 2.0;
    const fIdx = sym * 15.0;
    const i0 = fIdx | 0;
    const i1 = i0 < 15 ? i0 + 1 : 15;
    const frac = fIdx - i0;
    const bandVal = fftBands[i0] + (fftBands[i1] - fftBands[i0]) * frac;
    const r = 0.34 + punch * 0.16 * react + bandVal * 0.52 * react;
    const x3 = r * Math.cos(theta);
    const y3 = r * Math.sin(theta);
    const z3 = (bandVal - 0.3) * 0.9 * react;
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const persp = 2.5 / (2.9 - z1 * 0.6);
    outPt[0] = x3 * persp;
    outPt[1] = y1 * persp;
    return;
  }

  if (mode === 12) {
    // 12: Beat Orbits (nested elliptical epicycles phase-locked to the measure & beat!)
    // Returns to its exact starting alignment on every Beat 1 (barPhase 0 -> 1).
    const barAng = barPhase * twoPi;
    const beatAng = beatPhase * twoPi;
    const ecc = 0.62 + 0.28 * Math.cos(beatAng); // elliptical aspect breathes per beat
    const r1 = 0.42 + punch * 0.18 * react;
    const r2 = 0.22 + morph * 0.16 * react;
    const r3 = 0.08 + twist * 0.10 * react;

    // Deferent ellipse (1x/bar) + Epicycle (petals-1 x/bar) + Moonlet (counter-orbit)
    const a1 = theta + barAng;
    const a2 = -(petals - 1) * theta + beatAng;
    const a3 = (petals + 1) * theta - 2.0 * barAng;

    const ex = r1 * Math.cos(a1) + r2 * Math.cos(a2) + r3 * Math.cos(a3);
    const ey = (r1 * Math.sin(a1)) * ecc + r2 * Math.sin(a2) + r3 * Math.sin(a3);

    // Rotate the entire elliptical orbit smoothly by 1 full turn per measure
    const cB = Math.cos(barAng);
    const sB = Math.sin(barAng);
    outPt[0] = ex * cB - ey * sB;
    outPt[1] = ex * sB + ey * cB;
    return;
  }

  // 13: Kepler Ellipses (twin counter-orbiting 3D armillary ellipses closing every measure)
  const barAng = barPhase * twoPi;
  const beatAng = beatPhase * twoPi;
  let u = (theta / twoPi) % 1.0;
  if (u < 0) u += 1.0;
  const ring = u < 0.5 ? 0 : 1;
  const a = (ring === 0 ? u * 2.0 : (u - 0.5) * 2.0) * twoPi;

  const rxMaj = 0.68 + punch * 0.18 * react;
  const ryMin = (0.36 + morph * 0.22 * react) * (ring === 0 ? 1.0 : 0.82);
  const lx = rxMaj * Math.cos(a + (ring === 0 ? beatAng : -beatAng));
  const ly = ryMin * Math.sin(a + (ring === 0 ? beatAng : -beatAng));

  // Tilt ring 0 and ring 1 in opposite 3D planes, precessing exactly 1 full turn per measure
  const tilt = (ring === 0 ? 0.72 : -0.72) + 0.22 * Math.sin(beatAng);
  const y1 = ly * Math.cos(tilt);
  const z1 = ly * Math.sin(tilt);
  const cP = Math.cos(barAng);
  const sP = Math.sin(barAng);
  const x2 = lx * cP + z1 * sP;
  const z2 = -lx * sP + z1 * cP;
  const persp = 2.5 / (2.9 - z2 * 0.75);
  outPt[0] = x2 * persp;
  outPt[1] = y1 * persp;
}

class LiveVizProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.mode = 0;
    this.prevMode = 0;
    this.sceneBlend = 1.0;

    this.scanHz = 45;
    this.petals = 5;
    this.reactivity = 1.0;
    this.spinBase = 0.0;
    this.tilt3d = 0.35;
    this.snareFold = 0.35;
    this.fmInject = 0.18;

    this.tgtPunch = 0.0;
    this.tgtMorph = 0.0;
    this.tgtSpinMod = 0.0;
    this.tgtTwist = 0.0;
    this.spinDir = 1.0;
    this.beatPhase = 0.0;
    this.barPhase = 0.0;

    this.curPunch = 0.0;
    this.curMorph = 0.0;
    this.curSpinMod = 0.0;
    this.curTwist = 0.0;
    this.curTilt3d = 0.35;
    this.curSnareFold = 0.35;
    this.curFmInject = 0.18;

    this.fftBands = new Float32Array(16);

    this.theta = 0.0;
    this.spinAngle = 0.0;
    this.lissPhase = 0.0;
    this.rot3dX = 0.0;
    this.rot3dY = 0.0;
    this.rot4dW = 0.0;

    this.gain = 0.80;
    this.curGain = 0.0;
    this.gainTauSec = 1.2;
    this.galvoCutoff = 1100;
    this.curGalvoCutoff = 1100;
    this.slewLimit = 0.018;
    this.invertX = 1;
    this.invertY = 1;
    this.swapXY = false;

    this.curX = 0.0;
    this.curY = 0.0;
    this.velX = 0.0;
    this.velY = 0.0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'mod') {
        if (msg.punch !== undefined) this.tgtPunch = msg.punch;
        if (msg.morph !== undefined) this.tgtMorph = msg.morph;
        if (msg.spinMod !== undefined) this.tgtSpinMod = msg.spinMod;
        if (msg.twist !== undefined) this.tgtTwist = msg.twist;
        if (msg.spinDir !== undefined) this.spinDir = msg.spinDir >= 0 ? 1.0 : -1.0;
        if (msg.petals !== undefined) this.petals = Math.max(3, Math.min(12, msg.petals | 0));
        if (msg.beatPhase !== undefined) this.beatPhase = msg.beatPhase;
        if (msg.barPhase !== undefined) this.barPhase = msg.barPhase;
        if (msg.bands && msg.bands.length === 16) {
          for (let b = 0; b < 16; b++) {
            this.fftBands[b] += 0.35 * (msg.bands[b] - this.fftBands[b]);
          }
        }
      } else if (msg.type === 'params') {
        if (msg.mode !== undefined) {
          const nextM = msg.mode | 0;
          if (nextM !== this.mode) {
            this.prevMode = this.mode;
            this.mode = nextM;
            this.sceneBlend = 0.0;
          }
        }
        if (msg.scanHz !== undefined) this.scanHz = Math.max(15, Math.min(120, msg.scanHz));
        if (msg.petals !== undefined) this.petals = Math.max(3, Math.min(12, msg.petals | 0));
        if (msg.reactivity !== undefined) this.reactivity = Math.max(0, Math.min(1.5, msg.reactivity));
        if (msg.spinBase !== undefined) this.spinBase = msg.spinBase;
        if (msg.tilt3d !== undefined) this.tilt3d = Math.max(0, Math.min(1, msg.tilt3d));
        if (msg.snareFold !== undefined) this.snareFold = Math.max(0, Math.min(1, msg.snareFold));
        if (msg.fmInject !== undefined) this.fmInject = Math.max(0, Math.min(1, msg.fmInject));
        if (msg.gain !== undefined) this.gain = msg.gain;
        if (msg.gainTauSec !== undefined) this.gainTauSec = Math.max(0.05, msg.gainTauSec);
        if (msg.galvoCutoff !== undefined) this.galvoCutoff = Math.max(100, Math.min(3500, msg.galvoCutoff));
        if (msg.slewLimit !== undefined) this.slewLimit = Math.max(0.001, msg.slewLimit);
        if (msg.invertX !== undefined) this.invertX = msg.invertX ? -1 : 1;
        if (msg.invertY !== undefined) this.invertY = msg.invertY ? -1 : 1;
        if (msg.swapXY !== undefined) this.swapXY = Boolean(msg.swapXY);
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length < 2) return true;

    const outL = output[0];
    const outR = output[1];
    const frames = outL.length;
    const sr = sampleRate;
    const dt = 1 / sr;
    const twoPi = 6.283185307179586;

    const mode = this.mode;
    const prevMode = this.prevMode;
    let sceneBlend = this.sceneBlend;
    const petals = this.petals;
    const react = this.reactivity;
    const thetaStep = this.scanHz * twoPi * dt;
    const modAlpha = 1 - Math.exp(-dt / 0.014);
    const paramAlpha = 1 - Math.exp(-dt / 0.18);
    const gainAlpha = 1 - Math.exp(-dt / Math.max(0.05, this.gainTauSec * 0.35));
    const cutAlpha = 1 - Math.exp(-dt / 0.05);

    const tgtPunch = this.tgtPunch;
    const tgtMorph = this.tgtMorph;
    const tgtSpinMod = this.tgtSpinMod;
    const tgtTwist = this.tgtTwist;
    const tgtTilt3d = this.tilt3d;
    const tgtSnareFold = this.snareFold;
    const tgtFmInject = this.fmInject;
    const spinDir = this.spinDir;
    const tgtGain = this.gain;
    const tgtCutoff = this.galvoCutoff;
    const slew = this.slewLimit;
    const slewSq = slew * slew;
    const invX = this.invertX;
    const invY = this.invertY;
    const swapXY = this.swapXY;
    const spinBase = this.spinBase;
    const fftBands = this.fftBands;

    let curPunch = this.curPunch;
    let curMorph = this.curMorph;
    let curSpinMod = this.curSpinMod;
    let curTwist = this.curTwist;
    let curTilt3d = this.curTilt3d;
    let curSnareFold = this.curSnareFold;
    let curFmInject = this.curFmInject;
    let curGain = this.curGain;
    let curCutoff = this.curGalvoCutoff;
    let theta = this.theta;
    let spin = this.spinAngle;
    let lissPhase = this.lissPhase;
    let rot3dX = this.rot3dX;
    let rot3dY = this.rot3dY;
    let rot4dW = this.rot4dW;

    let curX = this.curX;
    let curY = this.curY;
    let velX = this.velX;
    let velY = this.velY;

    for (let i = 0; i < frames; i++) {
      curPunch += modAlpha * (tgtPunch - curPunch);
      curMorph += modAlpha * (tgtMorph - curMorph);
      curSpinMod += modAlpha * (tgtSpinMod - curSpinMod);
      curTwist += modAlpha * (tgtTwist - curTwist);
      curTilt3d += paramAlpha * (tgtTilt3d - curTilt3d);
      curSnareFold += paramAlpha * (tgtSnareFold - curSnareFold);
      curFmInject += paramAlpha * (tgtFmInject - curFmInject);
      curGain += gainAlpha * (tgtGain - curGain);
      curCutoff += cutAlpha * (tgtCutoff - curCutoff);

      if (sceneBlend < 1.0) {
        sceneBlend += dt * 1.1;
        if (sceneBlend > 1.0) sceneBlend = 1.0;
      }

      theta += thetaStep;
      if (theta >= twoPi * 32) theta -= twoPi * 32;

      const spinRate = (spinBase + curSpinMod * 3.8 * react) * spinDir;
      spin += spinRate * dt;
      if (spin >= twoPi) spin -= twoPi;
      else if (spin < 0) spin += twoPi;

      lissPhase += (curTwist * 3.6 * react) * dt;
      if (lissPhase >= twoPi) lissPhase -= twoPi;

      rot3dX += (0.45 + curTwist * 1.2 * react) * dt;
      rot3dY += (0.65 + curPunch * 1.4 * react) * dt;
      rot4dW += (0.55 + curMorph * 1.8 * react) * dt;
      if (rot3dX >= twoPi) rot3dX -= twoPi;
      if (rot3dY >= twoPi) rot3dY -= twoPi;
      if (rot4dW >= twoPi) rot4dW -= twoPi;

      const cX = Math.cos(rot3dX);
      const sX = Math.sin(rot3dX);
      const cY = Math.cos(rot3dY);
      const sY = Math.sin(rot3dY);
      const cW = Math.cos(rot4dW);
      const sW = Math.sin(rot4dW);

      evalScene(_ptB, mode, theta, petals, curPunch, curMorph, curTwist, lissPhase, cX, sX, cY, sY, cW, sW, react, fftBands, this.beatPhase, this.barPhase);
      let rx = _ptB[0];
      let ry = _ptB[1];

      if (sceneBlend < 0.999) {
        evalScene(_ptA, prevMode, theta, petals, curPunch, curMorph, curTwist, lissPhase, cX, sX, cY, sY, cW, sW, react, fftBands, this.beatPhase, this.barPhase);
        const sB = sceneBlend * sceneBlend * (3.0 - 2.0 * sceneBlend);
        rx = _ptA[0] + sB * (rx - _ptA[0]);
        ry = _ptA[1] + sB * (ry - _ptA[1]);
      }

      // Snare Wavefold FX
      if (curSnareFold > 0.01 && curMorph > 0.02) {
        const fold = 1.0 + curMorph * curSnareFold * 0.16 * Math.sin(7 * theta);
        rx *= fold;
        ry *= fold;
      }

      // Audio-Rate FM Texture Injection (oscilloscope-music carrier sculpting)
      if (curFmInject > 0.01) {
        const fmDepth = curFmInject * (0.04 + curTwist * 0.10 * react);
        const fmWave = Math.sin(11 * theta + lissPhase * 2.0);
        rx += fmDepth * fmWave;
        ry += fmDepth * Math.cos(11 * theta - lissPhase * 2.0);
      }

      // Global 3D Tilt FX on 2D scenes (0..3, 10)
      if (curTilt3d > 0.01 && (mode < 4 || mode === 10)) {
        const tAng = curTilt3d * 0.95 * Math.sin(rot3dX);
        const ty = ry * Math.cos(tAng);
        const tz = ry * Math.sin(tAng);
        const persp = 2.6 / (2.6 - tz * 0.65);
        rx *= persp;
        ry = ty * persp;
      }

      const cS = Math.cos(spin);
      const sS = Math.sin(spin);
      let gx = (rx * cS - ry * sS) * curGain * invX;
      let gy = (rx * sS + ry * cS) * curGain * invY;
      if (swapXY) {
        const tmp = gx;
        gx = gy;
        gy = tmp;
      }
      if (gx > 1.0) gx = 1.0; else if (gx < -1.0) gx = -1.0;
      if (gy > 1.0) gy = 1.0; else if (gy < -1.0) gy = -1.0;

      const omega = twoPi * curCutoff;
      const kSpring = omega * omega;
      const cDamp = 2 * omega;

      const accX = kSpring * (gx - curX) - cDamp * velX;
      const accY = kSpring * (gy - curY) - cDamp * velY;
      let stepX = (velX + accX * dt) * dt;
      let stepY = (velY + accY * dt) * dt;

      const stepSq = stepX * stepX + stepY * stepY;
      if (stepSq > slewSq) {
        const sc = slew / Math.sqrt(stepSq);
        stepX *= sc;
        stepY *= sc;
      }
      velX = stepX / dt;
      velY = stepY / dt;
      curX += stepX;
      curY += stepY;

      outL[i] = curX;
      outR[i] = curY;
    }

    this.sceneBlend = sceneBlend;
    this.curPunch = curPunch;
    this.curMorph = curMorph;
    this.curSpinMod = curSpinMod;
    this.curTwist = curTwist;
    this.curTilt3d = curTilt3d;
    this.curSnareFold = curSnareFold;
    this.curFmInject = curFmInject;
    this.curGain = curGain;
    this.curGalvoCutoff = curCutoff;
    this.theta = theta;
    this.spinAngle = spin;
    this.lissPhase = lissPhase;
    this.rot3dX = rot3dX;
    this.rot3dY = rot3dY;
    this.rot4dW = rot4dW;
    this.curX = curX;
    this.curY = curY;
    this.velX = velX;
    this.velY = velY;

    return true;
  }
}

registerProcessor('live-viz-processor', LiveVizProcessor);
