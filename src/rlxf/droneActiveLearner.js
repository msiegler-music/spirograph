/**
 * 39-Variable Multi-Objective (IMAGE + SOUND + GALVO SAFETY) SafeOpt Bayesian Active Learner
 * & Multi-Session Isolated Trajectory Ensemble Manager for Tanpura / Shruti X-Y Laser Drone.
 *
 * Architecture:
 *  - Covers ALL 39 controls in drone.html (Gain capped at live safety ceiling; InvX/Y/SwapXY pinned by default).
 *  - Three exact Sherman-Morrison Bayesian Ridge + Multi-Scale Random Fourier Features (RFF) GP heads
 *    per isolated trajectory:
 *      1) imageHead  — X-Y Laser Mandala visual elegance (penalized by Jaggy / Disjoint / Img-)
 *      2) soundHead  — Musical Raga / Shruti / Jawari sonic beauty (penalized by Harsh Snd / Snd-)
 *      3) safetyHead — Physical Galvo Slew & Corner Hazard + Calibrated `learnedSlewLimitKfs`
 *  - Split-Modality Pivot: voting `Img👍 Snd👎` preserves visual geometry while mutating timbre/EQ/tuning;
 *    voting `Snd👍 Img👎` preserves musical raga/timbre while opening 2D/3D geometry & phases.
 *  - Isolated Trajectories & Multi-Session Ensembles (`DroneTrajectoryEnsemble`):
 *    trajectories never contaminate one another, support instant Undo / Fork / Discard, and can be
 *    combined into independent Ensemble Sets (`specialist`, `consensus`, `committee` strategies).
 */

import { estimateAnalyticalPhysics } from './galvoTelemetry.js';

export const MEEND_RATIOS = [1, 1.06667, 1.125, 1.2, 1.25, 1.33333, 1.5, 1.6, 1.875, 2];
export const TONIC_REFS = ['a440', 'om136', 'bin64', 'a432', 'cam60'];
const TUNING_LCM_NORM = [-1, -0.33, -0.33, 0.33, -1, 1, 1, -0.33, 1, 0.33];
const TUNING_FIFTH_BIAS = [1, 0.2, 0.4, 0.7, 1, 0.1, -0.4, 0.0, -0.3, 0.5];

/**
 * Complete inventory of all 39 controllable parameters in drone.html,
 * tagged with primary modality ('both' | 'sound' | 'image' | 'rig') for intelligent split-vote pivots.
 */
