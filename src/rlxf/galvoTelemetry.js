/**
 * Zero-allocation real-time X-Y Laser Galvo Telemetry & Analytical Pre-Flight Physics Estimator.
 *
 * Measures physical hardware stress and geometric coherence directly from the post-EQ
 * Left (X) and Right (Y) audio buffers:
 *  - peakSlew / p98Slew: Peak X-Y velocity (FS/sec, scaled to kFS/s for clean [0..10+] range)
 *  - peakAccel: Peak 2nd-derivative acceleration (galvo amplifier current / thermal stress)
 *  - jaggyIndex: High-speed sharp corner / curvature spike density
 *  - disjointIndex: 2D spatial entropy vs orbit revisit coherence + aspect collapse penalty
 *  - maxRadius: Peak radial excursion sqrt(X^2 + Y^2)
 */

const TUNING_MAX_RATIO = [2.0, 2.0, 2.0, 2.0, 3.0, 2.0, 2.0, 2.0, 2.0, 2.0];
const TUNING_LCM = [2, 3, 3, 4, 2, 5, 5, 3, 5, 4];
const CAM_LOCK_HZ = [30, 36, 40, 45, 48, 50, 60, 72, 75, 80, 90, 120];

/**
 * Compute tonic Hz identically to drone.html so pre-flight physics estimation is exact.
 * @param {string} ref
 * @param {number} note
 * @param {number} oct
 * @param {number} fineCents
 */
