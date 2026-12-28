/**
 * Real-Time Zero-Allocation Music Information Retrieval (MIR) Engine for Live X-Y Laser Viz.
 *
 * Implements:
 *  1. 16-Band Log-Compressed SuperFlux (Böck & Widmer 2013) with local-maximum vibrato suppression
 *  2. 4-second Autocorrelation Tempo Estimator (72-176 BPM) + Phase-Locked Loop (PLL) Beat Clock
 *     producing `bpm`, `lockConfidence`, `beatInBar` (1..4), `beatPulse`, `barPulse`, and `beatWave`
 *  3. HPSS-lite Percussive vs. Harmonic energy separation (spectral flatness + transient ratio)
 *  4. Structural Drop / Breakdown Novelty detector (0.4s vs 5.0s energy ratio)
 *  5. 12-Bin Musical Chroma (C..B) + Chord-Change novelty detector
 */

const NUM_BANDS = 16;
const ODF_RING_LEN = 240; // ~4.0 seconds at 60 fps
const MIN_BPM = 72;
const MAX_BPM = 176;
export const CHROMA_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export class MusicAnalyzer {
  /**
   * @param {number} [sampleRate=48000]
   * @param {number} [fftSize=1024]
   */
  constructor(sampleRate = 48000, fftSize = 1024) {
    this.sampleRate = sampleRate;
    this.fftSize = fftSize;
    this.binCount = fftSize >> 1;

    // Pre-compute 16 log-spaced band bin edges [35 Hz .. 10 kHz]
    this.bandStarts = new Int32Array(NUM_BANDS);
    this.bandEnds = new Int32Array(NUM_BANDS);
    this.binToChroma = new Int8Array(this.binCount).fill(-1);
    this._rebuildBinMaps(sampleRate, fftSize);

    // Zero-allocation working arrays
    this.bandLin = new Float32Array(NUM_BANDS);
    this.bandLog = new Float32Array(NUM_BANDS);
    this.prevBandLog = new Float32Array(NUM_BANDS);
    this.bandFloor = new Float32Array(NUM_BANDS);
    this.calAccum = new Float32Array(NUM_BANDS);
    this.calCount = 0;
    this.calibrating = false;

    // 4-second Onset Detection Function (ODF) ring for tempo autocorrelation
    this.odfRing = new Float32Array(ODF_RING_LEN);
    this.odfCursor = 0;
    this.frameCounter = 0;
    this.avgDt = 1 / 60;

    // Tempo & PLL Beat Clock state
    this.bpm = 120.0;
    this.targetBpm = 120.0;
    this.tapLocked = false;
    this.tapAnchorBpm = 120.0;
    this.lockConfidence = 0.0;
    this.beatPhase = 0.0; // [0, 1)
    this.beatCount = 0;
    this.beatInBar = 1; // 1..4
    this.lastKickMs = 0;
    this.lastSnareMs = 0;
    this.lastDropMs = 0;

    // Adaptive flux baselines
    this.kickFluxEma = 0.02;
    this.snareFluxEma = 0.02;
    this.allFluxEma = 0.02;

    // Structural energy tracking (0.4s short vs 5.0s medium)
    this.shortEnergy = 0.0;
    this.medEnergy = 0.05;

    // 12-Bin Chroma
    this.chroma = new Float32Array(12);
    this.prevChroma = new Float32Array(12);
    this.dominantNote = 0;

    // Public live output signals (mutated in place, zero allocation per frame)
    this.out = {
      bpm: 120,
      lockPct: 0,
      beatInBar: 1,
      beatPhase: 0,
      beatPulse: 0,
      barPulse: 0,
      beatWave: 0,
      kick: 0,
      snare: 0,
      percussive: 0,
      harmonic: 0,
      drop: 0,
      chordChange: 0,
      dominantNote: 0,
      bass: 0,
      mid: 0,
      high: 0,
    };
  }

  _rebuildBinMaps(sr, fftSize) {
    this.sampleRate = sr;
    this.fftSize = fftSize;
    this.binCount = fftSize >> 1;
    const binHz = sr / fftSize;

    const fMin = 35;
    const fMax = Math.min(10000, sr * 0.45);
    for (let b = 0; b < NUM_BANDS; b++) {
      const f0 = fMin * Math.pow(fMax / fMin, b / NUM_BANDS);
      const f1 = fMin * Math.pow(fMax / fMin, (b + 1) / NUM_BANDS);
      const i0 = Math.max(1, Math.floor(f0 / binHz));
      const i1 = Math.max(i0 + 1, Math.min(this.binCount, Math.ceil(f1 / binHz)));
      this.bandStarts[b] = i0;
      this.bandEnds[b] = i1;
    }

    this.binToChroma = new Int8Array(this.binCount).fill(-1);
    for (let i = 1; i < this.binCount; i++) {
      const hz = i * binHz;
      if (hz >= 65 && hz <= 2200) {
        const midi = Math.round(69 + 12 * Math.log2(hz / 440));
        this.binToChroma[i] = ((midi % 12) + 12) % 12;
      }
    }
  }

  beginRoomCalibration() {
    this.calAccum.fill(0);
    this.calCount = 0;
    this.calibrating = true;
  }

  finishRoomCalibration() {
    if (this.calCount > 0) {
      for (let b = 0; b < NUM_BANDS; b++) {
        this.bandFloor[b] = (this.calAccum[b] / this.calCount) * 1.15;
      }
    }
    this.calibrating = false;
  }

  clearRoomFloor() {
    this.bandFloor.fill(0);
    this.calibrating = false;
  }

  /**
   * Lock the PLL Beat Clock to a human-tapped BPM & snap phase immediately to Beat 0.
   * Keeps the PLL gently phase-tracking kicks within +-2.5% of the tapped BPM.
   * @param {number} tappedBpm
   * @param {boolean} [snapToBarOne=false]
   */
  applyTapTempo(tappedBpm, snapToBarOne = false) {
    if (Number.isFinite(tappedBpm) && tappedBpm >= 55 && tappedBpm <= 210) {
      this.tapLocked = true;
      this.tapAnchorBpm = tappedBpm;
      this.targetBpm = tappedBpm;
      this.bpm = tappedBpm;
      this.lockConfidence = 1.0;
    }
    this.beatPhase = 0.0;
    this.out.beatPulse = 1.0;
    if (snapToBarOne) {
      this.beatCount = 0;
      this.beatInBar = 1;
      this.out.barPulse = 1.0;
    } else {
      this.beatCount++;
      this.beatInBar = (this.beatCount % 4) + 1;
      if (this.beatInBar === 1) this.out.barPulse = 1.0;
    }
    this.out.bpm = Math.round(this.bpm);
    this.out.lockPct = Math.round(this.lockConfidence * 100);
    this.out.beatInBar = this.beatInBar;
  }

  unlockTapTempo() {
    this.tapLocked = false;
    this.lockConfidence = 0.25;
  }

  /**
   * Process one FFT frame (`Float32Array` dB values from `getFloatFrequencyData`, range ~[-100..0]).
   *
   * @param {Float32Array} dbBins
   * @param {number} nowMs
   * @param {number} dt
   * @param {{ noiseGate?: number, beatThresh?: number }} [opts]
   */
  processFrame(dbBins, nowMs, dt, opts = {}) {
    const gate = opts.noiseGate ?? 0.06;
    const thresh = opts.beatThresh ?? 1.55;
    this.avgDt = 0.96 * this.avgDt + 0.04 * Math.max(0.004, Math.min(0.05, dt));
    this.frameCounter++;

    // 1. Compute 16 log-spaced band linear energies & log-compressed magnitudes
    let sumAll = 0;
    let geoLogSum = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const s = this.bandStarts[b];
      const e = this.bandEnds[b];
      let acc = 0;
      for (let i = s; i < e; i++) {
        // Map dB [-85 .. -6] cleanly to [0 .. 1] linear perceptual amplitude
        const db = dbBins[i];
        const norm = db > -85 ? Math.min(1, (db + 85) / 79) : 0;
        acc += norm * norm;
      }
      const rawLin = Math.sqrt(acc / Math.max(1, e - s));
      if (this.calibrating) {
        this.calAccum[b] += rawLin;
      }
      const gated = Math.max(0, rawLin - this.bandFloor[b] - gate * 0.45);
      this.bandLin[b] = gated;
      this.bandLog[b] = Math.log(1 + 22 * gated);
      sumAll += gated;
      geoLogSum += Math.log(gated + 1e-4);
    }
    if (this.calibrating) this.calCount++;

    // 2. SuperFlux (maximum-filter across [b-1, b, b+1] suppresses vibrato & room hum!)
    let odfKick = 0;
    let odfSnare = 0;
    let odfAll = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const prevMid = this.prevBandLog[b];
      const prevLo = b > 0 ? this.prevBandLog[b - 1] : prevMid;
      const prevHi = b < NUM_BANDS - 1 ? this.prevBandLog[b + 1] : prevMid;
      const refMax = prevMid > prevLo ? (prevMid > prevHi ? prevMid : prevHi) : (prevLo > prevHi ? prevLo : prevHi);
      const flux = this.bandLog[b] - refMax;
      if (flux > 0) {
        odfAll += flux;
        if (b <= 3) odfKick += flux;       // ~35..170 Hz
        else if (b >= 9) odfSnare += flux; // ~1.3..10 kHz
      }
    }
    for (let b = 0; b < NUM_BANDS; b++) this.prevBandLog[b] = this.bandLog[b];

    odfKick /= 4;
    odfSnare /= 7;
    odfAll /= NUM_BANDS;

    // Push combined ODF into 4-second autocorrelation ring
    const odfCombined = odfKick * 1.45 + odfAll * 0.75;
    this.odfRing[this.odfCursor] = odfCombined;
    this.odfCursor = (this.odfCursor + 1) % ODF_RING_LEN;

    // 3. Adaptive Kick & Snare transient triggers
    this.kickFluxEma = 0.94 * this.kickFluxEma + 0.06 * odfKick;
    this.snareFluxEma = 0.94 * this.snareFluxEma + 0.06 * odfSnare;
    this.allFluxEma = 0.94 * this.allFluxEma + 0.06 * odfCombined;

    let kickFired = false;
    if (
      nowMs - this.lastKickMs > 180 &&
      odfKick > Math.max(0.08 + gate * 0.35, this.kickFluxEma * thresh)
    ) {
      this.lastKickMs = nowMs;
      this.out.kick = 1.0;
      kickFired = true;
    } else {
      this.out.kick *= Math.exp(-dt / 0.11);
    }

    if (
      nowMs - this.lastSnareMs > 140 &&
      odfSnare > Math.max(0.06 + gate * 0.30, this.snareFluxEma * thresh)
    ) {
      this.lastSnareMs = nowMs;
      this.out.snare = 1.0;
    } else {
      this.out.snare *= Math.exp(-dt / 0.095);
    }

    // 4. Autocorrelation Tempo Estimator (every 12 frames ~ 200ms, skipped when Tap-Locked)
    if (!this.tapLocked && this.frameCounter % 12 === 0 && this.frameCounter >= 60) {
      this._estimateTempoAutocorr();
    }

    // 5. Tuned Phase-Locked Loop (PLL) Beat Clock
    const bpmSlew = this.tapLocked ? 0.03 : 0.06;
    this.bpm += bpmSlew * (this.targetBpm - this.bpm);
    if (this.tapLocked) {
      // Keep tap-locked tempo strictly within +-2.5% of tapped anchor (no half/double-time jumps)
      const minB = this.tapAnchorBpm * 0.975;
      const maxB = this.tapAnchorBpm * 1.025;
      if (this.bpm < minB) this.bpm = minB;
      else if (this.bpm > maxB) this.bpm = maxB;
    }

    const prevPhase = this.beatPhase;
    this.beatPhase += (this.bpm / 60) * dt;

    // Gentle PLL phase-nudge toward 0.0 when a strong kick hits near the beat boundary
    if (kickFired) {
      const err = this.beatPhase > 0.5 ? (1.0 - this.beatPhase) : -this.beatPhase;
      const maxPullWindow = this.tapLocked ? 0.18 : 0.26;
      const phaseGain = this.tapLocked ? 0.18 : 0.28;
      if (Math.abs(err) < maxPullWindow) {
        this.beatPhase += err * phaseGain;
        // Tiny integral frequency trim in tap-locked mode to eliminate slow clock drift
        if (this.tapLocked) {
          this.targetBpm = Math.max(
            this.tapAnchorBpm * 0.975,
            Math.min(this.tapAnchorBpm * 1.025, this.targetBpm + err * 0.6)
          );
        }
      }
    }

    if (this.beatPhase >= 1.0) {
      this.beatPhase -= Math.floor(this.beatPhase);
      if (this.tapLocked || this.lockConfidence > 0.18 || kickFired || this.shortEnergy > 0.06) {
        this.beatCount++;
        this.beatInBar = (this.beatCount % 4) + 1;
        this.out.beatPulse = 1.0;
        if (this.beatInBar === 1) this.out.barPulse = 1.0;
      }
    } else if (prevPhase > 0.8 && this.beatPhase < 0.2) {
      this.out.beatPulse = 1.0;
    } else {
      this.out.beatPulse *= Math.exp(-dt / 0.13);
      this.out.barPulse *= Math.exp(-dt / 0.22);
    }

    this.out.bpm = Math.round(this.bpm);
    this.out.lockPct = Math.round(this.lockConfidence * 100);
    this.out.beatInBar = this.beatInBar;
    this.out.beatPhase = this.beatPhase;
    this.out.beatWave = (this.tapLocked || this.shortEnergy > 0.03 || this.lockConfidence > 0.2)
      ? 0.5 + 0.5 * Math.cos(this.beatPhase * 6.2831853)
      : 0;

    // 6. HPSS-Lite: Percussive vs. Harmonic Split
    const meanBand = sumAll / NUM_BANDS;
    const flatness = meanBand > 1e-4 ? Math.min(1, Math.exp(geoLogSum / NUM_BANDS) / meanBand) : 0;
    const rawPerc = Math.min(1, odfAll * 2.2 + flatness * meanBand * 1.4);
    const rawHarm = Math.min(1, meanBand * (1.25 - flatness * 0.85) * 2.1);

    this.out.percussive = rawPerc > this.out.percussive
      ? this.out.percussive + 0.5 * (rawPerc - this.out.percussive)
      : this.out.percussive + 0.14 * (rawPerc - this.out.percussive);
    this.out.harmonic = rawHarm > this.out.harmonic
      ? this.out.harmonic + 0.22 * (rawHarm - this.out.harmonic)
      : this.out.harmonic + 0.08 * (rawHarm - this.out.harmonic);

    // 7. Structural Drop / Breakdown Novelty (0.4s vs 5.0s energy)
    this.shortEnergy += (1 - Math.exp(-dt / 0.35)) * (meanBand - this.shortEnergy);
    this.medEnergy += (1 - Math.exp(-dt / 4.5)) * (meanBand - this.medEnergy);
    if (
      nowMs - this.lastDropMs > 2500 &&
      this.shortEnergy > 0.12 &&
      this.shortEnergy > this.medEnergy * 1.55 &&
      this.out.kick > 0.4
    ) {
      this.lastDropMs = nowMs;
      this.out.drop = 1.0;
    } else {
      this.out.drop *= Math.exp(-dt / 0.55);
    }

    // 8. 12-Bin Chroma & Chord-Change Novelty
    this.chroma.fill(0);
    let chromaSum = 0;
    for (let i = 1; i < this.binCount; i++) {
      const pc = this.binToChroma[i];
      if (pc >= 0 && dbBins[i] > -82) {
        const amp = Math.min(1, (dbBins[i] + 82) / 76);
        const w = amp * amp;
        this.chroma[pc] += w;
        chromaSum += w;
      }
    }
    let chordDiff = 0;
    let bestPc = 0;
    let bestPcVal = 0;
    if (chromaSum > 0.08) {
      const invC = 1 / chromaSum;
      for (let c = 0; c < 12; c++) {
        const nc = this.chroma[c] * invC;
        this.chroma[c] = nc;
        if (nc > bestPcVal) { bestPcVal = nc; bestPc = c; }
        chordDiff += Math.abs(nc - this.prevChroma[c]);
        this.prevChroma[c] = 0.88 * this.prevChroma[c] + 0.12 * nc;
      }
      this.dominantNote = bestPc;
    }
    const rawChord = Math.min(1, Math.max(0, (chordDiff - 0.22) * 1.6));
    this.out.chordChange = rawChord > this.out.chordChange
      ? this.out.chordChange + 0.4 * (rawChord - this.out.chordChange)
      : this.out.chordChange * Math.exp(-dt / 0.25);
    this.out.dominantNote = this.dominantNote;

    // 9. Clean 3-band readouts for compact visual meters
    const bVal = Math.min(1, (this.bandLin[0] + this.bandLin[1] + this.bandLin[2] + this.bandLin[3]) * 0.42);
    const mVal = Math.min(1, (this.bandLin[4] + this.bandLin[5] + this.bandLin[6] + this.bandLin[7] + this.bandLin[8]) * 0.36);
    const hVal = Math.min(1, (this.bandLin[9] + this.bandLin[10] + this.bandLin[11] + this.bandLin[12] + this.bandLin[13] + this.bandLin[14] + this.bandLin[15]) * 0.30);
    this.out.bass = bVal > this.out.bass ? this.out.bass + 0.45 * (bVal - this.out.bass) : this.out.bass + 0.14 * (bVal - this.out.bass);
    this.out.mid = mVal > this.out.mid ? this.out.mid + 0.40 * (mVal - this.out.mid) : this.out.mid + 0.14 * (mVal - this.out.mid);
    this.out.high = hVal > this.out.high ? this.out.high + 0.42 * (hVal - this.out.high) : this.out.high + 0.16 * (hVal - this.out.high);
  }

  _estimateTempoAutocorr() {
    const fps = 1 / Math.max(0.008, this.avgDt);
    const minLag = Math.max(12, Math.round((60 / MAX_BPM) * fps));
    const maxLag = Math.min(ODF_RING_LEN >> 1, Math.round((60 / MIN_BPM) * fps));
    if (maxLag <= minLag) return;

    let bestScore = 0;
    let bestLag = minLag;
    let sumScore = 0;
    let lagCount = 0;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let acc = 0;
      const samples = ODF_RING_LEN - lag;
      for (let i = 0; i < samples; i++) {
        const idxA = (this.odfCursor - 1 - i + ODF_RING_LEN) % ODF_RING_LEN;
        const idxB = (idxA - lag + ODF_RING_LEN) % ODF_RING_LEN;
        acc += this.odfRing[idxA] * this.odfRing[idxB];
      }
      // Gentle perceptual tempo prior centered around 120 BPM
      const candBpm = (60 * fps) / lag;
      const prior = Math.exp(-0.5 * Math.pow((Math.log2(candBpm / 120)) / 0.55, 2));
      const score = (acc / samples) * (0.72 + 0.28 * prior);
      sumScore += score;
      lagCount++;
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }

    const meanScore = lagCount > 0 ? sumScore / lagCount : 0;
    if (bestScore > 0.0015 && meanScore > 1e-6) {
      const peakRatio = bestScore / meanScore;
      const conf = Math.max(0, Math.min(1, (peakRatio - 1.15) / 1.4));
      this.lockConfidence = 0.75 * this.lockConfidence + 0.25 * conf;
      if (conf > 0.22) {
        const candBpm = (60 * fps) / bestLag;
        this.targetBpm = 0.70 * this.targetBpm + 0.30 * candBpm;
      }
    } else {
      this.lockConfidence *= 0.88;
    }
  }
}