export const DRONE_VAR_SPECS = [
  // Tuning & Pitch (6)
  { key: 'tuningIdx', label: 'Raga Mode', group: 'Tuning', modality: 'both', type: 'categorical', values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { key: 'tonicRef', label: 'Tuning Ref', group: 'Tuning', modality: 'sound', type: 'categorical', values: TONIC_REFS },
  { key: 'tonicNote', label: 'Sa Note', group: 'Tuning', modality: 'sound', type: 'int', min: 0, max: 11, step: 1 },
  { key: 'tonicOct', label: 'Sa Octave', group: 'Tuning', modality: 'both', type: 'int', min: 1, max: 3, step: 1 },
  { key: 'tonicFine', label: 'Fine Tune', group: 'Tuning', modality: 'sound', type: 'int', min: -50, max: 50, step: 1 },
  { key: 'detuneCents', label: 'Detune/Spin', group: 'Tuning', modality: 'both', type: 'float', min: 0, max: 25, step: 0.1 },

  // Jawari & Pluck Cycle (4)
  { key: 'jawari', label: 'Jawari Buzz', group: 'Jawari', modality: 'both', type: 'float', min: 0, max: 1, step: 0.01 },
  { key: 'sitarBite', label: 'Sitar Bite', group: 'Jawari', modality: 'sound', type: 'float', min: 0, max: 1, step: 0.01 },
  { key: 'pluckMode', label: 'Pluck Cascade', group: 'Jawari', modality: 'both', type: 'bool' },
  { key: 'cycleHz', label: 'Cycle Rate', group: 'Jawari', modality: 'both', type: 'float', min: 0.05, max: 1.2, step: 0.01 },

  // Live Mode & Layers (4)
  { key: 'liveMode', label: 'Live Glide', group: 'Layers', modality: 'both', type: 'bool', defaultPinned: true },
  { key: 'glideSec', label: 'Pitch Glide', group: 'Layers', modality: 'sound', type: 'float', min: 0.9, max: 6.5, step: 0.1 },
  { key: 'subOm', label: 'Sub-Om', group: 'Layers', modality: 'both', type: 'float', min: 0, max: 1, step: 0.01 },
  { key: 'taraf', label: 'Taraf Shim', group: 'Layers', modality: 'sound', type: 'float', min: 0, max: 1, step: 0.01 },

  // Raga Meend (3)
  { key: 'meendMix', label: 'Meend Mix', group: 'Meend', modality: 'sound', type: 'float', min: 0, max: 1, step: 0.01 },
  { key: 'meendRatio', label: 'Meend Swara', group: 'Meend', modality: 'sound', type: 'categorical', values: MEEND_RATIOS },
  { key: 'autoMeend', label: 'Auto-Meend', group: 'Meend', modality: 'sound', type: 'bool' },

  // Output, Galvo Filter & Rig Safety (7)
  { key: 'gain', label: 'Output Gain', group: 'Output', modality: 'both', type: 'float', min: 0.35, max: 1.5, step: 0.01, safetyCapped: true },
  { key: 'gainTauSec', label: 'Gain Glide', group: 'Output', modality: 'sound', type: 'float', min: 0.8, max: 6.0, step: 0.1 },
  { key: 'persistence', label: 'Trail (ms)', group: 'Output', modality: 'image', type: 'int', min: 20, max: 850, step: 10 },
  { key: 'galvoCutoff', label: 'Galvo LPF', group: 'Output', modality: 'image', type: 'int', min: 150, max: 3500, step: 25, logScale: true },
  { key: 'invertX', label: 'Inv X', group: 'Rig', modality: 'rig', type: 'bool', defaultPinned: true },
  { key: 'invertY', label: 'Inv Y', group: 'Rig', modality: 'rig', type: 'bool', defaultPinned: true },
  { key: 'swapXY', label: 'Swap X/Y', group: 'Rig', modality: 'rig', type: 'bool', defaultPinned: true },

  // 6-Band Peaking EQ (6)
  { key: 'eq0', label: 'EQ 500Hz', group: 'EQ', modality: 'sound', type: 'int', min: -36, max: 0, step: 1, eqIndex: 0 },
  { key: 'eq1', label: 'EQ 1kHz', group: 'EQ', modality: 'sound', type: 'int', min: -36, max: 0, step: 1, eqIndex: 1 },
  { key: 'eq2', label: 'EQ 2kHz', group: 'EQ', modality: 'both', type: 'int', min: -40, max: 0, step: 1, eqIndex: 2 },
  { key: 'eq3', label: 'EQ 4kHz', group: 'EQ', modality: 'both', type: 'int', min: -40, max: 0, step: 1, eqIndex: 3 },
  { key: 'eq4', label: 'EQ 8kHz', group: 'EQ', modality: 'sound', type: 'int', min: -40, max: 0, step: 1, eqIndex: 4 },
  { key: 'eq5', label: 'EQ 16kHz', group: 'EQ', modality: 'sound', type: 'int', min: -40, max: 0, step: 1, eqIndex: 5 },

  // Visual Geometry (4)
  { key: 'counterSpin', label: 'Star↔Card', group: 'Geometry', modality: 'image', type: 'float', min: -1, max: 1, step: 0.01 },
  { key: 'lissajous', label: 'Lissajous', group: 'Geometry', modality: 'image', type: 'float', min: 0, max: 1, step: 0.01 },
  { key: 'toroid', label: '3D Toroid', group: 'Geometry', modality: 'image', type: 'float', min: 0, max: 1, step: 0.01 },
  { key: 'autoMorph', label: 'Auto-Morph', group: 'Geometry', modality: 'image', type: 'bool' },

  // Phase Offsets & Skew (5)
  { key: 'phaseOff0', label: 'Str 1 Phase', group: 'Phases', modality: 'image', type: 'circular', min: 0, max: 360, step: 1 },
  { key: 'phaseOff1', label: 'Str 2 Phase', group: 'Phases', modality: 'image', type: 'circular', min: 0, max: 360, step: 1 },
  { key: 'phaseOff2', label: 'Str 3 Phase', group: 'Phases', modality: 'image', type: 'circular', min: 0, max: 360, step: 1 },
  { key: 'xySkew', label: 'X-Y Skew', group: 'Phases', modality: 'image', type: 'int', min: -90, max: 90, step: 1 },
  { key: 'phaseTauSec', label: 'Geo/Ph Glide', group: 'Phases', modality: 'image', type: 'float', min: 1.0, max: 7.0, step: 0.1 },
];

/**
 * Joint, Split-Modality (Image vs Sound), and Hardware Veto Vote Taxonomy.
 */
export const VOTE_TYPES = {
  peak: {
    image: +1.00, sound: +1.00, safety: +1.00,
    imgW: 1.35, sndW: 1.35, safW: 0.95,
    label: '🔥 AV Peak', isPositive: true, isSafe: true, splitPivot: null,
  },
  cool: {
    image: +0.68, sound: +0.68, safety: +0.92,
    imgW: 1.00, sndW: 1.00, safW: 0.90,
    label: '👍 AV Cool', isPositive: true, isSafe: true, splitPivot: null,
  },
  meh: {
    image: -0.52, sound: -0.52, safety: +0.55,
    imgW: 1.00, sndW: 1.00, safW: 0.75,
    label: '👎 Both Meh', isPositive: false, isSafe: true, splitPivot: null,
  },
  img_only: {
    image: +0.78, sound: -0.68, safety: +0.88,
    imgW: 1.20, sndW: 1.20, safW: 0.85,
    label: '👁️ Img👍 Snd👎', isPositive: false, isSafe: true, splitPivot: 'fix_sound',
  },
  snd_only: {
    image: -0.65, sound: +0.78, safety: +0.82,
    imgW: 1.20, sndW: 1.20, safW: 0.80,
    label: '🎵 Snd👍 Img👎', isPositive: false, isSafe: true, splitPivot: 'fix_image',
  },
  harsh_snd: {
    image:  0.00, sound: -0.92, safety: +0.45,
    imgW: 0.05, sndW: 1.35, safW: 0.55,
    label: '🙉 Harsh Snd', isPositive: false, isSafe: true, splitPivot: 'fix_sound',
  },
  disjoint: {
    image: -0.88, sound:  0.00, safety: +0.25,
    imgW: 1.25, sndW: 0.05, safW: 0.55,
    label: '🌀 Disjoint Img', isPositive: false, isSafe: true, splitPivot: 'fix_image',
  },
  jaggy: {
    image: -0.92, sound: -0.22, safety: -0.70,
    imgW: 1.25, sndW: 0.30, safW: 1.35,
    label: '📐 Jaggy Img', isPositive: false, isSafe: false, splitPivot: null,
  },
  slew_trip: {
    image: -0.95, sound: -0.25, safety: -1.00,
    imgW: 1.10, sndW: 0.25, safW: 1.85,
    label: '⚡ Slew Trip', isPositive: false, isSafe: false, splitPivot: null,
  },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function sigmoid(z) {
  if (z > 18) return 1;
  if (z < -18) return 0;
  return 1 / (1 + Math.exp(-z));
}

function quantize(val, step, min, max) {
  const clamped = Math.max(min, Math.min(max, val));
  const q = Math.round(clamped / step) * step;
  return Number(Math.max(min, Math.min(max, q)).toFixed(5));
}

export function getPatchVar(patch, spec) {
  if (spec.eqIndex !== undefined) {
    return Array.isArray(patch.eq) ? Number(patch.eq[spec.eqIndex] ?? 0) : 0;
  }
  return patch[spec.key];
}

export function setPatchVar(patch, spec, val) {
  if (spec.eqIndex !== undefined) {
    if (!Array.isArray(patch.eq)) patch.eq = [0, 0, 0, 0, 0, 0];
    patch.eq[spec.eqIndex] = val;
  } else {
    patch[spec.key] = val;
  }
}

export function clonePatch(patch) {
  return {
    ...patch,
    eq: Array.isArray(patch.eq) ? [...patch.eq] : [0, 0, 0, 0, 0, 0],
  };
}

export function varToUnit01(patch, spec, gainCeiling = 0.85) {
  const v = getPatchVar(patch, spec);
  if (spec.type === 'bool') return v ? 1 : 0;
  if (spec.type === 'categorical') {
    const idx = spec.values.indexOf(v);
    const safeIdx = idx >= 0 ? idx : 0;
    return spec.values.length > 1 ? safeIdx / (spec.values.length - 1) : 0;
  }
  if (spec.type === 'circular') {
    return (((Number(v) || 0) % 360) + 360) % 360 / 360;
  }
  const hi = spec.safetyCapped ? Math.max(spec.min + 0.05, gainCeiling) : spec.max;
  if (spec.logScale) {
    const lv = Math.log(Math.max(spec.min, Math.min(hi, Number(v) || spec.min)));
    const lMin = Math.log(spec.min);
    const lMax = Math.log(hi);
    return (lv - lMin) / Math.max(1e-6, lMax - lMin);
  }
  return (Math.max(spec.min, Math.min(hi, Number(v) || 0)) - spec.min) / Math.max(1e-6, hi - spec.min);
}

class BayesianLinearHead {
  constructor(dim, priorVar = 0.50, noiseVar = 0.16) {
    this.dim = dim;
    this.priorVar = priorVar;
    this.noiseVar = noiseVar;
    this.cov = new Float64Array(dim * dim);
    this.weights = new Float64Array(dim);
    this.tmpCovPhi = new Float64Array(dim);
    this.reset();
  }

  reset() {
    this.cov.fill(0);
    this.weights.fill(0);
    for (let i = 0; i < this.dim; i++) {
      this.cov[i * this.dim + i] = this.priorVar;
    }
  }

  predict(phi) {
    const d = this.dim;
    let mean = 0;
    let varSum = 0;
    for (let i = 0; i < d; i++) {
      const pi = phi[i];
      mean += this.weights[i] * pi;
      let rowDot = 0;
      const rowOff = i * d;
      for (let j = 0; j < d; j++) {
        rowDot += this.cov[rowOff + j] * phi[j];
      }
      varSum += pi * rowDot;
    }
    return {
      mean,
      std: Math.sqrt(Math.max(1e-6, varSum)),
    };
  }

  update(phi, y, sampleWeight = 1.0) {
    if (sampleWeight <= 0.02) return;
    const d = this.dim;
    const effNoise = this.noiseVar / sampleWeight;

    let phiSigmaPhi = 0;
    for (let i = 0; i < d; i++) {
      let s = 0;
      const rowOff = i * d;
      for (let j = 0; j < d; j++) {
        s += this.cov[rowOff + j] * phi[j];
      }
      this.tmpCovPhi[i] = s;
      phiSigmaPhi += phi[i] * s;
    }

    let pred = 0;
    for (let i = 0; i < d; i++) pred += this.weights[i] * phi[i];
    const err = y - pred;
    const denom = effNoise + phiSigmaPhi;
    const invDenom = 1 / denom;

    for (let i = 0; i < d; i++) {
      this.weights[i] += this.tmpCovPhi[i] * invDenom * err;
    }

    for (let i = 0; i < d; i++) {
      const ti = this.tmpCovPhi[i] * invDenom;
      const rowOff = i * d;
      for (let j = 0; j < d; j++) {
        this.cov[rowOff + j] -= ti * this.tmpCovPhi[j];
      }
    }
  }
}

export class DroneActiveLearner {
  /**
   * @param {{
   *   trajectoryId?: string,
   *   trajectoryName?: string,
   *   initialPatch: Record<string, any>,
   *   seedPatches?: Record<string, any>[],
   *   inheritedSlewLimitKfs?: number | null,
   *   avBalance?: number,
   * }} opts
   */
  constructor({
    trajectoryId = `traj_${Date.now().toString(36)}`,
    trajectoryName = 'Trajectory #1',
    initialPatch,
    seedPatches = [],
    inheritedSlewLimitKfs = null,
    avBalance = 0.5, // 0.0 = 100% Sound, 0.5 = Balanced Pareto AV, 1.0 = 100% Visual Image
  }) {
    this.trajectoryId = trajectoryId;
    this.trajectoryName = trajectoryName;
    this.initialAnchor = clonePatch(initialPatch);
    this.gainCeiling = Math.max(0.35, Number(initialPatch.gain ?? 0.85));
    this.avBalance = Math.max(0, Math.min(1, avBalance));
    this.initialSlewSeed = inheritedSlewLimitKfs;

    this.pinned = {};
    for (const spec of DRONE_VAR_SPECS) {
      this.pinned[spec.key] = Boolean(spec.defaultPinned);
    }

    this.rawDim = 52;
    this.rffDim = 76;
    this.basisDim = this.rawDim + this.rffDim;

    const rffRng = mulberry32(0x517a2026);
    this.rffW = new Float64Array(this.rffDim * (this.rawDim - 1));
    this.rffB = new Float64Array(this.rffDim);
    const inDim = this.rawDim - 1;
    for (let m = 0; m < this.rffDim; m++) {
      const scale = m < (this.rffDim >> 1) ? 0.34 : 0.72;
      for (let j = 0; j < inDim; j++) {
        this.rffW[m * inDim + j] = randn(rffRng) * scale;
      }
      this.rffB[m] = rffRng() * 2 * Math.PI;
    }

    this.imageHead = new BayesianLinearHead(this.basisDim, 0.48, 0.16);
    this.soundHead = new BayesianLinearHead(this.basisDim, 0.48, 0.16);
    this.safetyHead = new BayesianLinearHead(this.basisDim, 0.52, 0.13);

    this.seedPatches = seedPatches.map((sp) => ({
      ...clonePatch(initialPatch),
      ...clonePatch(sp),
    }));
    this.rng = mulberry32((Date.now() ^ 0x9e3779b9) >>> 0);

    // Build validation set once (encodeBasis uses initial calibration scale = 1.0)
    this.slewCalibScale = 1.0;
    this.jaggyCalibBias = 0.0;
    this.disjointCalibBias = 0.0;
    this.validationPhis = this._buildValidationSet(initialPatch, 48);

    this._initCleanTrajectoryState();
  }

  _initCleanTrajectoryState() {
    this.initialAnchor.liveMode = true;
    this.imageHead.reset();
    this.soundHead.reset();
    this.safetyHead.reset();

    this.slewCalibScale = 1.0;
    this.jaggyCalibBias = 0.0;
    this.disjointCalibBias = 0.0;
    this.learnedSlewLimitKfs = this.initialSlewSeed && this.initialSlewSeed > 0.25
      ? Number(this.initialSlewSeed)
      : 2.65;
    this.observedMaxSafeSlew = 0.45;
    this.observedMinTripSlew = null;

    this.lastSafePatch = clonePatch(this.initialAnchor);
    this.walkAnchor = clonePatch(this.initialAnchor);
    this.prevPatch = clonePatch(this.initialAnchor);
    this.currentPatch = clonePatch(this.initialAnchor);
    this.safeElites = [{ patch: clonePatch(this.initialAnchor), score: 0.4 }];
    this.trustRadius = 0.28;
    this.nextSplitPivot = null; // 'fix_sound' | 'fix_image' | null

    this.votes = [];
    this.varMinSeen = new Float64Array(DRONE_VAR_SPECS.length).fill(1);
    this.varMaxSeen = new Float64Array(DRONE_VAR_SPECS.length).fill(0);
    this.varTouchCount = new Int32Array(DRONE_VAR_SPECS.length);
    this._recordVarCoverage(this.initialAnchor);

    this.initialMeanStd = this._computeValidationMeanStd();
    this.lastOptimumVec = null;
    this.optimumStability = 0;
    this.oracleOutcomes = [];
    this.lastOracleFeedback = null;

    const initPhi = this.encodeBasis(this.initialAnchor);
    this.safetyHead.update(initPhi, 0.65, 0.25);
    this.pendingPrediction = this.predictPatch(this.currentPatch);
  }

  setAvBalance(balance01) {
    this.avBalance = Math.max(0, Math.min(1, Number(balance01)));
  }

  setGainCeiling(maxGain) {
    this.gainCeiling = Math.max(0.2, Math.min(1.5, Number(maxGain) || 0.85));
    if (this.currentPatch.gain > this.gainCeiling) this.currentPatch.gain = this.gainCeiling;
    if (this.lastSafePatch.gain > this.gainCeiling) this.lastSafePatch.gain = this.gainCeiling;
  }

  setPinned(key, isPinned) {
    if (key in this.pinned) {
      this.pinned[key] = Boolean(isPinned);
    }
  }

  encodeBasis(patch) {
    const phi = new Float64Array(this.basisDim);
    let k = 0;
    phi[k++] = 1.0;

    for (let s = 0; s < DRONE_VAR_SPECS.length; s++) {
      const spec = DRONE_VAR_SPECS[s];
      const val = getPatchVar(patch, spec);

      if (spec.key === 'tuningIdx') {
        const idx = Math.max(0, Math.min(9, Number(val) | 0));
        phi[k++] = (idx / 4.5) - 1;
        phi[k++] = TUNING_LCM_NORM[idx];
        phi[k++] = TUNING_FIFTH_BIAS[idx];
      } else if (spec.key === 'tonicRef') {
        const idx = Math.max(0, TONIC_REFS.indexOf(String(val)));
        phi[k++] = (idx / 2) - 1;
        phi[k++] = val === 'cam60' ? 1 : -0.25;
      } else if (spec.type === 'circular') {
        const rad = ((Number(val) || 0) * Math.PI) / 180;
        phi[k++] = Math.cos(rad);
        phi[k++] = Math.sin(rad);
      } else {
        const u = varToUnit01(patch, spec, this.gainCeiling);
        phi[k++] = u * 2 - 1;
      }
    }

    const phys = this.getCalibratedPhysics(patch);
    phi[k++] = Math.min(1.5, phys.calSlewKfs / 2.2) * 2 - 1;
    phi[k++] = phys.normPitch * 2 - 1;
    phi[k++] = phys.normCutoff * 2 - 1;
    phi[k++] = phys.estHarmonic * 2 - 1;
    phi[k++] = phys.calJaggy * 2 - 1;
    phi[k++] = phys.calDisjoint * 2 - 1;

    const inDim = this.rawDim - 1;
    const normScale = Math.sqrt(2 / this.rffDim);
    for (let m = 0; m < this.rffDim; m++) {
      let dot = this.rffB[m];
      const wOff = m * inDim;
      for (let j = 0; j < inDim; j++) {
        dot += this.rffW[wOff + j] * phi[1 + j];
      }
      phi[this.rawDim + m] = Math.cos(dot) * normScale;
    }

    return phi;
  }

  getCalibratedPhysics(patch) {
    const raw = estimateAnalyticalPhysics(patch);
    const snapPenalty = patch.liveMode === false ? 1.22 : 1.0;
    const calSlewKfs = raw.estSlewKfs * this.slewCalibScale * snapPenalty;
    return {
      ...raw,
      calSlewKfs,
      calJaggy: Math.max(0, Math.min(1, raw.estJagginess + this.jaggyCalibBias)),
      calDisjoint: Math.max(0, Math.min(1, raw.estDisjoint + this.disjointCalibBias)),
    };
  }

  /**
   * Predict decoupled Image reward, Sound reward, Pareto AV reward, and Galvo Safety.
   * @param {Record<string, any>} patch
   * @param {number} [balanceOverride]
   */
  predictPatch(patch, balanceOverride) {
    const phi = this.encodeBasis(patch);
    const img = this.imageHead.predict(phi);
    const snd = this.soundHead.predict(phi);
    const saf = this.safetyHead.predict(phi);
    const phys = this.getCalibratedPhysics(patch);

    const wImg = balanceOverride !== undefined ? balanceOverride : this.avBalance;
    const wSnd = 1 - wImg;
    // Pareto floor term ensures balanced mode avoids patches where either Sound or Image is terrible
    const paretoBonus = (wImg > 0.15 && wImg < 0.85) ? 0.22 * Math.min(img.mean, snd.mean) : 0;
    const rewardMean = wImg * img.mean + wSnd * snd.mean + paretoBonus;
    const rewardStd = wImg * img.std + wSnd * snd.std;

    const slewRatio = phys.calSlewKfs / Math.max(0.25, this.learnedSlewLimitKfs);
    const slewBarrier = slewRatio > 0.92 ? -2.8 * (slewRatio - 0.92) : 0.25 * (0.92 - slewRatio);
    const safeProb = sigmoid(2.3 * saf.mean + slewBarrier);

    const imgProb = sigmoid(2.2 * img.mean) * (0.4 + 0.6 * safeProb);
    const sndProb = sigmoid(2.2 * snd.mean);
    const coolProb = sigmoid(2.2 * rewardMean) * (0.35 + 0.65 * safeProb);

    return {
      imageMean: img.mean,
      imageStd: img.std,
      soundMean: snd.mean,
      soundStd: snd.std,
      rewardMean,
      rewardStd,
      safetyMean: saf.mean,
      safetyStd: saf.std,
      safeProb,
      imgProb,
      sndProb,
      coolProb,
      estSlewKfs: phys.calSlewKfs,
      slewRatio,
      predPositive: coolProb >= 0.50 && safeProb >= 0.55,
    };
  }

  /**
   * Record a joint, split-modality (Image vs Sound), or hardware-veto vote.
   */
  recordVote(voteKey, votedPatch, telemetry = null) {
    const meta = VOTE_TYPES[voteKey] || VOTE_TYPES.meh;
    const patch = clonePatch(votedPatch);
    const prePred = this.predictPatch(patch);

    // 1. Calibrate analytical physics proxy against real post-EQ audio buffer telemetry
    if (telemetry && telemetry.windowFrames > 5 && telemetry.peakSlew > 0.02) {
      const rawPhys = estimateAnalyticalPhysics(patch);
      if (rawPhys.estSlewKfs > 0.03) {
        const ratio = Math.max(0.35, Math.min(3.5, telemetry.peakSlew / rawPhys.estSlewKfs));
        this.slewCalibScale = 0.78 * this.slewCalibScale + 0.22 * ratio;
      }
      this.jaggyCalibBias = 0.82 * this.jaggyCalibBias + 0.18 * (telemetry.jaggyIndex - rawPhys.estJagginess);
      this.disjointCalibBias = 0.82 * this.disjointCalibBias + 0.18 * (telemetry.disjointIndex - rawPhys.estDisjoint);

      if (voteKey === 'slew_trip') {
        this.observedMinTripSlew = this.observedMinTripSlew === null
          ? telemetry.peakSlew
          : Math.min(this.observedMinTripSlew, telemetry.peakSlew);
        const newCeil = Math.max(this.observedMaxSafeSlew * 1.04, telemetry.peakSlew * 0.88);
        this.learnedSlewLimitKfs = Math.max(0.28, Math.min(this.learnedSlewLimitKfs, newCeil));
      } else if (meta.isSafe && (meta.image > 0 || meta.sound > 0)) {
        this.observedMaxSafeSlew = Math.max(this.observedMaxSafeSlew, telemetry.peakSlew);
        if (telemetry.peakSlew > this.learnedSlewLimitKfs * 0.88 && this.observedMinTripSlew === null) {
          this.learnedSlewLimitKfs = Math.min(4.5, Math.max(this.learnedSlewLimitKfs, telemetry.peakSlew * 1.15));
        } else if (this.observedMinTripSlew !== null && telemetry.peakSlew > this.learnedSlewLimitKfs * 0.92) {
          this.learnedSlewLimitKfs = 0.5 * (this.learnedSlewLimitKfs + Math.min(this.observedMinTripSlew * 0.95, telemetry.peakSlew * 1.05));
        }
      }
    } else if (voteKey === 'slew_trip') {
      const est = this.getCalibratedPhysics(patch).calSlewKfs;
      this.learnedSlewLimitKfs = Math.max(0.28, Math.min(this.learnedSlewLimitKfs * 0.86, est * 0.88));
    }

    // 2. Out-of-sample Pre-Vote Oracle Accuracy (scores Image & Sound modality predictions!)
    if (this.votes.length >= 1) {
      let actualTarget;
      let predTargetProb;
      if (voteKey === 'img_only' || voteKey === 'disjoint' || voteKey === 'jaggy') {
        actualTarget = meta.image > 0 ? 1 : 0;
        predTargetProb = prePred.imgProb;
      } else if (voteKey === 'snd_only' || voteKey === 'harsh_snd') {
        actualTarget = meta.sound > 0 ? 1 : 0;
        predTargetProb = prePred.sndProb;
      } else {
        actualTarget = meta.isPositive ? 1 : 0;
        predTargetProb = prePred.coolProb;
      }
      const hit = (predTargetProb >= 0.50 ? 1 : 0) === actualTarget ? 1 : 0;
      const brier = (predTargetProb - actualTarget) * (predTargetProb - actualTarget);
      this.oracleOutcomes.push({ hit, brier, predProb: predTargetProb, actualPos: actualTarget, voteKey });
      this.lastOracleFeedback = {
        guessedPositive: prePred.coolProb >= 0.50,
        coolProbPct: Math.round(prePred.coolProb * 100),
        imgProbPct: Math.round(prePred.imgProb * 100),
        sndProbPct: Math.round(prePred.sndProb * 100),
        safeProbPct: Math.round(prePred.safeProb * 100),
        hit: Boolean(hit),
      };
    }

    // 3. Update Image, Sound, and Galvo Safety Bayesian Heads
    const phi = this.encodeBasis(patch);
    this.imageHead.update(phi, meta.image, meta.imgW);
    this.soundHead.update(phi, meta.sound, meta.sndW);
    this.safetyHead.update(phi, meta.safety, meta.safW);

    // 4. Update SafeOpt Walk Anchor & Split-Modality Pivot
    this._recordVarCoverage(patch);
    this.nextSplitPivot = meta.splitPivot;

    if (meta.isPositive && meta.isSafe) {
      this.lastSafePatch = clonePatch(patch);
      this.walkAnchor = clonePatch(patch);
      const jointScore = 0.5 * meta.image + 0.5 * meta.sound;
      this._insertElite(patch, jointScore);
      this.trustRadius = Math.min(0.44, this.trustRadius * 1.06);
    } else if (voteKey === 'img_only' || voteKey === 'snd_only') {
      // Keep the patch as walkAnchor so we preserve the winning modality and mutate the losing modality!
      this.lastSafePatch = clonePatch(patch);
      this.walkAnchor = clonePatch(patch);
      this.trustRadius = Math.min(0.38, Math.max(0.20, this.trustRadius));
    } else if (!meta.isSafe) {
      this.walkAnchor = clonePatch(this.lastSafePatch);
      this.trustRadius = Math.max(0.16, this.trustRadius * 0.78);
    } else {
      if (this.safeElites.length > 0) {
        this.walkAnchor = clonePatch(this.safeElites[0].patch);
      }
      this.trustRadius = Math.min(0.46, this.trustRadius * 1.08);
    }

    // 5. Measure Posterior Weight Cosine Stability across Image + Sound heads
    const curWeights = new Float64Array(this.basisDim * 2);
    curWeights.set(this.imageHead.weights, 0);
    curWeights.set(this.soundHead.weights, this.basisDim);
    if (this.lastOptimumVec && this.lastOptimumVec.length === curWeights.length) {
      let dot = 0;
      let nA = 0;
      let nB = 0;
      for (let i = 0; i < curWeights.length; i++) {
        const a = curWeights[i];
        const b = this.lastOptimumVec[i];
        dot += a * b;
        nA += a * a;
        nB += b * b;
      }
      const cosSim = (nA > 1e-8 && nB > 1e-8) ? dot / Math.sqrt(nA * nB) : 0;
      // Map cosine similarity [0.75 .. 1.0] -> [0 .. 1] stability
      const stepStability = Math.max(0, Math.min(1, (cosSim - 0.75) / 0.23));
      this.optimumStability = 0.55 * this.optimumStability + 0.45 * stepStability;
    }
    this.lastOptimumVec = curWeights;

    const conv = this.getConvergenceMetrics();
    const record = {
      trajectoryId: this.trajectoryId,
      step: this.votes.length + 1,
      vote: voteKey,
      imageReward: meta.image,
      soundReward: meta.sound,
      safety: meta.safety,
      patch,
      telemetry,
      preVotePrediction: {
        coolProb: Number(prePred.coolProb.toFixed(3)),
        imgProb: Number(prePred.imgProb.toFixed(3)),
        sndProb: Number(prePred.sndProb.toFixed(3)),
        safeProb: Number(prePred.safeProb.toFixed(3)),
        estSlewKfs: Number(prePred.estSlewKfs.toFixed(3)),
      },
      oracleHit: this.lastOracleFeedback ? this.lastOracleFeedback.hit : null,
      convergence: conv,
    };
    this.votes.push(record);
    return record;
  }

  /**
   * Undo the last vote in this isolated trajectory, rebuilding exact posteriors cleanly in <0.5ms.
   */
  undoLastVote() {
    if (this.votes.length === 0) return false;
    const remaining = this.votes.slice(0, -1).map((v) => ({
      vote: v.vote,
      patch: clonePatch(v.patch),
      telemetry: v.telemetry ? { ...v.telemetry } : null,
    }));
    this._initCleanTrajectoryState();
    this.replayHistory(remaining);
    return true;
  }

  proposePatch({ mode = 'active', commit = true } = {}) {
    const nCandidates = mode === 'exploit' ? 160 : 210;
    const voteCount = this.votes.length;
    const kappa = mode === 'exploit' ? 0.12 : Math.max(0.45, 1.35 - voteCount * 0.03);
    const safetyFloor = mode === 'exploit' ? 0.68 : 0.46;
    const splitPivot = mode === 'active' ? this.nextSplitPivot : null;

    const underCovWeight = new Float64Array(DRONE_VAR_SPECS.length);
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      const spec = DRONE_VAR_SPECS[i];
      if (this.pinned[spec.key]) {
        underCovWeight[i] = 0;
        continue;
      }
      const span = spec.type === 'bool'
        ? (this.varMaxSeen[i] > this.varMinSeen[i] ? 1 : 0)
        : Math.max(0, this.varMaxSeen[i] - this.varMinSeen[i]);
      const touchFactor = 1 / (1 + this.varTouchCount[i] * 0.35);
      let w = Math.max(0.15, (1 - span * 0.85) * 0.65 + touchFactor * 0.35);

      // Intelligent split-modality pivot boost!
      if (splitPivot === 'fix_sound') {
        w *= spec.modality === 'sound' ? 2.2 : spec.modality === 'both' ? 1.2 : 0.18;
      } else if (splitPivot === 'fix_image') {
        w *= spec.modality === 'image' ? 2.2 : spec.modality === 'both' ? 1.2 : 0.18;
      }
      underCovWeight[i] = w;
    }

    let bestPatch = null;
    let bestScore = -1e9;
    let fallbackPatch = null;
    let fallbackSafety = -1e9;

    for (let c = 0; c < nCandidates; c++) {
      let base = this.walkAnchor;
      if (!splitPivot && this.safeElites.length > 1 && c % 4 === 1) {
        const eIdx = Math.floor(this.rng() * Math.min(4, this.safeElites.length));
        base = this.safeElites[eIdx].patch;
      } else if (!splitPivot && mode === 'active' && this.seedPatches.length > 0 && c % 9 === 0 && voteCount < 10) {
        const sIdx = Math.floor(this.rng() * this.seedPatches.length);
        base = this._enforcePinsAndCaps(this.seedPatches[sIdx]);
      }

      const strategy = splitPivot
        ? 'sparse'
        : mode === 'exploit'
          ? (c < 100 ? 'sparse' : 'full')
          : (c < 90 ? 'sparse' : c < 165 ? 'full' : 'expander');

      const cand = this._mutateCandidate(base, strategy, underCovWeight);
      const distFromCurrent = this._normalizedDistance(cand, this.currentPatch);
      if (commit && distFromCurrent < 0.05) continue;

      const pred = this.predictPatch(cand);
      if (pred.safeProb > fallbackSafety) {
        fallbackSafety = pred.safeProb;
        fallbackPatch = cand;
      }

      if (pred.safeProb < safetyFloor || pred.slewRatio > (mode === 'exploit' ? 0.88 : 0.98)) {
        continue;
      }

      let covBonus = 0;
      if (mode === 'active') {
        for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
          if (this.pinned[DRONE_VAR_SPECS[i].key]) continue;
          const u = varToUnit01(cand, DRONE_VAR_SPECS[i], this.gainCeiling);
          if (u < this.varMinSeen[i] || u > this.varMaxSeen[i]) {
            covBonus += 0.022 * Math.min(1.5, underCovWeight[i]);
          }
        }
      }

      const boundaryBonus = (mode === 'active' && pred.slewRatio > 0.62 && pred.slewRatio < 0.93)
        ? 0.24 * pred.safetyStd
        : 0;
      const walkCoherence = distFromCurrent > 0.55 ? -0.18 * (distFromCurrent - 0.55) : 0;

      let noveltyPenalty = 0;
      if (mode === 'exploit' && this.votes.length > 0) {
        let minSeenDist = 1e9;
        for (let v = Math.max(0, this.votes.length - 16); v < this.votes.length; v++) {
          const d = this._normalizedDistance(cand, this.votes[v].patch);
          if (d < minSeenDist) minSeenDist = d;
        }
        if (minSeenDist < 0.12) noveltyPenalty = (0.12 - minSeenDist) * 2.5;
      }

      const acq = (
        pred.rewardMean +
        kappa * pred.rewardStd +
        0.32 * Math.log(Math.max(0.05, pred.safeProb)) +
        covBonus +
        boundaryBonus +
        walkCoherence -
        noveltyPenalty
      );

      if (acq > bestScore) {
        bestScore = acq;
        bestPatch = cand;
      }
    }

    const chosen = bestPatch || fallbackPatch || clonePatch(this.lastSafePatch);
    if (commit) {
      this.prevPatch = clonePatch(this.currentPatch);
      this.currentPatch = clonePatch(chosen);
      this.pendingPrediction = this.predictPatch(this.currentPatch);
    }
    return chosen;
  }

  getEmergencySafePatch() {
    const safe = this._enforcePinsAndCaps(clonePatch(this.lastSafePatch));
    safe.galvoCutoff = Math.min(safe.galvoCutoff ?? 1200, 1050);
    safe.jawari = Math.min(safe.jawari ?? 0.3, 0.45);
    safe.sitarBite = Math.min(safe.sitarBite ?? 0.35, 0.50);
    this.prevPatch = clonePatch(this.currentPatch);
    this.currentPatch = clonePatch(safe);
    this.pendingPrediction = this.predictPatch(this.currentPatch);
    return safe;
  }

  getTransitionDiffs(maxItems = 4) {
    const diffs = [];
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      const spec = DRONE_VAR_SPECS[i];
      const uPrev = varToUnit01(this.prevPatch, spec, this.gainCeiling);
      const uCurr = varToUnit01(this.currentPatch, spec, this.gainCeiling);
      let delta = Math.abs(uCurr - uPrev);
      if (spec.type === 'circular') delta = Math.min(delta, 1 - delta) * 2;
      const vPrev = getPatchVar(this.prevPatch, spec);
      const vCurr = getPatchVar(this.currentPatch, spec);
      if (vPrev !== vCurr && delta > 0.03) {
        diffs.push({
          key: spec.key,
          label: spec.label,
          modality: spec.modality,
          delta,
          from: this._formatVarShort(spec, vPrev),
          to: this._formatVarShort(spec, vCurr),
        });
      }
    }
    diffs.sort((a, b) => b.delta - a.delta);
    return diffs.slice(0, maxItems);
  }

  getConvergenceMetrics() {
    const n = this.votes.length;
    const meanStd = this._computeValidationMeanStd();
    const rawCollapse = 1 - meanStd / Math.max(1e-6, this.initialMeanStd);
    const uncertaintyCollapse = Math.max(0, Math.min(1, rawCollapse / 0.35));

    const recent = this.oracleOutcomes.slice(-10);
    let oracleAccuracy = 0.5;
    let brierSkill = 0;
    if (recent.length > 0) {
      let hits = 0;
      let brierSum = 0;
      for (const o of recent) {
        hits += o.hit;
        brierSum += o.brier;
      }
      oracleAccuracy = hits / recent.length;
      brierSkill = Math.max(0, Math.min(1, 1 - (brierSum / recent.length) / 0.25));
    }
    const calibrationScore = recent.length > 0
      ? Math.max(0, Math.min(1, ((oracleAccuracy - 0.35) / 0.50) * 0.65 + brierSkill * 0.35))
      : 0;

    let covSum = 0;
    let unpinnedCount = 0;
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      const spec = DRONE_VAR_SPECS[i];
      if (this.pinned[spec.key]) continue;
      unpinnedCount++;
      const span = spec.type === 'bool'
        ? (this.varMaxSeen[i] > this.varMinSeen[i] ? 1 : 0)
        : Math.min(1, (this.varMaxSeen[i] - this.varMinSeen[i]) / 0.45);
      covSum += span;
    }
    const variableCoverage = unpinnedCount > 0 ? covSum / unpinnedCount : 1;

    const sampleGate = Math.min(1, n / 14);
    const rawComposite = (
      0.32 * uncertaintyCollapse +
      0.34 * calibrationScore +
      0.18 * variableCoverage +
      0.16 * this.optimumStability
    );
    const score = Math.max(0, Math.min(1, rawComposite * sampleGate));
    const pct = Math.round(score * 100);

    const isConverged = n >= 12 && pct >= 76 && oracleAccuracy >= 0.70;
    let phase = 'SEEDING ANCHOR';
    if (isConverged) phase = 'CONVERGED ✦';
    else if (pct >= 58) phase = 'LOCKING AV PARETO';
    else if (pct >= 28) phase = 'ACTIVE SAFEOPT WALK';
    else if (n >= 2) phase = 'MAPPING SLEW & AV';

    return {
      votes: n,
      pct,
      isConverged,
      phase,
      uncertaintyCollapsePct: Math.round(uncertaintyCollapse * 100),
      oracleAccuracyPct: Math.round(oracleAccuracy * 100),
      variableCoveragePct: Math.round(variableCoverage * 100),
      optimumStabilityPct: Math.round(this.optimumStability * 100),
      learnedSlewLimitKfs: Number(this.learnedSlewLimitKfs.toFixed(2)),
      unpinnedCount,
    };
  }

  /**
   * Per-variable learned sensitivity across BOTH Image and Sound heads!
   */
  getVariableDrivers() {
    let k = 1;
    const drivers = [];
    for (let s = 0; s < DRONE_VAR_SPECS.length; s++) {
      const spec = DRONE_VAR_SPECS[s];
      let wImg = 0;
      let wSnd = 0;
      let wSaf = 0;
      if (spec.key === 'tuningIdx') {
        wImg = (this.imageHead.weights[k] + this.imageHead.weights[k + 2]) / 2;
        wSnd = (this.soundHead.weights[k] + this.soundHead.weights[k + 2]) / 2;
        wSaf = this.safetyHead.weights[k + 1];
        k += 3;
      } else if (spec.key === 'tonicRef') {
        wImg = this.imageHead.weights[k + 1];
        wSnd = this.soundHead.weights[k];
        wSaf = this.safetyHead.weights[k];
        k += 2;
      } else if (spec.type === 'circular') {
        wImg = Math.hypot(this.imageHead.weights[k], this.imageHead.weights[k + 1]);
        wSnd = Math.hypot(this.soundHead.weights[k], this.soundHead.weights[k + 1]);
        wSaf = Math.hypot(this.safetyHead.weights[k], this.safetyHead.weights[k + 1]);
        k += 2;
      } else {
        wImg = this.imageHead.weights[k];
        wSnd = this.soundHead.weights[k];
        wSaf = this.safetyHead.weights[k];
        k += 1;
      }
      const wJoint = this.avBalance * wImg + (1 - this.avBalance) * wSnd;
      drivers.push({
        key: spec.key,
        label: spec.label,
        group: spec.group,
        modality: spec.modality,
        pinned: Boolean(this.pinned[spec.key]),
        imageWeight: Number(wImg.toFixed(3)),
        soundWeight: Number(wSnd.toFixed(3)),
        rewardWeight: Number(wJoint.toFixed(3)),
        safetyWeight: Number(wSaf.toFixed(3)),
        touches: this.varTouchCount[s],
        coveragePct: Math.round(
          (spec.type === 'bool'
            ? (this.varMaxSeen[s] > this.varMinSeen[s] ? 1 : 0)
            : Math.max(0, this.varMaxSeen[s] - this.varMinSeen[s])) * 100
        ),
      });
    }
    return drivers;
  }

  buildSummaryReport() {
    const conv = this.getConvergenceMetrics();
    const drivers = this.getVariableDrivers();
    const topDrivers = [...drivers]
      .sort((a, b) => Math.abs(b.rewardWeight) - Math.abs(a.rewardWeight))
      .slice(0, 10);
    const topBanger = this.proposePatch({ mode: 'exploit', commit: false });
    const topPred = this.predictPatch(topBanger);

    return {
      trajectoryId: this.trajectoryId,
      trajectoryName: this.trajectoryName,
      avBalance: this.avBalance,
      convergence: conv,
      gainCeiling: this.gainCeiling,
      slewCalibScale: Number(this.slewCalibScale.toFixed(3)),
      learnedSlewLimitKfs: Number(this.learnedSlewLimitKfs.toFixed(3)),
      topDrivers,
      recommendedPatch: topBanger,
      recommendedPrediction: {
        coolProb: Number(topPred.coolProb.toFixed(3)),
        imgProb: Number(topPred.imgProb.toFixed(3)),
        sndProb: Number(topPred.sndProb.toFixed(3)),
        safeProb: Number(topPred.safeProb.toFixed(3)),
        estSlewKfs: Number(topPred.estSlewKfs.toFixed(3)),
      },
      eliteCount: this.safeElites.length,
    };
  }

  replayHistory(voteRecords) {
    if (!Array.isArray(voteRecords) || voteRecords.length === 0) return;
    for (const rec of voteRecords) {
      if (rec && rec.patch && rec.vote && rec.vote in VOTE_TYPES) {
        this.recordVote(rec.vote, rec.patch, rec.telemetry || null);
      }
    }
    this.pendingPrediction = this.predictPatch(this.currentPatch);
  }

  _mutateCandidate(basePatch, strategy, underCovWeight) {
    const cand = this._enforcePinsAndCaps(clonePatch(basePatch));
    const r = strategy === 'expander' ? Math.min(0.52, this.trustRadius * 1.35) : this.trustRadius;

    const unpinnedIndices = [];
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      if (!this.pinned[DRONE_VAR_SPECS[i].key]) unpinnedIndices.push(i);
    }
    if (unpinnedIndices.length === 0) return cand;

    let activeSet = unpinnedIndices;
    if (strategy === 'sparse') {
      const kCount = Math.min(unpinnedIndices.length, 5 + Math.floor(this.rng() * 5));
      const picked = new Set();
      let maxW = 0.01;
      for (const idx of unpinnedIndices) {
        if (underCovWeight[idx] > maxW) maxW = underCovWeight[idx];
      }
      for (let t = 0; t < kCount * 4 && picked.size < kCount; t++) {
        const idx = unpinnedIndices[Math.floor(this.rng() * unpinnedIndices.length)];
        if (this.rng() < (underCovWeight[idx] / maxW) * 0.85 + 0.12) picked.add(idx);
      }
      if (picked.size === 0) picked.add(unpinnedIndices[0]);
      activeSet = Array.from(picked);
    }

    for (const i of activeSet) {
      const spec = DRONE_VAR_SPECS[i];
      const curVal = getPatchVar(cand, spec);

      if (spec.type === 'bool') {
        const flipProb = strategy === 'full' ? 0.22 : 0.42;
        if (this.rng() < flipProb) {
          const nextBool = spec.preferTrue ? this.rng() < spec.preferTrue : !curVal;
          setPatchVar(cand, spec, nextBool);
        }
      } else if (spec.type === 'categorical') {
        const mutProb = strategy === 'full' ? 0.28 : 0.55;
        if (this.rng() < mutProb) {
          const curIdx = Math.max(0, spec.values.indexOf(curVal));
          const hop = this.rng() < 0.65
            ? curIdx + (this.rng() < 0.5 ? -1 : 1) * (1 + Math.floor(this.rng() * 2))
            : Math.floor(this.rng() * spec.values.length);
          const wrapped = ((hop % spec.values.length) + spec.values.length) % spec.values.length;
          setPatchVar(cand, spec, spec.values[wrapped]);
        }
      } else if (spec.type === 'circular') {
        const degDelta = randn(this.rng) * r * 150;
        const nextDeg = Math.round((((Number(curVal) || 0) + degDelta) % 360 + 360) % 360);
        setPatchVar(cand, spec, nextDeg);
      } else {
        const hi = spec.safetyCapped ? Math.max(spec.min + 0.05, this.gainCeiling) : spec.max;
        const uCur = varToUnit01(cand, spec, this.gainCeiling);
        let uNext = uCur + randn(this.rng) * r;
        if (uNext < 0) uNext = Math.min(1, -uNext * 0.6);
        if (uNext > 1) uNext = Math.max(0, 1 - (uNext - 1) * 0.6);

        const rawNext = spec.logScale
          ? Math.exp(Math.log(spec.min) + uNext * (Math.log(hi) - Math.log(spec.min)))
          : spec.min + uNext * (hi - spec.min);
        setPatchVar(cand, spec, quantize(rawNext, spec.step, spec.min, hi));
      }
    }

    return this._enforcePinsAndCaps(cand);
  }

  _enforcePinsAndCaps(patch) {
    for (const spec of DRONE_VAR_SPECS) {
      if (this.pinned[spec.key]) {
        setPatchVar(patch, spec, getPatchVar(this.lastSafePatch, spec));
      }
    }
    if (patch.gain > this.gainCeiling) {
      patch.gain = quantize(this.gainCeiling, 0.01, 0.2, 1.5);
    }
    return patch;
  }

  _recordVarCoverage(patch) {
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      const spec = DRONE_VAR_SPECS[i];
      const u = varToUnit01(patch, spec, this.gainCeiling);
      if (u < this.varMinSeen[i]) this.varMinSeen[i] = u;
      if (u > this.varMaxSeen[i]) this.varMaxSeen[i] = u;
      if (this.prevPatch && getPatchVar(patch, spec) !== getPatchVar(this.prevPatch, spec)) {
        this.varTouchCount[i]++;
      }
    }
  }

  _insertElite(patch, score) {
    this.safeElites.push({ patch: clonePatch(patch), score });
    this.safeElites.sort((a, b) => b.score - a.score);
    if (this.safeElites.length > 8) this.safeElites.length = 8;
  }

  _patchToUnitVector(patch) {
    const v = new Float64Array(DRONE_VAR_SPECS.length);
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      v[i] = varToUnit01(patch, DRONE_VAR_SPECS[i], this.gainCeiling);
    }
    return v;
  }

  _normalizedDistance(pA, pB) {
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
      const spec = DRONE_VAR_SPECS[i];
      if (this.pinned[spec.key]) continue;
      let d = Math.abs(varToUnit01(pA, spec, this.gainCeiling) - varToUnit01(pB, spec, this.gainCeiling));
      if (spec.type === 'circular') d = Math.min(d, 1 - d) * 2;
      sumSq += d * d;
      count++;
    }
    return count > 0 ? Math.sqrt(sumSq / count) : 0;
  }

  _buildValidationSet(templatePatch, count) {
    const valRng = mulberry32(0xc0ffee42);
    const phis = [];
    for (let c = 0; c < count; c++) {
      const p = clonePatch(templatePatch);
      for (let i = 0; i < DRONE_VAR_SPECS.length; i++) {
        const spec = DRONE_VAR_SPECS[i];
        if (this.pinned[spec.key]) continue;
        if (spec.type === 'bool') {
          setPatchVar(p, spec, valRng() < 0.5);
        } else if (spec.type === 'categorical') {
          setPatchVar(p, spec, spec.values[Math.floor(valRng() * spec.values.length)]);
        } else if (spec.type === 'circular') {
          setPatchVar(p, spec, Math.floor(valRng() * 360));
        } else {
          const hi = spec.safetyCapped ? Math.max(spec.min + 0.05, this.gainCeiling) : spec.max;
          const u = valRng();
          const raw = spec.logScale
            ? Math.exp(Math.log(spec.min) + u * (Math.log(hi) - Math.log(spec.min)))
            : spec.min + u * (hi - spec.min);
          setPatchVar(p, spec, quantize(raw, spec.step, spec.min, hi));
        }
      }
      phis.push(this.encodeBasis(p));
    }
    return phis;
  }

  _computeValidationMeanStd() {
    let sum = 0;
    for (let i = 0; i < this.validationPhis.length; i++) {
      const img = this.imageHead.predict(this.validationPhis[i]);
      const snd = this.soundHead.predict(this.validationPhis[i]);
      const saf = this.safetyHead.predict(this.validationPhis[i]);
      sum += 0.35 * img.std + 0.35 * snd.std + 0.30 * saf.std;
    }
    return sum / Math.max(1, this.validationPhis.length);
  }

  _formatVarShort(spec, val) {
    if (spec.type === 'bool') return val ? 'ON' : 'OFF';
    if (spec.key === 'tuningIdx') return `R${val}`;
    if (spec.type === 'float') return Number(val).toFixed(2);
    if (spec.type === 'circular' || spec.key === 'xySkew') return `${Math.round(Number(val))}°`;
    if (spec.key === 'galvoCutoff') return `${Math.round(Number(val))}Hz`;
    if (spec.eqIndex !== undefined) return `${Math.round(Number(val))}dB`;
    return String(val);
  }
}

