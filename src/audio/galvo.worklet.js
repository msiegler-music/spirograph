/**
 * Zero-allocation Galvo / DC-Coupled X-Y Vector Scanner AudioWorkletProcessor.
 * Continuously scans a closed X-Y vector path buffer with:
 * - Real-time 2D rotation, breathing scale, and harmonic ripple
 * - Per-sample Euclidean slew-rate limiting (galvo-safe)
 * - DC-coupled stereo output: Left = X, Right = Y
 */

class GalvoScannerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Default unit circle path (256 points)
    const defaultLen = 256;
    this.rawX = new Float32Array(defaultLen);
    this.rawY = new Float32Array(defaultLen);
    for (let i = 0; i < defaultLen; i++) {
      const a = (i / defaultLen) * Math.PI * 2;
      this.rawX[i] = Math.cos(a) * 0.7;
      this.rawY[i] = Math.sin(a) * 0.7;
    }
    this.pathX = this.rawX;
    this.pathY = this.rawY;
    this.pathLen = defaultLen;
    this.cornerDwell = 0;     // Extra dwell points at sharp vertices (0..12)

    // Pre-allocated scratch buffers for zero-GC rebuildDwellPath()
    this.extrasBuf = new Uint8Array(1024);
    this.dwellBufX = new Float32Array(4096);
    this.dwellBufY = new Float32Array(4096);

    // Scanner state
    this.scanPos = 0;
    this.curX = 0;
    this.curY = 0;
    this.velX = 0;
    this.velY = 0;
    this.spinAngle = 0;
    this.breathPhase = 0;
    this.shimmerPhase = 0;

    // Parameters
    this.scanHz = 45;         // Full path scans per second (galvo refresh rate)
    this.slewLimit = 0.015;   // Max Euclidean velocity per sample (galvo protection)
    this.galvoCutoff = 600;   // Critically-damped 2nd-order LPF cutoff (Hz)
    this.gain = 0.8;          // Target output amplitude [0..1.5]
    this.curGain = 0.0;       // Smoothly fades in from 0 on start
    this.gainTauSec = 1.5;    // Gain glide time constant (seconds)
    this.spinSpeed = 0.35;    // Radians/sec
    this.breathRate = 0.4;    // Hz
    this.breathDepth = 0.12;  // 0..0.5
    this.shimmerAmt = 0.0;    // 0..0.25
    this.shimmerFreq = 12;    // Harmonics per scan
    this.invertX = 1;
    this.invertY = 1;
    this.swapXY = false;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'path' && msg.x && msg.y && msg.x.length > 0) {
        this.rawX = msg.x;
        this.rawY = msg.y;
        this.rebuildDwellPath();
      } else if (msg.type === 'params') {
        if (msg.scanHz !== undefined) this.scanHz = msg.scanHz;
        if (msg.slewLimit !== undefined) this.slewLimit = msg.slewLimit;
        if (msg.galvoCutoff !== undefined) this.galvoCutoff = msg.galvoCutoff;
        if (msg.cornerDwell !== undefined && msg.cornerDwell !== this.cornerDwell) {
          this.cornerDwell = msg.cornerDwell;
          this.rebuildDwellPath();
        }
        if (msg.gain !== undefined) this.gain = msg.gain;
        if (msg.gainTauSec !== undefined) this.gainTauSec = Math.max(0.05, msg.gainTauSec);
        if (msg.spinSpeed !== undefined) this.spinSpeed = msg.spinSpeed;
        if (msg.breathRate !== undefined) this.breathRate = msg.breathRate;
        if (msg.breathDepth !== undefined) this.breathDepth = msg.breathDepth;
        if (msg.shimmerAmt !== undefined) this.shimmerAmt = msg.shimmerAmt;
        if (msg.shimmerFreq !== undefined) this.shimmerFreq = msg.shimmerFreq;
        if (msg.invertX !== undefined) this.invertX = msg.invertX ? -1 : 1;
        if (msg.invertY !== undefined) this.invertY = msg.invertY ? -1 : 1;
        if (msg.swapXY !== undefined) this.swapXY = Boolean(msg.swapXY);
      }
    };
  }

  /**
   * Expand sharp vertices (> ~45 deg turn) with repeated dwell points.
   * Runs only on path/parameter updates (zero allocations inside process()).
   */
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

    // Ensure reusable scratch capacity (zero allocations in steady state)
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
        if (dot < 0.7) {
          ex = Math.max(1, Math.round(dwell * (1 - dot) * 0.5));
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

    const pathX = this.pathX;
    const pathY = this.pathY;
    const pathLen = this.pathLen;
    if (pathLen < 2) {
      for (let i = 0; i < frames; i++) {
        outL[i] = 0;
        outR[i] = 0;
      }
      return true;
    }

    const posStep = (this.scanHz * pathLen) * dt;
    const slew = this.slewLimit;
    const slewSq = slew * slew;
    // Critically-damped 2nd-order spring (zeta = 1.0): zero overshoot, smooths acceleration
    const omega = twoPi * Math.max(50, Math.min(4000, this.galvoCutoff));
    const kSpring = omega * omega;
    const cDamp = 2 * omega;
    const tgtGain = this.gain;
    const gainAlpha = 1 - Math.exp(-dt / Math.max(0.05, this.gainTauSec));
    let curGain = this.curGain;
    const spinStep = this.spinSpeed * dt;
    const breathStep = this.breathRate * twoPi * dt;
    const breathDepth = this.breathDepth;
    const shimmerAmt = this.shimmerAmt;
    const shimmerStep = this.shimmerFreq * this.scanHz * twoPi * dt;
    const invX = this.invertX;
    const invY = this.invertY;
    const swapXY = this.swapXY;

    let scanPos = this.scanPos;
    let curX = this.curX;
    let curY = this.curY;
    let velX = this.velX;
    let velY = this.velY;
    let spinAngle = this.spinAngle;
    let breathPhase = this.breathPhase;
    let shimmerPhase = this.shimmerPhase;

    // Complex per-sample rotors (eliminates per-sample Math.sin/Math.cos inside loop)
    let cosA = Math.cos(spinAngle);
    let sinA = Math.sin(spinAngle);
    const dSpinC = Math.cos(spinStep);
    const dSpinS = Math.sin(spinStep);

    let bCos = Math.cos(breathPhase);
    let bSin = Math.sin(breathPhase);
    const dBreathC = Math.cos(breathStep);
    const dBreathS = Math.sin(breathStep);

    for (let i = 0; i < frames; i++) {
      // Linear interpolation along the vector path
      const idx0 = scanPos | 0;
      const frac = scanPos - idx0;
      const idx1 = idx0 + 1 < pathLen ? idx0 + 1 : 0;

      const tx = pathX[idx0] + (pathX[idx1] - pathX[idx0]) * frac;
      const ty = pathY[idx0] + (pathY[idx1] - pathY[idx0]) * frac;

      // Step complex rotors (exact rotation, zero trig calls)
      const nextCosA = cosA * dSpinC - sinA * dSpinS;
      sinA = sinA * dSpinC + cosA * dSpinS;
      cosA = nextCosA;

      const nextBCos = bCos * dBreathC - bSin * dBreathS;
      bSin = bSin * dBreathC + bCos * dBreathS;
      bCos = nextBCos;

      // Breathing scale + optional harmonic shimmer (with smooth gain fade)
      curGain += gainAlpha * (tgtGain - curGain);
      let scale = curGain * (1 + bSin * breathDepth);
      if (shimmerAmt > 0) {
        shimmerPhase += shimmerStep;
        scale *= 1 + Math.sin(shimmerPhase) * shimmerAmt;
      }

      // 2D rotation
      let rx = (tx * cosA - ty * sinA) * scale * invX;
      let ry = (tx * sinA + ty * cosA) * scale * invY;
      if (swapXY) {
        const tmp = rx;
        rx = ry;
        ry = tmp;
      }

      // Clamp target to [-1, 1]
      const targetX = rx > 1 ? 1 : rx < -1 ? -1 : rx;
      const targetY = ry > 1 ? 1 : ry < -1 ? -1 : ry;

      // 1. Critically-damped 2nd-order galvo dynamics (limits acceleration, zero overshoot)
      const accX = kSpring * (targetX - curX) - cDamp * velX;
      const accY = kSpring * (targetY - curY) - cDamp * velY;
      velX += accX * dt;
      velY += accY * dt;

      // 2. Euclidean velocity (slew-rate) cap per sample
      let stepX = velX * dt;
      let stepY = velY * dt;
      const distSq = stepX * stepX + stepY * stepY;
      if (distSq > slewSq) {
        const factor = slew / Math.sqrt(distSq);
        stepX *= factor;
        stepY *= factor;
        velX = stepX * sr;
        velY = stepY * sr;
      }

      curX += stepX;
      curY += stepY;

      outL[i] = curX;
      outR[i] = curY;

      scanPos += posStep;
      if (scanPos >= pathLen) {
        scanPos -= pathLen;
      }
    }

    this.scanPos = scanPos;
    this.curX = curX;
    this.curY = curY;
    this.velX = velX;
    this.velY = velY;
    this.curGain = curGain;
    this.spinAngle = (spinAngle + spinStep * frames) % twoPi;
    this.breathPhase = (breathPhase + breathStep * frames) % twoPi;
    this.shimmerPhase = shimmerPhase % twoPi;

    return true;
  }
}

registerProcessor('galvo-scanner-processor', GalvoScannerProcessor);
