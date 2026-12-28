/**
 * Zero-allocation Calibration & Galvo Explainer AudioWorkletProcessor.
 *
 * Drives real DC-coupled stereo X-Y laser galvos (Left = X, Right = Y) across 3 modes:
 *  - mode 0 ('dc'):    Direct Etch-a-Sketch DC beam positioning (live X/Y voltage steering)
 *  - mode 1 ('path'):  Continuous vector path scanner (Etch-a-Sketch ribbon, Logo Turtle, ILDA patterns)
 *                      with corner-dwell vertex expansion
 *  - mode 2 ('waves'): Audio-rate Wave Building Blocks (1D lines, quadrature circle, Lissajous,
 *                      2-circle Spirograph epicycles, and sine/tri/square/saw slew comparison)
 *
 * All modes pass through the physical Galvo Simulator & Protection stage:
 *  - Smooth exponential gain glide
 *  - Per-sample Euclidean velocity slew-rate limiter (`slewLimit`)
 *  - Critically-damped 2nd-order spring-mass Galvo LPF (`galvoCutoff`)
 *  - Global rig orientation (`invertX`, `invertY`, `swapXY`)
 */

function evalWave(type, phase) {
  // phase in [0, 2*PI)
  if (type === 0) return 0.0;
  if (type === 1) return Math.sin(phase);
  const u = phase * 0.15915494309189535; // phase / (2*PI) in [0, 1)
  if (type === 2) {
    // Triangle
    return u < 0.25 ? u * 4.0 : (u < 0.75 ? 2.0 - u * 4.0 : u * 4.0 - 4.0);
  }
  if (type === 3) {
    // Square
    return u < 0.5 ? 1.0 : -1.0;
  }
  // Sawtooth
  return 1.0 - 2.0 * u;
}

class CalibrationGalvoProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // 0 = dc, 1 = path, 2 = waves
    this.mode = 1;

    // Direct DC target
    this.dcX = 0.0;
    this.dcY = 0.0;

    // Path scanner buffers (pre-allocated for zero GC inside process())
    const defaultLen = 256;
    this.rawX = new Float32Array(defaultLen);
    this.rawY = new Float32Array(defaultLen);
    for (let i = 0; i < defaultLen; i++) {
      const a = (i / defaultLen) * Math.PI * 2;
      this.rawX[i] = Math.cos(a) * 0.72;
      this.rawY[i] = Math.sin(a) * 0.72;
    }
    this.pathX = this.rawX;
    this.pathY = this.rawY;
    this.pathLen = defaultLen;
    this.cornerDwell = 2;
    this.extrasBuf = new Uint8Array(2048);
    this.dwellBufX = new Float32Array(8192);
    this.dwellBufY = new Float32Array(8192);
    this.scanPos = 0;
    this.scanHz = 42;

    // Wave Building Blocks state
    this.waveTypeX = 1; // 0=off, 1=sine, 2=tri, 3=square, 4=saw
    this.waveTypeY = 1;
    this.targetBaseHz = 110;
    this.curBaseHz = 110;
    this.ratioX = 1;
    this.ratioY = 1;
    this.targetPhaseX = 1.5707963267948966; // +90 deg (cosine)
    this.curPhaseX = 1.5707963267948966;
    this.targetPhaseY = 0.0;
    this.curPhaseY = 0.0;
    this.targetEpiAmp = 0.0;
    this.curEpiAmp = 0.0;
    this.epiRatio = -3;
    this.oscTheta = 0.0;

    // Galvo physical stage & output
    this.slewLimit = 0.018;
    this.galvoCutoff = 900;
    this.curGalvoCutoff = 900;
    this.gain = 0.80;
    this.curGain = 0.0;
    this.gainTauSec = 1.2;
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
      if (msg.type === 'path' && msg.x && msg.y && msg.x.length > 0) {
        this.rawX = msg.x;
        this.rawY = msg.y;
        this.rebuildDwellPath();
      } else if (msg.type === 'dc') {
        if (msg.x !== undefined) this.dcX = Math.max(-1, Math.min(1, msg.x));
        if (msg.y !== undefined) this.dcY = Math.max(-1, Math.min(1, msg.y));
      } else if (msg.type === 'params') {
        if (msg.mode !== undefined) this.mode = msg.mode | 0;
        if (msg.dcX !== undefined) this.dcX = Math.max(-1, Math.min(1, msg.dcX));
        if (msg.dcY !== undefined) this.dcY = Math.max(-1, Math.min(1, msg.dcY));
        if (msg.scanHz !== undefined) this.scanHz = Math.max(0.05, msg.scanHz);
        if (msg.slewLimit !== undefined) this.slewLimit = Math.max(0.0002, msg.slewLimit);
        if (msg.galvoCutoff !== undefined) this.galvoCutoff = Math.max(60, Math.min(4500, msg.galvoCutoff));
        if (msg.cornerDwell !== undefined && msg.cornerDwell !== this.cornerDwell) {
          this.cornerDwell = msg.cornerDwell | 0;
          this.rebuildDwellPath();
        }
        if (msg.gain !== undefined) this.gain = msg.gain;
        if (msg.gainTauSec !== undefined) this.gainTauSec = Math.max(0.04, msg.gainTauSec);
        if (msg.invertX !== undefined) this.invertX = msg.invertX ? -1 : 1;
        if (msg.invertY !== undefined) this.invertY = msg.invertY ? -1 : 1;
        if (msg.swapXY !== undefined) this.swapXY = Boolean(msg.swapXY);

        // Wave Building Blocks params
        if (msg.waveTypeX !== undefined) this.waveTypeX = msg.waveTypeX | 0;
        if (msg.waveTypeY !== undefined) this.waveTypeY = msg.waveTypeY | 0;
        if (msg.baseHz !== undefined) this.targetBaseHz = Math.max(0.2, Math.min(1200, msg.baseHz));
        if (msg.ratioX !== undefined) this.ratioX = Math.max(0.25, msg.ratioX);
        if (msg.ratioY !== undefined) this.ratioY = Math.max(0.25, msg.ratioY);
        if (msg.phaseXRad !== undefined) this.targetPhaseX = msg.phaseXRad;
        if (msg.phaseYRad !== undefined) this.targetPhaseY = msg.phaseYRad;
        if (msg.epiAmp !== undefined) this.targetEpiAmp = Math.max(0, Math.min(0.65, msg.epiAmp));
        if (msg.epiRatio !== undefined) this.epiRatio = msg.epiRatio;
      }
    };
  }

  rebuildDwellPath() {
    const rx = this.rawX;
    const ry = this.rawY;
    const n = rx.length;
    const dwell = this.cornerDwell | 0;

    if (dwell <= 0 || n < 3) {
      this.pathX = rx;
      this.pathY = ry;
      this.pathLen = n;
      if (this.scanPos >= this.pathLen) this.scanPos = 0;
      return;
    }

    if (n > this.extrasBuf.length) {
      this.extrasBuf = new Uint8Array(n * 2);
    }
    const extras = this.extrasBuf;
    let total = n;
    for (let i = 0; i < n; i++) {
      const iPrev = i === 0 ? n - 1 : i - 1;
      const iNext = i === n - 1 ? 0 : i + 1;
      const v1x = rx[i] - rx[iPrev];
      const v1y = ry[i] - ry[iPrev];
      const v2x = rx[iNext] - rx[i];
      const v2y = ry[iNext] - ry[i];
      const m1Sq = v1x * v1x + v1y * v1y;
      const m2Sq = v2x * v2x + v2y * v2y;
      let ex = 0;
      if (m1Sq > 1e-10 && m2Sq > 1e-10) {
        const dot = (v1x * v2x + v1y * v2y) / Math.sqrt(m1Sq * m2Sq);
        if (dot < 0.72) {
          ex = Math.max(1, Math.round(dwell * (1 - dot) * 0.55));
          total += ex;
        }
      }
      extras[i] = ex;
    }

    if (total > this.dwellBufX.length) {
      const nextCap = total * 2;
      this.dwellBufX = new Float32Array(nextCap);
      this.dwellBufY = new Float32Array(nextCap);
    }
    const outX = this.dwellBufX;
    const outY = this.dwellBufY;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const x = rx[i];
      const y = ry[i];
      outX[k] = x;
      outY[k] = y;
      k++;
      const ex = extras[i];
      for (let d = 0; d < ex; d++) {
        outX[k] = x;
        outY[k] = y;
        k++;
      }
    }

    this.pathX = outX;
    this.pathY = outY;
    this.pathLen = total;
    if (this.scanPos >= this.pathLen) {
      this.scanPos = this.scanPos % this.pathLen;
    }
  }

  /**
   * Zero-allocation per-block synthesis.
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

    const mode = this.mode;
    const pathX = this.pathX;
    const pathY = this.pathY;
    const pathLen = this.pathLen;
    const posStep = pathLen > 1 ? (this.scanHz * pathLen) * dt : 0;

    const slew = this.slewLimit;
    const slewSq = slew * slew;
    const tgtCutoff = this.galvoCutoff;
    let curCutoff = this.curGalvoCutoff;
    const smoothAlpha = 1 - Math.exp(-dt / 0.04);
    const gainAlpha = 1 - Math.exp(-dt / Math.max(0.04, this.gainTauSec * 0.35));
    const tgtGain = this.gain;
    let curGain = this.curGain;

    const invX = this.invertX;
    const invY = this.invertY;
    const swapXY = this.swapXY;
    const dcX = this.dcX;
    const dcY = this.dcY;

    const wTypeX = this.waveTypeX;
    const wTypeY = this.waveTypeY;
    const tgtBaseHz = this.targetBaseHz;
    let curBaseHz = this.curBaseHz;
    const ratioX = this.ratioX;
    const ratioY = this.ratioY;
    const tgtPX = this.targetPhaseX;
    const tgtPY = this.targetPhaseY;
    let curPX = this.curPhaseX;
    let curPY = this.curPhaseY;
    const tgtEpiAmp = this.targetEpiAmp;
    let curEpiAmp = this.curEpiAmp;
    const epiRatio = this.epiRatio;
    let theta = this.oscTheta;

    let scanPos = this.scanPos;
    let curX = this.curX;
    let curY = this.curY;
    let velX = this.velX;
    let velY = this.velY;

    for (let i = 0; i < frames; i++) {
      curGain += gainAlpha * (tgtGain - curGain);
      curCutoff += smoothAlpha * (tgtCutoff - curCutoff);

      let rawX = 0.0;
      let rawY = 0.0;

      if (mode === 0) {
        // Direct Etch-a-Sketch DC Voltage Point
        rawX = dcX;
        rawY = dcY;
      } else if (mode === 1) {
        // Vector Path Scanner
        if (pathLen >= 2) {
          const idx0 = scanPos | 0;
          const frac = scanPos - idx0;
          const idx1 = idx0 + 1 < pathLen ? idx0 + 1 : 0;
          rawX = pathX[idx0] + (pathX[idx1] - pathX[idx0]) * frac;
          rawY = pathY[idx0] + (pathY[idx1] - pathY[idx0]) * frac;
          scanPos += posStep;
          if (scanPos >= pathLen) scanPos -= pathLen;
        } else if (pathLen === 1) {
          rawX = pathX[0];
          rawY = pathY[0];
        }
      } else {
        // Mode 2: Wave Building Blocks + Epicycle
        curBaseHz += smoothAlpha * (tgtBaseHz - curBaseHz);
        curPX += smoothAlpha * (tgtPX - curPX);
        curPY += smoothAlpha * (tgtPY - curPY);
        curEpiAmp += smoothAlpha * (tgtEpiAmp - curEpiAmp);

        theta += curBaseHz * twoPi * dt;
        if (theta >= twoPi * 64) theta -= twoPi * 64;

        let phX = (theta * ratioX + curPX) % twoPi;
        if (phX < 0) phX += twoPi;
        let phY = (theta * ratioY + curPY) % twoPi;
        if (phY < 0) phY += twoPi;

        const norm = 1.0 / (1.0 + curEpiAmp);
        let wx = evalWave(wTypeX, phX);
        let wy = evalWave(wTypeY, phY);
        if (curEpiAmp > 1e-4) {
          const eAng = theta * epiRatio;
          wx += curEpiAmp * Math.cos(eAng);
          wy += curEpiAmp * Math.sin(eAng);
        }
        rawX = wx * norm * 0.78;
        rawY = wy * norm * 0.78;
      }

      // Apply gain & rig orientation
      let gx = rawX * curGain * invX;
      let gy = rawY * curGain * invY;
      if (swapXY) {
        const tmp = gx;
        gx = gy;
        gy = tmp;
      }
      if (gx > 1.2) gx = 1.2; else if (gx < -1.2) gx = -1.2;
      if (gy > 1.2) gy = 1.2; else if (gy < -1.2) gy = -1.2;

      // Critically-damped 2nd-order Galvo LPF + Euclidean velocity slew clamp
      const omega = twoPi * curCutoff;
      const kSpring = omega * omega;
      const cDamp = 2 * omega;

      const accX = kSpring * (gx - curX) - cDamp * velX;
      const accY = kSpring * (gy - curY) - cDamp * velY;
      let stepX = (velX + accX * dt) * dt;
      let stepY = (velY + accY * dt) * dt;

      const stepSq = stepX * stepX + stepY * stepY;
      if (stepSq > slewSq) {
        const scale = slew / Math.sqrt(stepSq);
        stepX *= scale;
        stepY *= scale;
      }
      velX = stepX / dt;
      velY = stepY / dt;
      curX += stepX;
      curY += stepY;

      if (curX > 1.0) curX = 1.0; else if (curX < -1.0) curX = -1.0;
      if (curY > 1.0) curY = 1.0; else if (curY < -1.0) curY = -1.0;

      outL[i] = curX;
      outR[i] = curY;
    }

    this.curGain = curGain;
    this.curGalvoCutoff = curCutoff;
    this.curBaseHz = curBaseHz;
    this.curPhaseX = curPX;
    this.curPhaseY = curPY;
    this.curEpiAmp = curEpiAmp;
    this.oscTheta = theta;
    this.scanPos = scanPos;
    this.curX = curX;
    this.curY = curY;
    this.velX = velX;
    this.velY = velY;

    return true;
  }
}

registerProcessor('calibration-galvo-processor', CalibrationGalvoProcessor);