/**
 * Multi-Session Isolated Trajectory & Ensemble Manager.
 *
 * Keeps every trajectory's Bayesian posteriors 100% isolated (so dropping or ignoring
 * a hated trajectory has zero effect on any other trajectory) and deals from arbitrary
 * Ensemble subsets via:
 *   - 'specialist': Cycles / Thompson-samples distinct converged specialists without muddy averaging
 *   - 'consensus':  Finds Pareto patches jointly endorsed by ALL ensemble members under strictest galvo safety
 *   - 'committee':  Query-by-Committee active learning — probes safe regions where members disagree most
 */
export class DroneTrajectoryEnsemble {
  /**
   * @param {{
   *   initialPatch: Record<string, any>,
   *   seedPatches?: Record<string, any>[],
   * }} opts
   */
  constructor({ initialPatch, seedPatches = [] }) {
    this.defaultAnchor = clonePatch(initialPatch);
    this.seedPatches = seedPatches.map((sp) => ({
      ...clonePatch(initialPatch),
      ...clonePatch(sp),
    }));
    /** @type {Map<string, DroneActiveLearner>} */
    this.learners = new Map();
    this.activeTrajectoryId = '';
    this.avBalance = 0.5;
    this.gainCeiling = Math.max(0.35, Number(initialPatch.gain ?? 0.85));
    this.specialistCursor = 0;

    // Create initial default isolated trajectory
    const first = this.upsertTrajectory({
      id: `traj_local_1`,
      name: 'Trajectory #1',
      anchorPatch: initialPatch,
      votes: [],
    });
    this.activeTrajectoryId = first.trajectoryId;
  }

