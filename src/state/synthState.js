/**
 * Typed synthesizer state, 4 default presets, and localStorage persistence.
 */

import { loadRigPolarity } from '../ui/sharedPolarity.js';

const STORAGE_KEY = 'hypotrochoid_synth_presets_v1';

export const EQ_FREQUENCIES = [500, 1000, 2000, 4000, 8000, 16000];

/**
 * @typedef {Object} SynthPreset
 * @property {string} name
 * @property {number} R_int
 * @property {number} R_frac
 * @property {boolean} lfo_R_enable
 * @property {number} r_int
 * @property {number} r_frac
 * @property {boolean} lfo_r_enable
 * @property {number} d_int
 * @property {number} d_frac
 * @property {boolean} lfo_d_enable
 * @property {'sine'|'square'|'triangle'|'sawtooth'|'spo2'} lfo_wave
 * @property {number} lfo_rate
 * @property {number} lfo_depth
 * @property {number} lfo_offset
 * @property {number} lfo_duty
 * @property {number} lfo_bpm
 * @property {number} lfo_drive
 * @property {number} lfo_smooth
 * @property {'musical'|'manual'} speed_mode
 * @property {number} note
 * @property {number} octave
 * @property {number} h_lock
 * @property {number} speed_hz
 * @property {number} volume
 * @property {number} persistence
 * @property {number[]} eq
 */

/** @type {SynthPreset[]} */
export const DEFAULT_PRESETS = [
  {
    name: 'Preset 1: 5-Petal Star',
    R_int: 100,
    R_frac: 0,
    lfo_R_enable: false,
    r_int: 60,
    r_frac: 0,
    lfo_r_enable: false,
    d_int: 80,
    d_frac: 0,
    lfo_d_enable: true,
    lfo_wave: 'sine',
    lfo_rate: 0.25,
    lfo_depth: 18.0,
    lfo_offset: 0,
    lfo_duty: 50,
    lfo_bpm: 72,
    lfo_drive: 45,
    lfo_smooth: 0.85,
    speed_mode: 'musical',
    note: 9, // A
    octave: 2,
    h_lock: 1,
    speed_hz: 110.0,
    volume: 1.0,
    persistence: 250,
    eq: [0, 0, 0, 0, 0, 0],
  },
  {
    name: 'Preset 2: Hypocycloid Rose',
    R_int: 120,
    R_frac: 0,
    lfo_R_enable: false,
    r_int: 45,
    r_frac: 0,
    lfo_r_enable: true,
    d_int: 65,
    d_frac: 0,
    lfo_d_enable: false,
    lfo_wave: 'triangle',
    lfo_rate: 0.15,
    lfo_depth: 12.0,
    lfo_offset: 0,
    lfo_duty: 50,
    lfo_bpm: 72,
    lfo_drive: 40,
    lfo_smooth: 0.85,
    speed_mode: 'musical',
    note: 4, // E
    octave: 3,
    h_lock: 2,
    speed_hz: 164.8,
    volume: 1.0,
    persistence: 350,
    eq: [0, -3, -6, -6, -12, -18],
  },
  {
    name: 'Preset 3: SpO2 Heartbeat',
    R_int: 110,
    R_frac: 0,
    lfo_R_enable: false,
    r_int: 35,
    r_frac: 0,
    lfo_r_enable: false,
    d_int: 45,
    d_frac: 0,
    lfo_d_enable: true,
    lfo_wave: 'spo2',
    lfo_rate: 0.5,
    lfo_depth: 15.0,
    lfo_offset: 0,
    lfo_duty: 50,
    lfo_bpm: 72,
    lfo_drive: 65,
    lfo_smooth: 0.82,
    speed_mode: 'musical',
    note: 0, // C
    octave: 3,
    h_lock: 1,
    speed_hz: 130.8,
    volume: 1.0,
    persistence: 220,
    eq: [0, 0, -4, -8, -12, -16],
  },
  {
    name: 'Preset 4: Harmonic Web',
    R_int: 150,
    R_frac: 0,
    lfo_R_enable: true,
    r_int: 42,
    r_frac: 50,
    lfo_r_enable: false,
    d_int: 95,
    d_frac: 0,
    lfo_d_enable: true,
    lfo_wave: 'sawtooth',
    lfo_rate: 0.4,
    lfo_depth: 10.0,
    lfo_offset: 0,
    lfo_duty: 50,
    lfo_bpm: 90,
    lfo_drive: 50,
    lfo_smooth: 0.8,
    speed_mode: 'manual',
    note: 7, // G
    octave: 2,
    h_lock: 3,
    speed_hz: 82.4,
    volume: 1.0,
    persistence: 400,
    eq: [-2, -2, -4, -6, -10, -14],
  },
];

/**
 * Create a deep copy of a preset object.
 * @param {SynthPreset} preset
 * @returns {SynthPreset}
 */
export function clonePreset(preset) {
  return {
    ...preset,
    eq: [...preset.eq],
  };
}

/**
 * Load all 4 preset slots from localStorage, falling back to DEFAULT_PRESETS.
 * @returns {SynthPreset[]}
 */
export function loadPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PRESETS.map(clonePreset);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length !== 4) {
      return DEFAULT_PRESETS.map(clonePreset);
    }
    return parsed.map((p, idx) => ({
      ...clonePreset(DEFAULT_PRESETS[idx]),
      ...p,
      eq: Array.isArray(p.eq) && p.eq.length === 6 ? [...p.eq] : [...DEFAULT_PRESETS[idx].eq],
    }));
  } catch {
    return DEFAULT_PRESETS.map(clonePreset);
  }
}

/**
 * Persist all 4 preset slots to localStorage.
 * @param {SynthPreset[]} presets
 */
export function savePresets(presets) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

/**
 * Create initial runtime state including spectrum, glide, and shared rig polarity settings.
 */
export function createInitialState() {
  const polarity = loadRigPolarity();
  return {
    ...clonePreset(DEFAULT_PRESETS[0]),
    gainTauSec: 1.5,
    invertX: polarity.invertX,
    invertY: polarity.invertY,
    swapXY: polarity.swapXY,
    spectrumVisible: false,
    fftSize: 4096,
    spectrumSmoothing: 0.8,
    freqZoom: 22050,
    ampZoom: 1,
    recordMode: false,
  };
}

/**
 * Compute base (unmodulated) R, r, d from integer + fractional parts.
 * @param {ReturnType<typeof createInitialState>} state
 */
export function getBaseParams(state) {
  return {
    R: state.R_int + state.R_frac / 100,
    r: state.r_int + state.r_frac / 100,
    d: state.d_int + state.d_frac / 100,
  };
}
