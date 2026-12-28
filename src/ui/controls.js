/**
 * DOM bindings for all synthesizer controls, presets, modes, EQ, and spectrum overlay.
 */

import { NOTE_NAMES } from '../dsp/hypotrochoidMath.js';
import { clonePreset, loadPresets, savePresets } from '../state/synthState.js';
import { downloadWavPreview } from '../audio/wavExporter.js';
import { formatRigSummary, loadRigPolarity, saveRigPolarity } from './sharedPolarity.js';
import { attachRightPanelResets } from './suiteCommon.js';

/**
 * Bind all UI controls to `state` and `audioEngine`.
 *
 * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
 * @param {import('../audio/audioEngine.js').AudioEngine} audioEngine
 * @returns {{ updateModulatedReadouts: (mod: { R: number, r: number, d: number }) => void }}
 */
export function initControls(state, audioEngine) {
  const presets = loadPresets();

  const el = {
    R_int: /** @type {HTMLInputElement} */ (document.getElementById('R_int')),
    R_frac: /** @type {HTMLInputElement} */ (document.getElementById('R_frac')),
    r_int: /** @type {HTMLInputElement} */ (document.getElementById('r_int')),
    r_frac: /** @type {HTMLInputElement} */ (document.getElementById('r_frac')),
    d_int: /** @type {HTMLInputElement} */ (document.getElementById('d_int')),
    d_frac: /** @type {HTMLInputElement} */ (document.getElementById('d_frac')),

    R_int_val: document.getElementById('R_int_val'),
    R_frac_val: document.getElementById('R_frac_val'),
    r_int_val: document.getElementById('r_int_val'),
    r_frac_val: document.getElementById('r_frac_val'),
    d_int_val: document.getElementById('d_int_val'),
    d_frac_val: document.getElementById('d_frac_val'),

    R_mod: document.getElementById('R-mod-readout'),
    r_mod: document.getElementById('r-mod-readout'),
    d_mod: document.getElementById('d-mod-readout'),

    lfo_R_enable: /** @type {HTMLInputElement} */ (document.getElementById('lfo-R-enable')),
    lfo_r_enable: /** @type {HTMLInputElement} */ (document.getElementById('lfo-r-enable')),
    lfo_d_enable: /** @type {HTMLInputElement} */ (document.getElementById('lfo-d-enable')),

    lfo_wave: /** @type {HTMLSelectElement} */ (document.getElementById('lfo-wave')),
    lfo_standard: document.getElementById('lfo-standard-controls'),
    lfo_spo2: document.getElementById('lfo-spo2-controls'),

    lfo_rate: /** @type {HTMLInputElement} */ (document.getElementById('lfo-rate')),
    lfo_depth: /** @type {HTMLInputElement} */ (document.getElementById('lfo-depth')),
    lfo_offset: /** @type {HTMLInputElement} */ (document.getElementById('lfo-offset')),
    lfo_duty: /** @type {HTMLInputElement} */ (document.getElementById('lfo-duty')),
    lfo_bpm: /** @type {HTMLInputElement} */ (document.getElementById('lfo-bpm')),
    lfo_drive: /** @type {HTMLInputElement} */ (document.getElementById('lfo-drive')),
    lfo_smooth: /** @type {HTMLInputElement} */ (document.getElementById('lfo-smooth')),

    lfo_rate_val: document.getElementById('lfo-rate-val'),
    lfo_depth_val: document.getElementById('lfo-depth-val'),
    lfo_offset_val: document.getElementById('lfo-offset-val'),
    lfo_duty_val: document.getElementById('lfo-duty-val'),
    lfo_bpm_val: document.getElementById('lfo-bpm-val'),
    lfo_drive_val: document.getElementById('lfo-drive-val'),
    lfo_smooth_val: document.getElementById('lfo-smooth-val'),

    mode_musical: /** @type {HTMLInputElement} */ (document.getElementById('mode-musical')),
    mode_manual: /** @type {HTMLInputElement} */ (document.getElementById('mode-manual')),
    musical_group: /** @type {HTMLFieldSetElement} */ (document.getElementById('musical-group')),
    manual_group: /** @type {HTMLFieldSetElement} */ (document.getElementById('manual-group')),

    note: /** @type {HTMLInputElement} */ (document.getElementById('note')),
    octave: /** @type {HTMLInputElement} */ (document.getElementById('octave')),
    h_lock: /** @type {HTMLInputElement} */ (document.getElementById('h-lock')),
    note_val: document.getElementById('note-val'),
    octave_val: document.getElementById('octave-val'),
    h_lock_val: document.getElementById('h-lock-val'),

    speed_hz: /** @type {HTMLInputElement} */ (document.getElementById('speed-hz')),
    speed_hz_num: /** @type {HTMLInputElement} */ (document.getElementById('speed-hz-num')),

    audio_toggle: /** @type {HTMLButtonElement} */ (document.getElementById('audio-toggle')),
    spectrum_toggle: /** @type {HTMLButtonElement} */ (document.getElementById('spectrum-toggle')),
    save_wav_btn: /** @type {HTMLButtonElement} */ (document.getElementById('save-wav-btn')),

    volume: /** @type {HTMLInputElement} */ (document.getElementById('volume')),
    volume_val: document.getElementById('volume-val'),
    gain_tau: /** @type {HTMLInputElement} */ (document.getElementById('gain-tau')),
    gain_tau_val: document.getElementById('gain-tau-val'),
    fade_in_btn: document.getElementById('fade-in-btn'),
    fade_out_btn: document.getElementById('fade-out-btn'),
    persistence: /** @type {HTMLInputElement} */ (document.getElementById('persistence')),
    persistence_val: document.getElementById('persistence-val'),
    invert_x: /** @type {HTMLInputElement | null} */ (document.getElementById('invert-x')),
    invert_y: /** @type {HTMLInputElement | null} */ (document.getElementById('invert-y')),
    swap_xy: /** @type {HTMLInputElement | null} */ (document.getElementById('swap-xy')),
    rig_cal_badge: document.getElementById('rig-cal-badge'),
    eq_reset_btn: document.getElementById('eq-reset-btn'),

    record_mode: /** @type {HTMLInputElement} */ (document.getElementById('record-mode')),
    preset_status: document.getElementById('preset-status'),

    spectrum_overlay: document.getElementById('spectrum-overlay'),
    fft_size: /** @type {HTMLSelectElement} */ (document.getElementById('fft-size')),
    spec_smooth: /** @type {HTMLInputElement} */ (document.getElementById('spec-smooth')),
    spec_smooth_val: document.getElementById('spec-smooth-val'),
    freq_zoom: /** @type {HTMLInputElement} */ (document.getElementById('freq-zoom')),
    freq_zoom_val: document.getElementById('freq-zoom-val'),
    amp_zoom: /** @type {HTMLInputElement} */ (document.getElementById('amp-zoom')),
    amp_zoom_val: document.getElementById('amp-zoom-val'),
  };

  const eqSliders = /** @type {NodeListOf<HTMLInputElement>} */ (
    document.querySelectorAll('.eq-slider')
  );
  const storeButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.preset-store-btn')
  );
  const loadButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.preset-load-btn')
  );
  const stepButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.step-btn')
  );

  function syncUiFromState() {
    el.R_int.value = String(state.R_int);
    el.R_frac.value = String(state.R_frac);
    el.r_int.value = String(state.r_int);
    el.r_frac.value = String(state.r_frac);
    el.d_int.value = String(state.d_int);
    el.d_frac.value = String(state.d_frac);

    el.R_int_val.textContent = String(state.R_int);
    el.R_frac_val.textContent = `.${String(state.R_frac).padStart(2, '0')}`;
    el.r_int_val.textContent = String(state.r_int);
    el.r_frac_val.textContent = `.${String(state.r_frac).padStart(2, '0')}`;
    el.d_int_val.textContent = String(state.d_int);
    el.d_frac_val.textContent = `.${String(state.d_frac).padStart(2, '0')}`;

    el.lfo_R_enable.checked = state.lfo_R_enable;
    el.lfo_r_enable.checked = state.lfo_r_enable;
    el.lfo_d_enable.checked = state.lfo_d_enable;

    el.lfo_wave.value = state.lfo_wave;
    const isSpo2 = state.lfo_wave === 'spo2';
    el.lfo_standard.classList.toggle('hidden', isSpo2);
    el.lfo_spo2.classList.toggle('hidden', !isSpo2);

    el.lfo_rate.value = String(state.lfo_rate);
    el.lfo_depth.value = String(state.lfo_depth);
    el.lfo_offset.value = String(state.lfo_offset);
    el.lfo_duty.value = String(state.lfo_duty);
    el.lfo_bpm.value = String(state.lfo_bpm);
    el.lfo_drive.value = String(state.lfo_drive);
    el.lfo_smooth.value = String(state.lfo_smooth);

    el.lfo_rate_val.textContent = `${state.lfo_rate.toFixed(2)}Hz`;
    el.lfo_depth_val.textContent = state.lfo_depth.toFixed(1);
    el.lfo_offset_val.textContent = state.lfo_offset.toFixed(1);
    el.lfo_duty_val.textContent = `${state.lfo_duty}%`;
    el.lfo_bpm_val.textContent = String(state.lfo_bpm);
    el.lfo_drive_val.textContent = String(state.lfo_drive);
    el.lfo_smooth_val.textContent = state.lfo_smooth.toFixed(2);

    const isMusical = state.speed_mode === 'musical';
    el.mode_musical.checked = isMusical;
    el.mode_manual.checked = !isMusical;
    el.musical_group.disabled = !isMusical;
    el.manual_group.disabled = isMusical;
    el.musical_group.classList.toggle('dimmed', !isMusical);
    el.manual_group.classList.toggle('dimmed', isMusical);

    el.note.value = String(state.note);
    el.octave.value = String(state.octave);
    el.h_lock.value = String(state.h_lock);
    el.note_val.textContent = NOTE_NAMES[state.note] ?? 'A';
    el.octave_val.textContent = String(state.octave);
    el.h_lock_val.textContent = `F${state.h_lock}`;

    el.speed_hz.value = String(state.speed_hz);
    el.speed_hz_num.value = String(state.speed_hz);

    el.volume.value = String(state.volume);
    el.volume_val.textContent = state.volume.toFixed(2);
    el.gain_tau.value = String(state.gainTauSec);
    el.gain_tau_val.textContent = `${state.gainTauSec.toFixed(1)}s`;
    el.persistence.value = String(state.persistence);
    el.persistence_val.textContent = `${state.persistence}ms`;
    if (el.invert_x) el.invert_x.checked = state.invertX;
    if (el.invert_y) el.invert_y.checked = state.invertY;
    if (el.swap_xy) el.swap_xy.checked = state.swapXY;
    if (el.rig_cal_badge) el.rig_cal_badge.textContent = `${formatRigSummary(state)} — Calibrate ↗`;

    eqSliders.forEach((slider) => {
      const idx = Number(slider.dataset.eqIndex);
      const val = state.eq[idx] ?? 0;
      slider.value = String(val);
      const label = document.getElementById(`eq-val-${idx}`);
      if (label) label.textContent = String(val);
    });

    el.record_mode.checked = state.recordMode;
    storeButtons.forEach((btn) => {
      btn.disabled = !state.recordMode;
    });

    el.spectrum_overlay.classList.toggle('hidden', !state.spectrumVisible);
    el.spectrum_toggle.textContent = state.spectrumVisible ? 'Hide Spectrum' : 'Show Spectrum';
    el.fft_size.value = String(state.fftSize);
    el.spec_smooth.value = String(state.spectrumSmoothing);
    el.spec_smooth_val.textContent = state.spectrumSmoothing.toFixed(2);
    el.freq_zoom.value = String(state.freqZoom);
    el.freq_zoom_val.textContent = `${state.freqZoom}Hz`;
    el.amp_zoom.value = String(state.ampZoom);
    el.amp_zoom_val.textContent = `${state.ampZoom.toFixed(1)}x`;

    audioEngine.syncState(state);
  }

  // Bind integer & fractional sliders
  const intFracKeys = ['R_int', 'R_frac', 'r_int', 'r_frac', 'd_int', 'd_frac'];
  for (const key of intFracKeys) {
    el[key].addEventListener('input', () => {
      state[key] = Number(el[key].value);
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    });
  }

  // Stepper buttons (- / +)
  stepButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.stepTarget;
      const delta = Number(btn.dataset.stepDelta);
      if (!target) return;
      const next = Math.max(1, Math.min(200, state[target] + delta));
      state[target] = next;
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    });
  });

  // LFO checkboxes & controls
  el.lfo_R_enable.addEventListener('change', () => {
    state.lfo_R_enable = el.lfo_R_enable.checked;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.lfo_r_enable.addEventListener('change', () => {
    state.lfo_r_enable = el.lfo_r_enable.checked;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.lfo_d_enable.addEventListener('change', () => {
    state.lfo_d_enable = el.lfo_d_enable.checked;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });

  el.lfo_wave.addEventListener('change', () => {
    state.lfo_wave = /** @type {any} */ (el.lfo_wave.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });

  const lfoNumKeys = [
    ['lfo_rate', 'lfo_rate'],
    ['lfo_depth', 'lfo_depth'],
    ['lfo_offset', 'lfo_offset'],
    ['lfo_duty', 'lfo_duty'],
    ['lfo_bpm', 'lfo_bpm'],
    ['lfo_drive', 'lfo_drive'],
    ['lfo_smooth', 'lfo_smooth'],
  ];
  for (const [elKey, stateKey] of lfoNumKeys) {
    el[elKey].addEventListener('input', () => {
      state[stateKey] = Number(el[elKey].value);
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    });
  }

  // Speed mode radio toggle
  el.mode_musical.addEventListener('change', () => {
    if (el.mode_musical.checked) {
      state.speed_mode = 'musical';
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    }
  });
  el.mode_manual.addEventListener('change', () => {
    if (el.mode_manual.checked) {
      state.speed_mode = 'manual';
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    }
  });

  // Musical controls
  el.note.addEventListener('input', () => {
    state.note = Number(el.note.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.octave.addEventListener('input', () => {
    state.octave = Number(el.octave.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.h_lock.addEventListener('input', () => {
    state.h_lock = Number(el.h_lock.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });

  // Manual speed slider & synced number input
  el.speed_hz.addEventListener('input', () => {
    state.speed_hz = Number(el.speed_hz.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.speed_hz_num.addEventListener('input', () => {
    const val = Number(el.speed_hz_num.value);
    if (Number.isFinite(val)) {
      state.speed_hz = Math.max(20, Math.min(20000, val));
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    }
  });

  // Volume, gain glide, fade, polarity & persistence
  el.volume.addEventListener('input', () => {
    state.volume = Number(el.volume.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.gain_tau.addEventListener('input', () => {
    state.gainTauSec = Number(el.gain_tau.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.fade_in_btn.addEventListener('click', () => {
    state.volume = 0.85;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.fade_out_btn.addEventListener('click', () => {
    state.volume = 0.0;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.persistence.addEventListener('input', () => {
    state.persistence = Number(el.persistence.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  if (el.invert_x && el.invert_y && el.swap_xy) {
    const onPolarityChange = () => {
      state.invertX = el.invert_x.checked;
      state.invertY = el.invert_y.checked;
      state.swapXY = el.swap_xy.checked;
      saveRigPolarity(state);
      syncUiFromState();
      attachRightPanelResets(document.getElementById('right-panel'));
    };
    el.invert_x.addEventListener('change', onPolarityChange);
    el.invert_y.addEventListener('change', onPolarityChange);
    el.swap_xy.addEventListener('change', onPolarityChange);
  }
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === 'xy_rig_polarity_v1') {
      const pol = loadRigPolarity();
      state.invertX = pol.invertX;
      state.invertY = pol.invertY;
      state.swapXY = pol.swapXY;
      syncUiFromState();
    }
  });
  el.eq_reset_btn.addEventListener('click', () => {
    state.eq = [0, 0, 0, 0, 0, 0];
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });

  // 6-band EQ
  eqSliders.forEach((slider) => {
    slider.addEventListener('input', () => {
      const idx = Number(slider.dataset.eqIndex);
      state.eq[idx] = Number(slider.value);
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    });
  });

  // Audio start/stop
  el.audio_toggle.addEventListener('click', async () => {
    if (audioEngine.isPlaying) {
      await audioEngine.stop();
      el.audio_toggle.textContent = 'Start Audio';
      el.audio_toggle.classList.remove('active');
    } else {
      try {
        await audioEngine.start(state);
        el.audio_toggle.textContent = 'Stop Audio';
        el.audio_toggle.classList.add('active');
      } catch (err) {
        console.error('Failed to start audio engine:', err);
      }
    }
  });

  // Spectrum toggle & controls
  el.spectrum_toggle.addEventListener('click', () => {
    state.spectrumVisible = !state.spectrumVisible;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.fft_size.addEventListener('change', () => {
    state.fftSize = Number(el.fft_size.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.spec_smooth.addEventListener('input', () => {
    state.spectrumSmoothing = Number(el.spec_smooth.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.freq_zoom.addEventListener('input', () => {
    state.freqZoom = Number(el.freq_zoom.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });
  el.amp_zoom.addEventListener('input', () => {
    state.ampZoom = Number(el.amp_zoom.value);
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });

  // Record Mode safety switch & Preset Load / Store
  el.record_mode.addEventListener('change', () => {
    state.recordMode = el.record_mode.checked;
    syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
  });

  loadButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const slot = Number(btn.dataset.slot);
      const preset = presets[slot];
      if (!preset) return;
      Object.assign(state, clonePreset(preset));
      el.preset_status.textContent = `Loaded ${slot + 1}`;
      syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));
    });
  });

  storeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.recordMode) return;
      const slot = Number(btn.dataset.slot);
      presets[slot] = {
        name: `User Preset ${slot + 1}`,
        R_int: state.R_int,
        R_frac: state.R_frac,
        lfo_R_enable: state.lfo_R_enable,
        r_int: state.r_int,
        r_frac: state.r_frac,
        lfo_r_enable: state.lfo_r_enable,
        d_int: state.d_int,
        d_frac: state.d_frac,
        lfo_d_enable: state.lfo_d_enable,
        lfo_wave: state.lfo_wave,
        lfo_rate: state.lfo_rate,
        lfo_depth: state.lfo_depth,
        lfo_offset: state.lfo_offset,
        lfo_duty: state.lfo_duty,
        lfo_bpm: state.lfo_bpm,
        lfo_drive: state.lfo_drive,
        lfo_smooth: state.lfo_smooth,
        speed_mode: state.speed_mode,
        note: state.note,
        octave: state.octave,
        h_lock: state.h_lock,
        speed_hz: state.speed_hz,
        volume: state.volume,
        persistence: state.persistence,
        eq: [...state.eq],
      };
      savePresets(presets);
      el.preset_status.textContent = `Stored ${slot + 1}`;
    });
  });

  // Save 5s WAV Preview
  el.save_wav_btn.addEventListener('click', () => {
    downloadWavPreview(state);
  });

  syncUiFromState();
  attachRightPanelResets(document.getElementById('right-panel'));

  return {
    updateModulatedReadouts(mod) {
      el.R_mod.textContent = `(${mod.R.toFixed(2)})`;
      el.r_mod.textContent = `(${mod.r.toFixed(2)})`;
      el.d_mod.textContent = `(${mod.d.toFixed(2)})`;
    },
  };
}
