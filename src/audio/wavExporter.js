/**
 * Offline 5-second 44.1 kHz 16-bit stereo PCM WAV renderer & downloader.
 */

import {
  evaluateHypotrochoid,
  evaluateStandardLfo,
  musicalToThetaPerSec,
  stepSpo2Envelope,
} from '../dsp/hypotrochoidMath.js';
import { getBaseParams } from '../state/synthState.js';

export const WAV_SAMPLE_RATE = 44100;
export const WAV_DURATION_SEC = 5;
export const WAV_NUM_CHANNELS = 2;
export const WAV_BITS_PER_SAMPLE = 16;

/**
 * Write an ASCII string into a DataView.
 * @param {DataView} view
 * @param {number} offset
 * @param {string} str
 */
function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Offline-render `durationSec` seconds of stereo hypotrochoid audio into a
 * valid 16-bit PCM RIFF/WAVE ArrayBuffer.
 *
 * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
 * @param {number} [durationSec=5]
 * @param {number} [sampleRate=44100]
 * @returns {ArrayBuffer}
 */
export function renderHypotrochoidWav(
  state,
  durationSec = WAV_DURATION_SEC,
  sampleRate = WAV_SAMPLE_RATE
) {
  const numFrames = Math.floor(durationSec * sampleRate);
  const blockAlign = WAV_NUM_CHANNELS * (WAV_BITS_PER_SAMPLE / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF header
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');

  // fmt chunk
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, WAV_NUM_CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, WAV_BITS_PER_SAMPLE, true);

  // data chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const base = getBaseParams(state);
  const thetaPerSec =
    state.speed_mode === 'musical'
      ? musicalToThetaPerSec(state.note, state.octave, state.h_lock).thetaPerSec
      : state.speed_hz;

  const dt = 1 / sampleRate;
  const twoPi = 2 * Math.PI;
  let theta = 0;
  let lfoPhase = 0;
  let spo2Smoothed = 0;
  let byteOffset = 44;

  for (let i = 0; i < numFrames; i++) {
    let lfoVal = 0;
    if (state.lfo_wave === 'spo2') {
      lfoPhase = (lfoPhase + (state.lfo_bpm / 60) * dt) % 1;
      spo2Smoothed = stepSpo2Envelope(
        spo2Smoothed,
        lfoPhase,
        state.lfo_drive,
        state.lfo_smooth,
        dt
      );
      lfoVal = spo2Smoothed;
    } else {
      lfoPhase = (lfoPhase + state.lfo_rate * dt) % 1;
      lfoVal = evaluateStandardLfo(
        state.lfo_wave,
        lfoPhase,
        state.lfo_depth,
        state.lfo_offset,
        state.lfo_duty
      );
    }

    const R = state.lfo_R_enable ? base.R + lfoVal : base.R;
    const r = state.lfo_r_enable ? base.r + lfoVal : base.r;
    const d = state.lfo_d_enable ? base.d + lfoVal : base.d;

    theta += thetaPerSec * twoPi * dt;
    const { x, y, norm } = evaluateHypotrochoid(R, r, d, theta);

    const sampleL = Math.max(-1, Math.min(1, (x / norm) * state.volume));
    const sampleR = Math.max(-1, Math.min(1, (y / norm) * state.volume));

    view.setInt16(byteOffset, Math.round(sampleL * 32767), true);
    view.setInt16(byteOffset + 2, Math.round(sampleR * 32767), true);
    byteOffset += 4;
  }

  return buffer;
}

/**
 * Trigger browser download of `hypotrochoid_preview.wav`.
 * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
 */
export function downloadWavPreview(state) {
  const wavBuffer = renderHypotrochoidWav(state, WAV_DURATION_SEC, WAV_SAMPLE_RATE);
  const blob = new Blob([wavBuffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'hypotrochoid_preview.wav';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