  get activeLearner() {
    let l = this.learners.get(this.activeTrajectoryId);
    if (!l) {
      const first = this.learners.values().next().value;
      if (first) {
        this.activeTrajectoryId = first.trajectoryId;
        return first;
      }
      l = this.upsertTrajectory({ id: 'traj_local_1', name: 'Trajectory #1', votes: [] });
      this.activeTrajectoryId = l.trajectoryId;
    }
    return l;
  }

  /**
   * Hydrate or update an isolated trajectory from server JSON record.
   */
  upsertTrajectory(trajObj) {
    const id = String(trajObj.id || `traj_${Date.now()}`);
    const anchor = trajObj.anchorPatch ? clonePatch(trajObj.anchorPatch) : clonePatch(this.defaultAnchor);
    let savedCeil = this.gainCeiling;
    if (trajObj.summary && typeof trajObj.summary.gainCeiling === 'number') {
      savedCeil = Math.max(savedCeil, trajObj.summary.gainCeiling);
    }
    if (Array.isArray(trajObj.votes)) {
      for (const v of trajObj.votes) {
        if (v && v.patch && typeof v.patch.gain === 'number') {
          savedCeil = Math.max(savedCeil, v.patch.gain);
        }
      }
    }
    this.gainCeiling = Math.min(1.5, savedCeil);
    const learner = new DroneActiveLearner({
      trajectoryId: id,
      trajectoryName: trajObj.name || id,
      initialPatch: anchor,
      seedPatches: this.seedPatches,
      inheritedSlewLimitKfs: trajObj.inheritedSlewLimitKfs ?? null,
      avBalance: (trajObj.summary && typeof trajObj.summary.avBalance === 'number')
        ? trajObj.summary.avBalance
        : this.avBalance,
    });
    learner.setGainCeiling(this.gainCeiling);
    if (Array.isArray(trajObj.votes) && trajObj.votes.length > 0) {
      learner.replayHistory(trajObj.votes);
    }
    this.learners.set(id, learner);
    return learner;
  }

