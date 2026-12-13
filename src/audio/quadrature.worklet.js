/**
 * Zero-allocation Quadrature Matrix Synthesizer AudioWorkletProcessor.
 * Provides smooth parameter interpolation and phase-coherent DC-coupled stereo X-Y output.
 */

const WAVE_SINE = 0;
const WAVE_SQUARE = 1;
const WAVE_TRIANGLE = 2;
const WAVE_SAWTOOTH = 3;

// Mapping codes: 0 => '0', 1 => 'k', 2 => '1-k', 3 => 'k-1'
const MAP_ZERO = 0;
const MAP_K = 1;
const MAP_ONE_MINUS_K = 2;
const MAP_K_MINUS_ONE = 3;

function evalMap(code, k) {
  if (code === MAP_K) return k;
  if (code === MAP_ONE_MINUS_K) return 1 - k;
  if (code === MAP_K_MINUS_ONE) return k - 1;
  return 0;
}

class QuadratureMatrixProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.f1Note = 9;
    this.f1Oct = 2;
    this.f1Semi = 0;
    this.f1PhaseDeg = 0;
    this.f2Note = 4;
    this.f2Oct = 3;
    this.f2Semi = 0;
    this.f2PhaseDeg = 0;
    this.kBase = 0.5;

    this.lfoWave = WAVE_SINE;
    this.lfoRate = 0.5;
    this.lfoDepth = 10;
    this.lfoF1Semi = false;
    this.lfoF1Phase = false;
    this.lfoF2Semi = false;
    this.lfoF2Phase = false;
    this.lfoK = false;

    this.mXSin1 = MAP_K;
    this.mXCos1 = MAP_ZERO;
    this.mXSin2 = MAP_ZERO;
    this.mXCos2 = MAP_ONE_MINUS_K;
    this.mYSin1 = MAP_ZERO;
    this.mYCos1 = MAP_K;
    this.mYSin2 = MAP_K_MINUS_ONE;
    this.mYCos2 = MAP_ZERO;

    // Shared rig polarity
    this.invertX = 1;
    this.invertY = 1;
    this.swapXY = false;

    // Continuous oscillator & LFO phases
    this.phase1 = 0;
    this.phase2 = 0;
    this.lfoPhase = 0;

    // Smoothed k & phase offsets to prevent zipper noise
    this.curK = 0.5;

    this.port.onmessage = (event) => {
      const m = event.data;
      if (!m) return;
      if (m.f1Note !== undefined) this.f1Note = m.f1Note;
      if (m.f1Oct !== undefined) this.f1Oct = m.f1Oct;
      if (m.f1Semi !== undefined) this.f1Semi = m.f1Semi;
      if (m.f1PhaseDeg !== undefined) this.f1PhaseDeg = m.f1PhaseDeg;
      if (m.f2Note !== undefined) this.f2Note = m.f2Note;
      if (m.f2Oct !== undefined) this.f2Oct = m.f2Oct;
      if (m.f2Semi !== undefined) this.f2Semi = m.f2Semi;
      if (m.f2PhaseDeg !== undefined) this.f2PhaseDeg = m.f2PhaseDeg;
      if (m.kBase !== undefined) this.kBase = m.kBase;
      if (m.lfoWave !== undefined) this.lfoWave = m.lfoWave;
      if (m.lfoRate !== undefined) this.lfoRate = m.lfoRate;
      if (m.lfoDepth !== undefined) this.lfoDepth = m.lfoDepth;
      if (m.lfoF1Semi !== undefined) this.lfoF1Semi = Boolean(m.lfoF1Semi);
      if (m.lfoF1Phase !== undefined) this.lfoF1Phase = Boolean(m.lfoF1Phase);
      if (m.lfoF2Semi !== undefined) this.lfoF2Semi = Boolean(m.lfoF2Semi);
      if (m.lfoF2Phase !== undefined) this.lfoF2Phase = Boolean(m.lfoF2Phase);
      if (m.lfoK !== undefined) this.lfoK = Boolean(m.lfoK);
      if (m.mXSin1 !== undefined) this.mXSin1 = m.mXSin1;
      if (m.mXCos1 !== undefined) this.mXCos1 = m.mXCos1;
      if (m.mXSin2 !== undefined) this.mXSin2 = m.mXSin2;
      if (m.mXCos2 !== undefined) this.mXCos2 = m.mXCos2;
      if (m.mYSin1 !== undefined) this.mYSin1 = m.mYSin1;
      if (m.mYCos1 !== undefined) this.mYCos1 = m.mYCos1;
      if (m.mYSin2 !== undefined) this.mYSin2 = m.mYSin2;
      if (m.mYCos2 !== undefined) this.mYCos2 = m.mYCos2;
      if (m.invertX !== undefined) this.invertX = m.invertX ? -1 : 1;
      if (m.invertY !== undefined) this.invertY = m.invertY ? -1 : 1;
      if (m.swapXY !== undefined) this.swapXY = Boolean(m.swapXY);
    };
  }

  /**
   * Zero-allocation per-block audio synthesis.
   * @param {Float32Array[][]} _inputs
   * @param {Float32Array[][]} outputs
   */
  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length < 2) return true;

    const outL = output[0];
    const outR = output[1];
    const frames = outL.length;
    const sr = sampleRate;
    const dt = 1 / sr;
    const twoPi = 6.283185307179586;
    const degToRad = 0.017453292519943295;
    const smoothAlpha = 1 - Math.exp(-dt / 0.008);

    let phase1 = this.phase1;
    let phase2 = this.phase2;
    let lfoPhase = this.lfoPhase;
    let curK = this.curK;

    const f1MidiBase = 12 + this.f1Oct * 12 + this.f1Note;
    const f2MidiBase = 12 + this.f2Oct * 12 + this.f2Note;
    const f1Semi = this.f1Semi;
    const f2Semi = this.f2Semi;
    const f1PhaseDeg = this.f1PhaseDeg;
    const f2PhaseDeg = this.f2PhaseDeg;
    const kBase = this.kBase;

    const lfoWave = this.lfoWave;
    const lfoStep = this.lfoRate * dt;
    const lfoDepth = this.lfoDepth;
    const lfoF1Semi = this.lfoF1Semi;
    const lfoF1Phase = this.lfoF1Phase;
    const lfoF2Semi = this.lfoF2Semi;
    const lfoF2Phase = this.lfoF2Phase;
    const lfoK = this.lfoK;
    const anyLfo = lfoF1Semi || lfoF1Phase || lfoF2Semi || lfoF2Phase || lfoK;

    // Hoist base frequencies & base phases out of the sample loop
    const baseStep1 = 440 * Math.pow(2, (f1MidiBase + f1Semi * 0.01 - 69) / 12) * twoPi * dt;
    const baseStep2 = 440 * Math.pow(2, (f2MidiBase + f2Semi * 0.01 - 69) / 12) * twoPi * dt;
    const basePo1 = f1PhaseDeg * degToRad;
    const basePo2 = f2PhaseDeg * degToRad;

    const mXSin1 = this.mXSin1, mXCos1 = this.mXCos1, mXSin2 = this.mXSin2, mXCos2 = this.mXCos2;
    const mYSin1 = this.mYSin1, mYCos1 = this.mYCos1, mYSin2 = this.mYSin2, mYCos2 = this.mYCos2;
    const invX = this.invertX * 0.5;
    const invY = this.invertY * 0.5;
    const swapXY = this.swapXY;

    for (let i = 0; i < frames; i++) {
      let lfoVal = 0;
      if (anyLfo) {
        lfoPhase += lfoStep;
        if (lfoPhase >= 1) lfoPhase -= 1;
        let lfoRaw = 0;
        if (lfoWave === WAVE_SINE) {
          lfoRaw = Math.sin(lfoPhase * twoPi);
        } else if (lfoWave === WAVE_SQUARE) {
          lfoRaw = lfoPhase < 0.5 ? 1 : -1;
        } else if (lfoWave === WAVE_TRIANGLE) {
          lfoRaw = lfoPhase < 0.25 ? lfoPhase * 4 : lfoPhase < 0.75 ? 2 - lfoPhase * 4 : lfoPhase * 4 - 4;
        } else if (lfoWave === WAVE_SAWTOOTH) {
          lfoRaw = 1 - 2 * lfoPhase;
        }
        lfoVal = lfoRaw * lfoDepth;
      } else {
        lfoPhase += lfoStep;
        if (lfoPhase >= 1) lfoPhase -= 1;
      }

      const step1 = lfoF1Semi
        ? 440 * Math.pow(2, (f1MidiBase + (f1Semi + lfoVal) * 0.01 - 69) / 12) * twoPi * dt
        : baseStep1;
      const step2 = lfoF2Semi
        ? 440 * Math.pow(2, (f2MidiBase + (f2Semi + lfoVal) * 0.01 - 69) / 12) * twoPi * dt
        : baseStep2;

      const po1 = lfoF1Phase ? basePo1 + lfoVal * degToRad : basePo1;
      const po2 = lfoF2Phase ? basePo2 + lfoVal * degToRad : basePo2;

      phase1 += step1;
      phase2 += step2;
      if (phase1 > 1e8) phase1 %= twoPi;
      if (phase2 > 1e8) phase2 %= twoPi;

      let tgtK = lfoK ? kBase + lfoVal * 0.01 : kBase;
      if (tgtK < 0) tgtK = 0; else if (tgtK > 1) tgtK = 1;
      curK += smoothAlpha * (tgtK - curK);

      const sin1 = Math.sin(phase1 + po1);
      const cos1 = Math.cos(phase1 + po1);
      const sin2 = Math.sin(phase2 + po2);
      const cos2 = Math.cos(phase2 + po2);

      const x =
        sin1 * evalMap(mXSin1, curK) +
        cos1 * evalMap(mXCos1, curK) +
        sin2 * evalMap(mXSin2, curK) +
        cos2 * evalMap(mXCos2, curK);

      const y =
        sin1 * evalMap(mYSin1, curK) +
        cos1 * evalMap(mYCos1, curK) +
        sin2 * evalMap(mYSin2, curK) +
        cos2 * evalMap(mYCos2, curK);

      let lx = x * invX;
      let ry = y * invY;
      if (swapXY) {
        const tmp = lx;
        lx = ry;
        ry = tmp;
      }
      outL[i] = lx;
      outR[i] = ry;
    }

    this.phase1 = phase1;
    this.phase2 = phase2;
    this.lfoPhase = lfoPhase;
    this.curK = curK;

    return true;
  }
}

registerProcessor('quadrature-matrix-processor', QuadratureMatrixProcessor);
