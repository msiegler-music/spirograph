/**
 * Pure DSP math for the Hypotrochoid X-Y Synthesizer.
 * All functions are allocation-free in hot paths when using scalar/out-param helpers.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Compute hypotrochoid coordinates (x, y) and normalization factor.
 * Guards against r === 0 to prevent division by zero / NaN.
 *
 * x(theta) = (R - r) * cos(theta) + d * cos(theta * (R - r) / r)
 * y(theta) = (R - r) * sin(theta) - d * sin(theta * (R - r) / r)
 * norm     = Math.abs(R - r) + d || 1
 *
 * @param {number} R
 * @param {number} r
 * @param {number} d
 * @param {number} theta
 * @returns {{ x: number, y: number, norm: number }}
 */
export function evaluateHypotrochoid(R, r, d, theta) {
  if (r === 0 || !Number.isFinite(r)) {
    return { x: 0, y: 0, norm: 1 };
  }
  const diff = R - r;
  const ratio = diff / r;
  const x = diff * Math.cos(theta) + d * Math.cos(theta * ratio);
  const y = diff * Math.sin(theta) - d * Math.sin(theta * ratio);
  const norm = Math.abs(diff) + d || 1;
  return { x, y, norm };
}

/**
 * Convert musical note (0-11), octave (0-8), and harmonic lock (1-10)
 * into target frequency (Hz) and theta cycles per second (thetaPerSec).
 *
 * midi = 12 + octave * 12 + note
 * targetFreq = 440 * 2^((midi - 69) / 12)
 * thetaPerSec = targetFreq / hLock
 *
 * @param {number} note 0..11 (C..B)
 * @param {number} octave 0..8
 * @param {number} hLock 1..10
 * @returns {{ midi: number, targetFreq: number, thetaPerSec: number }}
 */
export function musicalToThetaPerSec(note, octave, hLock) {
  const safeHLock = hLock > 0 ? hLock : 1;
  const midi = 12 + octave * 12 + note;
  const targetFreq = 440 * Math.pow(2, (midi - 69) / 12);
  const thetaPerSec = targetFreq / safeHLock;
  return { midi, targetFreq, thetaPerSec };
}

/**
 * Evaluate standard periodic LFO waveforms in [-1, 1] before depth/offset,
 * then apply depth and offset.
 *
 * @param {'sine'|'square'|'triangle'|'sawtooth'} wave
 * @param {number} phase01 Normalized phase in [0, 1)
 * @param {number} depth
 * @param {number} offset
 * @param {number} duty Duty cycle in [0, 100] (used for square)
 * @returns {number}
 */
export function evaluateStandardLfo(wave, phase01, depth, offset, duty) {
  const p = ((phase01 % 1) + 1) % 1;
  let raw = 0;
  switch (wave) {
    case 'sine':
      raw = Math.sin(p * 2 * Math.PI);
      break;
    case 'square': {
      const threshold = Math.max(0, Math.min(1, duty / 100));
      raw = p < threshold ? 1 : -1;
      break;
    }
    case 'triangle':
      raw = p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
      break;
    case 'sawtooth':
      raw = 1 - 2 * p;
      break;
    default:
      raw = 0;
  }
  return raw * depth + offset;
}

/**
 * Raw SpO2 heartbeat pulse envelope (systolic peak + dicrotic notch) in [0, 1]
 * scaled by drive.
 *
 * @param {number} beatPhase Normalized beat phase in [0, 1)
 * @param {number} drive 1..500
 * @returns {number}
 */
export function evaluateSpo2Target(beatPhase, drive) {
  const p = ((beatPhase % 1) + 1) % 1;
  // Systolic peak around p = 0.14, dicrotic notch/secondary peak around p = 0.36
  const systolic = Math.exp(-Math.pow((p - 0.14) / 0.055, 2));
  const dicrotic = 0.42 * Math.exp(-Math.pow((p - 0.36) / 0.085, 2));
  const pulse = Math.min(1, systolic + dicrotic);
  return pulse * drive;
}

/**
 * Compute time-consistent exponential smoothing factor for a given dt (seconds)
 * and smooth parameter in [0, 0.99] referenced to 60 Hz frame rate so audio
 * worklet (44.1kHz/48kHz) and visual loop (60Hz) match.
 *
 * @param {number} smooth 0..0.99
 * @param {number} dt seconds
 * @returns {number} alpha in (0, 1]
 */
export function computeSmoothingAlpha(smooth, dt) {
  const clampedSmooth = Math.max(0, Math.min(0.99, smooth));
  if (clampedSmooth <= 0 || dt <= 0) return 1;
  // Reference rate: 60 Hz => per-frame retention = clampedSmooth
  const retention = Math.pow(clampedSmooth, dt * 60);
  return 1 - retention;
}

/**
 * Step SpO2 smoothed state forward by dt seconds.
 *
 * @param {number} currentSmoothed
 * @param {number} beatPhase
 * @param {number} drive
 * @param {number} smooth
 * @param {number} dt
 * @returns {number}
 */
export function stepSpo2Envelope(currentSmoothed, beatPhase, drive, smooth, dt) {
  const target = evaluateSpo2Target(beatPhase, drive);
  const alpha = computeSmoothingAlpha(smooth, dt);
  return currentSmoothed + alpha * (target - currentSmoothed);
}