  /**
   * Synchronize entire fleet of isolated trajectories from `/api/rlxf/state`.
   */
  hydrateFleet({ trajectories = [], activeTrajectoryId = null }) {
    if (!Array.isArray(trajectories) || trajectories.length === 0) return;
    this.learners.clear();
    for (const t of trajectories) {
      this.upsertTrajectory(t);
    }
    if (activeTrajectoryId && this.learners.has(activeTrajectoryId)) {
      this.activeTrajectoryId = activeTrajectoryId;
    } else {
      const last = trajectories[trajectories.length - 1];
      this.activeTrajectoryId = last.id;
    }
  }

  selectTrajectory(id) {
    if (this.learners.has(id)) {
      this.activeTrajectoryId = id;
      return this.learners.get(id);
    }
    return this.activeLearner;
  }

  /**
   * Completely purge a hated trajectory from memory so it has ZERO effect on anything.
   */
  discardTrajectory(id) {
    this.learners.delete(id);
    if (this.learners.size === 0) {
      const fresh = this.upsertTrajectory({
        id: `traj_${Date.now().toString(36)}`,
        name: 'Fresh Trajectory',
        anchorPatch: this.defaultAnchor,
        votes: [],
      });
      this.activeTrajectoryId = fresh.trajectoryId;
    } else if (this.activeTrajectoryId === id) {
      const arr = Array.from(this.learners.keys());
      this.activeTrajectoryId = arr[arr.length - 1];
    }
    return this.activeLearner;
  }