export function computeDroneTonicHz(ref, note, oct, fineCents) {
  if (ref === 'cam60') {
    const idx = Math.max(0, Math.min(11, Math.round(note)));
    const base = CAM_LOCK_HZ[idx] || 60;
    return base * Math.pow(2, oct - 2) * Math.pow(2, fineCents / 1200);
  }
  const midi = 12 + oct * 12 + note + fineCents / 100;
  if (ref === 'a432') return 432 * Math.pow(2, (midi - 69) / 12);
  if (ref === 'om136') return 136.10 * Math.pow(2, (midi - 49) / 12);
  if (ref === 'bin64') return 64.0 * Math.pow(2, (midi - 36) / 12);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Fast analytical physics prior from a 39-variable candidate patch BEFORE playing it on hardware.
 * Returns normalized [0..1] features + expected physical slew rate in kFS/s (1000 full-scale units/sec).
 *
 * @param {Record<string, any>} patch
 */
export function estimateAnalyticalPhysics(patch) {
  const tonicHz = computeDroneTonicHz(
    patch.tonicRef ?? 'a440',
    patch.tonicNote ?? 0,
    patch.tonicOct ?? 2,
    patch.tonicFine ?? 0
  );
  const tIdx = Math.max(0, Math.min(9, patch.tuningIdx | 0));
  const topRatio = TUNING_MAX_RATIO[tIdx] || 2.0;
  const lcm = TUNING_LCM[tIdx] || 3;

  const jawari = patch.jawari ?? 0;
  const bite = patch.sitarBite ?? 0.4;
  const pluckBoost = patch.pluckMode ? 1.32 : 1.0;
  const meendMix = patch.meendMix ?? 0;
  const meendRatio = patch.meendRatio ?? 1.5;
  const taraf = patch.taraf ?? 0.2;
  const gain = patch.gain ?? 0.85;
  const cutoff = Math.max(150, patch.galvoCutoff ?? 1200);

  // Upper EQ attenuation (1k, 2k, 4k, 8k, 16k bands in dB, range [-40..0])
  const eq = Array.isArray(patch.eq) ? patch.eq : [0, 0, 0, 0, 0, 0];
  const hiEqDb = ((eq[1] ?? 0) * 0.25 + (eq[2] ?? 0) * 0.35 + (eq[3] ?? 0) * 0.25 + (eq[4] ?? 0) * 0.15);
  const hiEqGain = Math.pow(10, hiEqDb / 20);

  // Highest active oscillator frequency & wavefolding harmonic bandwidth
  const baseTopHz = tonicHz * Math.max(topRatio, meendMix > 0.1 ? 2.0 * meendRatio : topRatio);
  const harmonicRichness = (
    jawari * (0.65 + 1.85 * bite) * pluckBoost +
    taraf * 0.55 +
    meendMix * (0.35 + 0.9 * jawari * bite)
  );

  // Critically-damped 2nd-order LPF passes frequencies below cutoff and rolls off -12dB/oct above
  const effectiveBwHz = Math.min(cutoff * 1.15, baseTopHz * (1 + 4.5 * harmonicRichness * hiEqGain));
  const lpfTransfer = 1 / (1 + Math.pow(baseTopHz / cutoff, 2));

  // Analytical peak slew proxy in kFS/s (calibrated to match 2*pi*f*A / 1000)
  const estSlewKfs = (
    0.006283 *
    gain *
    (tonicHz * topRatio * lpfTransfer * 0.72 + effectiveBwHz * 0.42 * harmonicRichness * hiEqGain)
  );

  // Jagginess proxy: sitar rebound folding + high taraf passing through wide galvo LPF
  const estJagginess = Math.min(
    1,
    harmonicRichness * hiEqGain * Math.min(1.4, cutoff / 1100) * 0.45
  );

  // Disjointness / non-closure proxy: heavy detune + high LCM + lissajous + fast cycle + extreme skew
  const detune = patch.detuneCents ?? 4.5;
  const liss = patch.lissajous ?? 0;
  const toroid = patch.toroid ?? 0;
  const skewNorm = Math.abs(patch.xySkew ?? 0) / 90;
  const estDisjoint = Math.min(
    1,
    (detune / 25) * 0.32 +
      ((lcm - 2) / 3) * 0.18 +
      liss * 0.24 +
      skewNorm * 0.16 +
      (patch.autoMeend && meendMix > 0.3 ? 0.12 : 0) +
      toroid * 0.08
  );

  return {
    tonicHz,
    estSlewKfs,
    normSlew: Math.min(1, estSlewKfs / 4.5),
    normPitch: Math.min(1, Math.max(0, (Math.log2(Math.max(25, tonicHz)) - 4.7) / 3.2)),
    normCutoff: Math.min(1, Math.max(0, (Math.log2(cutoff) - 7.22) / 4.55)),
    estHarmonic: Math.min(1, harmonicRichness / 2.6),
    estJagginess,
    estDisjoint,
  };
}

export class GalvoTelemetryMonitor {
  /**
   * @param {number} [ringSize=150] ~2.5s rolling window at 60fps so pluck transients are captured
   */
  constructor(ringSize = 150) {
    this.ringSize = ringSize;
    this.ringPeakSlew = new Float32Array(ringSize);
    this.ringRmsSlew = new Float32Array(ringSize);
    this.ringPeakAccel = new Float32Array(ringSize);
    this.ringJaggy = new Float32Array(ringSize);
    this.ringDisjoint = new Float32Array(ringSize);
    this.ringRadius = new Float32Array(ringSize);
    this.grid = new Uint8Array(256); // 16x16 zero-allocation spatial occupancy grid

    this.cursor = 0;
    this.count = 0;

    // Instantaneous & smoothed readouts for 60fps UI meter (mutated in-place, zero alloc)
    this.live = {
      instSlew: 0,
      peakSlew: 0,
      rmsSlew: 0,
      peakAccel: 0,
      jaggyIndex: 0,
      disjointIndex: 0,
      maxRadius: 0,
    };
  }

  /** Reset rolling peak-hold window when transitioning to a newly settled candidate. */
  resetWindow() {
    this.cursor = 0;
    this.count = 0;
    this.live.peakSlew = 0;
    this.live.peakAccel = 0;
  }

  /**
   * Zero-allocation per-frame waveform ingestion.
   * @param {Float32Array} bufL
   * @param {Float32Array} bufR
   * @param {number} sampleRate
   */
  pushFrame(bufL, bufR, sampleRate) {
    const n = bufL.length;
    if (n < 4) return;

    const dtInvK = sampleRate * 0.001; // velocity in kFS/s (1.0 = 1000 full-scale units/sec)
    const accScale = (sampleRate * sampleRate) * 1e-6; // acceleration in MFS/s^2

    this.grid.fill(0);
    let occupiedCells = 0;

    let maxVelSq = 0;
    let sumVelSq = 0;
    let maxAccSq = 0;
    let maxRadSq = 0;
    let arcLen = 0;
    let sharpCorners = 0;
    let activeSteps = 0;

    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;

    let prevX = bufL[0];
    let prevY = bufR[0];
    let prevDx = bufL[1] - prevX;
    let prevDy = bufR[1] - prevY;

    for (let i = 1; i < n; i++) {
      const x = bufL[i];
      const y = bufR[i];

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const rSq = x * x + y * y;
      if (rSq > maxRadSq) maxRadSq = rSq;

      // 16x16 grid occupancy over [-1.05, +1.05]
      let gx = ((x + 1.05) * 7.619) | 0;
      let gy = ((y + 1.05) * 7.619) | 0;
      if (gx < 0) gx = 0; else if (gx > 15) gx = 15;
      if (gy < 0) gy = 0; else if (gy > 15) gy = 15;
      const cellIdx = (gy << 4) | gx;
      if (this.grid[cellIdx] === 0) {
        this.grid[cellIdx] = 1;
        occupiedCells++;
      }

      const dx = x - prevX;
      const dy = y - prevY;
      const stepSq = dx * dx + dy * dy;
      const stepLen = Math.sqrt(stepSq);
      arcLen += stepLen;

      if (stepSq > maxVelSq) maxVelSq = stepSq;
      sumVelSq += stepSq;

      if (i >= 2) {
        const ax = dx - prevDx;
        const ay = dy - prevDy;
        const accSq = ax * ax + ay * ay;
        if (accSq > maxAccSq) maxAccSq = accSq;

        // Measure angular kink / curvature spike when beam is actually moving
        if (stepSq > 1e-6) {
          activeSteps++;
          const prevSq = prevDx * prevDx + prevDy * prevDy;
          if (prevSq > 1e-6) {
            const cosTheta = (dx * prevDx + dy * prevDy) / Math.sqrt(stepSq * prevSq);
            // Sharp directional change at high speed = visible jaggy corner / galvo ringing
            if (cosTheta < 0.82) {
              sharpCorners += (0.82 - cosTheta) * (1 + stepLen * 12);
            }
          }
        }
      }

      prevX = x;
      prevY = y;
      prevDx = dx;
      prevDy = dy;
    }

    const framePeakSlew = Math.sqrt(maxVelSq) * dtInvK;
    const frameRmsSlew = Math.sqrt(sumVelSq / (n - 1)) * dtInvK;
    const framePeakAccel = Math.sqrt(maxAccSq) * accScale;
    const frameRadius = Math.sqrt(maxRadSq);

    // Jaggy score combines sharp corner density + high accel-to-velocity ratio
    const cornerDensity = activeSteps > 0 ? sharpCorners / activeSteps : 0;
    const accelRatio = frameRmsSlew > 0.02 ? framePeakAccel / (frameRmsSlew * 3.2 + 0.25) : 0;
    const frameJaggy = Math.min(1, cornerDensity * 2.8 + Math.max(0, accelRatio - 0.35) * 0.42);

    // Disjointness: compares spatial scatter (occupiedCells) against revisit density (arcLen / occupiedCells)
    // and penalizes 1D aspect collapse (boring flat diagonal line)
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const maxSpan = spanX > spanY ? spanX : spanY;
    const minSpan = spanX < spanY ? spanX : spanY;
    const aspectCollapse = maxSpan > 0.05 ? Math.max(0, 1 - (minSpan / maxSpan) * 2.5) : 1;

    const revisitDensity = occupiedCells > 0 ? arcLen / occupiedCells : 0;
    // Closed mandala has high revisitDensity (>0.45) and moderate occupiedCells (14..65);
    // chaotic non-closing scribble lights up >80 cells with low revisit density
    const scatterPenalty = occupiedCells > 56 ? Math.min(1, (occupiedCells - 56) / 70) : 0;
    const nonClosure = revisitDensity < 0.35 ? (0.35 - revisitDensity) / 0.35 : 0;
    const frameDisjoint = Math.min(
      1,
      scatterPenalty * 0.48 + nonClosure * 0.34 + aspectCollapse * 0.45
    );

    const idx = this.cursor;
    this.ringPeakSlew[idx] = framePeakSlew;
    this.ringRmsSlew[idx] = frameRmsSlew;
    this.ringPeakAccel[idx] = framePeakAccel;
    this.ringJaggy[idx] = frameJaggy;
    this.ringDisjoint[idx] = frameDisjoint;
    this.ringRadius[idx] = frameRadius;

    this.cursor = (idx + 1) % this.ringSize;
    if (this.count < this.ringSize) this.count++;

    // Update rolling aggregates without allocation
    let winPeakSlew = 0;
    let winRmsSum = 0;
    let winPeakAccel = 0;
    let winJaggySum = 0;
    let winDisjointSum = 0;
    let winMaxRad = 0;

    const cnt = this.count;
    for (let k = 0; k < cnt; k++) {
      const ps = this.ringPeakSlew[k];
      if (ps > winPeakSlew) winPeakSlew = ps;
      winRmsSum += this.ringRmsSlew[k];
      const pa = this.ringPeakAccel[k];
      if (pa > winPeakAccel) winPeakAccel = pa;
      winJaggySum += this.ringJaggy[k];
      winDisjointSum += this.ringDisjoint[k];
      const mr = this.ringRadius[k];
      if (mr > winMaxRad) winMaxRad = mr;
    }

    this.live.instSlew = framePeakSlew;
    this.live.peakSlew = winPeakSlew;
    this.live.rmsSlew = cnt > 0 ? winRmsSum / cnt : 0;
    this.live.peakAccel = winPeakAccel;
    this.live.jaggyIndex = cnt > 0 ? winJaggySum / cnt : 0;
    this.live.disjointIndex = cnt > 0 ? winDisjointSum / cnt : 0;
    this.live.maxRadius = winMaxRad;
  }

  /**
   * Snapshot a plain object ONLY when a user casts a vote (not in the 60fps render loop!).
   */
  snapshotForVote() {
    return {
      instSlew: Number(this.live.instSlew.toFixed(4)),
      peakSlew: Number(this.live.peakSlew.toFixed(4)),
      rmsSlew: Number(this.live.rmsSlew.toFixed(4)),
      peakAccel: Number(this.live.peakAccel.toFixed(4)),
      jaggyIndex: Number(this.live.jaggyIndex.toFixed(4)),
      disjointIndex: Number(this.live.disjointIndex.toFixed(4)),
      maxRadius: Number(this.live.maxRadius.toFixed(4)),
      windowFrames: this.count,
    };
  }
}
