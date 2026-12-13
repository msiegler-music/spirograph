/**
 * Zero-allocation AudioWorkletProcessor for the Hypotrochoid X-Y Synthesizer.
 * Left channel = x / norm, Right channel = y / norm (DC-coupled X-Y phase coherent).
 */

const WAVE_SINE = 0;
const WAVE_SQUARE = 1;
const WAVE_TRIANGLE = 2;
const WAVE_SAWTOOTH = 3;
const WAVE_SPO2 = 4;

class HypotrochoidProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Target parameters
    this.targetR = 100;
    this.targetr = 60;
    this.targetd = 80;
    this.targetThetaPerSec = 110;

    // Smoothed parameters (for click-free transitions)
    this.curR = 100;
    this.curr = 60;
    this.curd = 80;
    this.curThetaPerSec = 110;

    // LFO enables
    this.lfoREnable = false;
    this.lforEnable = false;
    this.lfodEnable = false;

    // LFO config
    this.lfoWave = WAVE_SINE;
    this.lfoRate = 0.25;
    this.lfoDepth = 18;
    this.lfoOffset = 0;
    this.lfoDuty = 50;
    this.lfoBpm = 72;
    this.lfoDrive = 45;
    this.lfoSmooth = 0.85;

    // Shared rig polarity
    this.invertX = 1;
    this.invertY = 1;
    this.swapXY = false;

    // Continuous phases & SpO2 state
    this.theta = 0;
    this.lfoPhase = 0;
    this.spo2Smoothed = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.R !== undefined) this.targetR = msg.R;
      if (msg.r !== undefined) this.targetr = msg.r;
      if (msg.d !== undefined) this.targetd = msg.d;
      if (msg.thetaPerSec !== undefined) this.targetThetaPerSec = msg.thetaPerSec;
      if (msg.lfoREnable !== undefined) this.lfoREnable = msg.lfoREnable;
      if (msg.lforEnable !== undefined) this.lforEnable = msg.lforEnable;
      if (msg.lfodEnable !== undefined) this.lfodEnable = msg.lfodEnable;
      if (msg.lfoWave !== undefined) this.lfoWave = msg.lfoWave;
      if (msg.lfoRate !== undefined) this.lfoRate = msg.lfoRate;
      if (msg.lfoDepth !== undefined) this.lfoDepth = msg.lfoDepth;
      if (msg.lfoOffset !== undefined) this.lfoOffset = msg.lfoOffset;
      if (msg.lfoDuty !== undefined) this.lfoDuty = msg.lfoDuty;
      if (msg.lfoBpm !== undefined) this.lfoBpm = msg.lfoBpm;
      if (msg.lfoDrive !== undefined) this.lfoDrive = msg.lfoDrive;
      if (msg.lfoSmooth !== undefined) this.lfoSmooth = msg.lfoSmooth;
      if (msg.invertX !== undefined) this.invertX = msg.invertX ? -1 : 1;
      if (msg.invertY !== undefined) this.invertY = msg.invertY ? -1 : 1;
      if (msg.swapXY !== undefined) this.swapXY = Boolean(msg.swapXY);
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

    // Per-sample parameter smoothing (~5ms time constant)
    const paramAlpha = 1 - Math.exp(-dt / 0.005);

    // Precompute SpO2 smoothing alpha for this block
    const clampedSmooth = this.lfoSmooth < 0 ? 0 : this.lfoSmooth > 0.99 ? 0.99 : this.lfoSmooth;
    const spo2Alpha = clampedSmooth > 0 ? 1 - Math.pow(clampedSmooth, dt * 60) : 1;
    const dutyThreshold = this.lfoDuty < 0 ? 0 : this.lfoDuty > 100 ? 1 : this.lfoDuty / 100;

    let theta = this.theta;
    let lfoPhase = this.lfoPhase;
    let spo2Smoothed = this.spo2Smoothed;
    let curR = this.curR;
    let curr = this.curr;
    let curd = this.curd;
    let curThetaPerSec = this.curThetaPerSec;

    const targetR = this.targetR;
    const targetr = this.targetr;
    const targetd = this.targetd;
    const targetThetaPerSec = this.targetThetaPerSec;
    const lfoWave = this.lfoWave;
    const lfoRate = this.lfoRate;
    const lfoDepth = this.lfoDepth;
    const lfoOffset = this.lfoOffset;
    const lfoBpm = this.lfoBpm;
    const lfoDrive = this.lfoDrive;
    const lfoREnable = this.lfoREnable;
    const lforEnable = this.lforEnable;
    const lfodEnable = this.lfodEnable;
    const invX = this.invertX;
    const invY = this.invertY;
    const swapXY = this.swapXY;

    for (let i = 0; i < frames; i++) {
      curR += paramAlpha * (targetR - curR);
      curr += paramAlpha * (targetr - curr);
      curd += paramAlpha * (targetd - curd);
      curThetaPerSec += paramAlpha * (targetThetaPerSec - curThetaPerSec);

      // Advance LFO phase
      let lfoVal = 0;
      if (lfoWave === WAVE_SPO2) {
        lfoPhase += (lfoBpm / 60) * dt;
        if (lfoPhase >= 1) lfoPhase -= 1;
        const pSys = (lfoPhase - 0.14) / 0.055;
        const pDic = (lfoPhase - 0.36) / 0.085;
        let pulse = Math.exp(-(pSys * pSys)) + 0.42 * Math.exp(-(pDic * pDic));
        if (pulse > 1) pulse = 1;
        const target = pulse * lfoDrive;
        spo2Smoothed += spo2Alpha * (target - spo2Smoothed);
        lfoVal = spo2Smoothed;
      } else {
        lfoPhase += lfoRate * dt;
        if (lfoPhase >= 1) lfoPhase -= 1;
        let raw = 0;
        if (lfoWave === WAVE_SINE) {
          raw = Math.sin(lfoPhase * twoPi);
        } else if (lfoWave === WAVE_SQUARE) {
          raw = lfoPhase < dutyThreshold ? 1 : -1;
        } else if (lfoWave === WAVE_TRIANGLE) {
          raw = lfoPhase < 0.25 ? lfoPhase * 4 : lfoPhase < 0.75 ? 2 - lfoPhase * 4 : lfoPhase * 4 - 4;
        } else if (lfoWave === WAVE_SAWTOOTH) {
          raw = 1 - 2 * lfoPhase;
        }
        lfoVal = raw * lfoDepth + lfoOffset;
      }

      const R = lfoREnable ? curR + lfoVal : curR;
      const r = lforEnable ? curr + lfoVal : curr;
      const d = lfodEnable ? curd + lfoVal : curd;

      // Advance main hypotrochoid phase
      theta += curThetaPerSec * twoPi * dt;
      if (theta > 1e9) {
        theta %= twoPi;
      }

      if (r === 0) {
        outL[i] = 0;
        outR[i] = 0;
      } else {
        const diff = R - r;
        const ratio = diff / r;
        const x = diff * Math.cos(theta) + d * Math.cos(theta * ratio);
        const y = diff * Math.sin(theta) - d * Math.sin(theta * ratio);
        const norm = Math.abs(diff) + d || 1;
        let lx = (x / norm) * invX;
        let ry = (y / norm) * invY;
        if (swapXY) {
          const tmp = lx;
          lx = ry;
          ry = tmp;
        }
        outL[i] = lx;
        outR[i] = ry;
      }
    }

    this.theta = theta;
    this.lfoPhase = lfoPhase;
    this.spo2Smoothed = spo2Smoothed;
    this.curR = curR;
    this.curr = curr;
    this.curd = curd;
    this.curThetaPerSec = curThetaPerSec;

    return true;
  }
}

registerProcessor('hypotrochoid-processor', HypotrochoidProcessor);