  setAvBalanceAll(balance01) {
    this.avBalance = Math.max(0, Math.min(1, Number(balance01)));
    for (const l of this.learners.values()) {
      l.setAvBalance(this.avBalance);
    }
  }

  setGainCeilingAll(maxGain) {
    this.gainCeiling = Math.max(0.2, Math.min(1.5, Number(maxGain) || 0.85));
    for (const l of this.learners.values()) {
      l.setGainCeiling(this.gainCeiling);
    }
  }

  setPinnedAll(key, isPinned) {
    for (const l of this.learners.values()) {
      l.setPinned(key, isPinned);
    }
  }

  /**
   * Deal a candidate from an Ensemble Set of selected isolated trajectories!
   *
   * @param {{
   *   memberIds: string[],
   *   strategy?: 'specialist' | 'consensus' | 'committee',
   *   mode?: 'exploit' | 'active',
   * }} opts
   */
  dealFromEnsemble({ memberIds, strategy = 'specialist', mode = 'exploit' }) {
    const members = memberIds
      .map((id) => this.learners.get(id))
      .filter((l) => l !== undefined);

    if (members.length === 0) {
      const active = this.activeLearner;
      const patch = active.proposePatch({ mode, commit: true });
      return {
        patch,
        sourceTrajectoryId: active.trajectoryId,
        sourceTrajectoryName: active.trajectoryName,
        strategy: 'single',
      };
    }

    if (members.length === 1 || strategy === 'specialist') {
      const picked = members[this.specialistCursor % members.length];
      this.specialistCursor++;
      const patch = picked.proposePatch({ mode, commit: true });
      // Sync active learner's prev/current view for smooth transition diffs & A/B compare
      const active = this.activeLearner;
      if (active !== picked) {
        active.prevPatch = clonePatch(active.currentPatch);
        active.currentPatch = clonePatch(patch);
      }
      return {
        patch,
        sourceTrajectoryId: picked.trajectoryId,
        sourceTrajectoryName: picked.trajectoryName,
        strategy: 'specialist',
      };
    }

    // Multi-trajectory Consensus or Query-by-Committee pool evaluation across all members
    const pool = [];
    const perMember = Math.max(24, Math.floor(140 / members.length));
    const strictSlewLimit = Math.min(...members.map((m) => m.learnedSlewLimitKfs));

    for (const m of members) {
      for (let i = 0; i < perMember; i++) {
        const base = m.safeElites.length > 0
          ? m.safeElites[i % m.safeElites.length].patch
          : m.walkAnchor;
        const weights = new Float64Array(DRONE_VAR_SPECS.length).fill(0.5);
        pool.push({
          cand: m._mutateCandidate(base, i % 2 === 0 ? 'sparse' : 'full', weights),
          origin: m,
        });
      }
    }

    let bestItem = null;
    let bestScore = -1e9;
    const active = this.activeLearner;

    for (const item of pool) {
      const { cand } = item;
      if (active._normalizedDistance(cand, active.currentPatch) < 0.05) continue;

      let minSafe = 1.0;
      let maxSlewRatio = 0;
      let sumReward = 0;
      let sumSqReward = 0;

      for (const m of members) {
        const p = m.predictPatch(cand, this.avBalance);
        if (p.safeProb < minSafe) minSafe = p.safeProb;
        const sr = p.estSlewKfs / Math.max(0.25, strictSlewLimit);
        if (sr > maxSlewRatio) maxSlewRatio = sr;
        sumReward += p.rewardMean;
        sumSqReward += p.rewardMean * p.rewardMean;
      }

      // Pessimistic hardware safety intersection: EVERY member must certify galvo safety!
      if (minSafe < (mode === 'exploit' ? 0.62 : 0.45) || maxSlewRatio > 0.92) {
        continue;
      }

      const meanReward = sumReward / members.length;
      const variance = Math.max(0, sumSqReward / members.length - meanReward * meanReward);
      const disagreementStd = Math.sqrt(variance);

      const score = strategy === 'committee'
        ? disagreementStd * 1.65 + meanReward * 0.35 + 0.25 * Math.log(minSafe)
        : meanReward - 0.35 * disagreementStd + 0.30 * Math.log(minSafe);

      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    }

    const chosenPatch = bestItem
      ? bestItem.cand
      : members[0].proposePatch({ mode: 'exploit', commit: false });
    const src = bestItem ? bestItem.origin : members[0];

    active.prevPatch = clonePatch(active.currentPatch);
    active.currentPatch = clonePatch(chosenPatch);
    active.pendingPrediction = active.predictPatch(active.currentPatch);

    return {
      patch: chosenPatch,
      sourceTrajectoryId: src.trajectoryId,
      sourceTrajectoryName: `${strategy === 'committee' ? 'QBC' : 'Consensus'} (${members.length} trajs)`,
      strategy,
    };
  }
}
