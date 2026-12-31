/**
 * Shared UI & Web Audio helpers for the DC-Coupled X-Y Synthesizer Suite:
 * - 6-Band Peaking EQ filter chain + DOM bindings + Flat reset
 * - Shared X-Y rig polarity & axis-swap checkbox bindings
 * - Named localStorage Patch Manager (Save / Load / Delete)
 */

import { formatRigSummary, loadRigPolarity, saveRigPolarity } from './sharedPolarity.js';

export const EQ_FREQS = [500, 1000, 2000, 4000, 8000, 16000];

/**
 * Create and series-connect the 6-band peaking EQ BiquadFilterNodes.
 * @param {AudioContext} audioCtx
 * @param {HTMLInputElement[]} eqSliders
 * @returns {BiquadFilterNode[]}
 */
export function createEqChain(audioCtx, eqSliders) {
  const nodes = EQ_FREQS.map((freq, idx) => {
    const f = audioCtx.createBiquadFilter();
    f.type = 'peaking';
    f.frequency.value = freq;
    f.Q.value = 1.41;
    f.gain.value = Number(eqSliders[idx]?.value ?? 0);
    return f;
  });
  for (let i = 0; i < nodes.length - 1; i++) {
    nodes[i].connect(nodes[i + 1]);
  }
  return nodes;
}

/**
 * Bind the 6 vertical `.eq-slider` inputs and `#eq-reset-btn` Flat button.
 * @param {{
 *   getNodes: () => BiquadFilterNode[],
 *   getCtx: () => AudioContext | null,
 * }} opts
 */
export function bindEqControls({ getNodes, getCtx }) {
  const sliders = /** @type {HTMLInputElement[]} */ (
    Array.from(document.querySelectorAll('.eq-slider'))
  );
  const resetBtn = document.getElementById('eq-reset-btn');

  function applyValues(vals, tau = 0.01) {
    const nodes = getNodes();
    const ctx = getCtx();
    sliders.forEach((s, idx) => {
      const val = Number(vals[idx] ?? 0);
      s.value = String(val);
      const lbl = document.getElementById(`eq-val-${idx}`);
      if (lbl) lbl.textContent = String(val);
      if (nodes[idx] && ctx) {
        nodes[idx].gain.setTargetAtTime(val, ctx.currentTime, tau);
      }
    });
  }

  sliders.forEach((slider, idx) => {
    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      const lbl = document.getElementById(`eq-val-${idx}`);
      if (lbl) lbl.textContent = String(val);
      const nodes = getNodes();
      const ctx = getCtx();
      if (nodes[idx] && ctx) {
        nodes[idx].gain.setTargetAtTime(val, ctx.currentTime, 0.01);
      }
    });
  });

  if (resetBtn) {
    resetBtn.addEventListener('click', () => applyValues([0, 0, 0, 0, 0, 0]));
  }

  attachEqSpectrum({ getNodes, getCtx });

  return {
    sliders,
    getValues: () => sliders.map((s) => Number(s.value)),
    setValues: applyValues,
  };
}

/**
 * Injects a super low-key post-EQ mini spectrum analyzer directly underneath
 * `.eq-grid`, aligned logarithmically with the 500Hz–16kHz EQ bands.
 * Zero-allocation per animation frame.
 *
 * @param {{
 *   getNodes: () => BiquadFilterNode[],
 *   getCtx: () => AudioContext | null,
 * }} opts
 */
export function attachEqSpectrum({ getNodes, getCtx }) {
  const eqGrid = document.querySelector('.eq-grid');
  if (!eqGrid || !eqGrid.parentElement || eqGrid.parentElement.querySelector('.eq-spec-canvas')) {
    return;
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'eq-spec-canvas';
  canvas.width = 220;
  canvas.height = 34;
  canvas.style.width = '100%';
  canvas.style.height = '34px';
  canvas.style.display = 'block';
  canvas.style.marginTop = '7px';
  canvas.style.borderRadius = '4px';
  canvas.style.background = 'rgba(4, 10, 7, 0.72)';
  canvas.style.border = '1px solid rgba(56, 255, 122, 0.14)';
  eqGrid.insertAdjacentElement('afterend', canvas);

  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return;

  /** @type {AnalyserNode | null} */
  let analyser = null;
  /** @type {AudioNode | null} */
  let tappedNode = null;
  const bins = new Uint8Array(256);
  const numBars = 36;
  // Exact 6-octave log span matching the 6 centered EQ columns (500, 1k, 2k, 4k, 8k, 16k):
  // left edge = 500 / sqrt(2) = 353.55 Hz, right edge = 16000 * sqrt(2) = 22627.4 Hz
  const logMin = Math.log(500 / Math.SQRT2);
  const logMax = Math.log(16000 * Math.SQRT2);

  function renderSpec() {
    requestAnimationFrame(renderSpec);
    const audioCtx = getCtx();
    const nodes = getNodes();
    const tail = nodes && nodes.length > 0 ? nodes[nodes.length - 1] : null;

    if (audioCtx && tail && tail !== tappedNode) {
      try {
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.74;
        tail.connect(analyser);
        tappedNode = tail;
      } catch {
        analyser = null;
        tappedNode = null;
      }
    } else if (!audioCtx || !tail) {
      analyser = null;
      tappedNode = null;
    }

    const w = canvas.width;
    const h = canvas.height;
    ctx2d.clearRect(0, 0, w, h);

    // Subtle baseline
    ctx2d.fillStyle = 'rgba(56, 255, 122, 0.12)';
    ctx2d.fillRect(0, h - 1, w, 1);

    if (!analyser || !audioCtx) return;

    analyser.getByteFrequencyData(bins);
    const nyquist = audioCtx.sampleRate * 0.5;
    const barW = w / numBars;

    for (let i = 0; i < numBars; i++) {
      const f0 = Math.exp(logMin + (i / numBars) * (logMax - logMin));
      const f1 = Math.exp(logMin + ((i + 1) / numBars) * (logMax - logMin));
      const b0 = Math.max(0, Math.min(bins.length - 1, Math.floor((f0 / nyquist) * bins.length)));
      const b1 = Math.max(b0, Math.min(bins.length - 1, Math.ceil((f1 / nyquist) * bins.length)));
      let peak = 0;
      for (let b = b0; b <= b1; b++) {
        if (bins[b] > peak) peak = bins[b];
      }
      const norm = peak / 255;
      const barH = Math.max(1, norm * (h - 4));
      ctx2d.fillStyle = `rgba(56, 255, 122, ${(0.18 + norm * 0.42).toFixed(2)})`;
      ctx2d.fillRect(i * barW + 1, h - barH - 1, Math.max(1, barW - 2), barH);
    }
  }

  requestAnimationFrame(renderSpec);
}

/**
 * Load shared rig polarity into `target` and bind `#invert-x`, `#invert-y`, `#swap-xy`
 * when present (on `calibration.html`), or display `#rig-cal-badge` status on synth tabs.
 * @param {Record<string, any>} target
 * @param {() => void} onChange
 */
export function bindPolarityControls(target, onChange) {
  const badge = document.getElementById('rig-cal-badge');
  const applyFromStorage = () => {
    const pol = loadRigPolarity();
    target.invertX = pol.invertX;
    target.invertY = pol.invertY;
    target.swapXY = pol.swapXY;
    if (badge) badge.textContent = `${formatRigSummary(pol)} — Calibrate ↗`;
  };
  applyFromStorage();

  const invX = /** @type {HTMLInputElement | null} */ (document.getElementById('invert-x'));
  const invY = /** @type {HTMLInputElement | null} */ (document.getElementById('invert-y'));
  const swap = /** @type {HTMLInputElement | null} */ (document.getElementById('swap-xy'));

  if (invX && invY && swap) {
    invX.checked = target.invertX;
    invY.checked = target.invertY;
    swap.checked = target.swapXY;

    const sync = () => {
      target.invertX = invX.checked;
      target.invertY = invY.checked;
      target.swapXY = swap.checked;
      saveRigPolarity(target);
      if (badge) badge.textContent = `${formatRigSummary(target)} — Calibrate ↗`;
      onChange();
    };
    invX.addEventListener('change', sync);
    invY.addEventListener('change', sync);
    swap.addEventListener('change', sync);
  }

  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === 'xy_rig_polarity_v1') {
      applyFromStorage();
      if (invX) invX.checked = target.invertX;
      if (invY) invY.checked = target.invertY;
      if (swap) swap.checked = target.swapXY;
      onChange();
    }
  });
}

/**
 * Bind named localStorage Patch Save / Load / Delete UI (`#patch-name`, `#patch-list`, `#patch-save`, `#patch-load`, `#patch-delete`, `#patch-status`).
 * @param {{
 *   storageKey: string,
 *   defaultPatches?: Record<string, any>,
 *   capturePatch: () => any,
 *   applyPatch: (patch: any) => void,
 *   loadVerb?: string,
 * }} opts
 */
export function initPatchManager({
  storageKey,
  defaultPatches = {},
  capturePatch,
  applyPatch,
  loadVerb = 'Loaded',
}) {
  const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('patch-name'));
  const listSelect = /** @type {HTMLSelectElement} */ (document.getElementById('patch-list'));
  const saveBtn = document.getElementById('patch-save');
  const loadBtn = document.getElementById('patch-load');
  const delBtn = document.getElementById('patch-delete');
  const statusEl = document.getElementById('patch-status');

  function getPatches() {
    const defaults = structuredClone(defaultPatches);
    try {
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return { ...defaults, ...parsed };
      }
    } catch {
      // ignore storage errors
    }
    return defaults;
  }

  function setPatches(patches) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(patches));
    } catch {
      // ignore storage errors
    }
  }

  function refresh(selected = '') {
    const patches = getPatches();
    const names = Object.keys(patches).sort((a, b) => a.localeCompare(b));
    listSelect.innerHTML = '';
    if (names.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- No saved patches --';
      listSelect.appendChild(opt);
      return;
    }
    for (const name of names) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      if (name === selected) opt.selected = true;
      listSelect.appendChild(opt);
    }
  }

  function save() {
    const name = nameInput.value.trim();
    if (!name) {
      if (statusEl) statusEl.textContent = 'Enter a patch name first';
      return;
    }
    const patches = getPatches();
    patches[name] = capturePatch();
    setPatches(patches);
    refresh(name);
    if (statusEl) statusEl.textContent = `Saved "${name}"`;
  }

  saveBtn?.addEventListener('click', save);
  nameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
  });
  loadBtn?.addEventListener('click', () => {
    const name = listSelect.value;
    const patches = getPatches();
    if (!name || !patches[name]) return;
    applyPatch(patches[name]);
    nameInput.value = name;
    if (statusEl) statusEl.textContent = `${loadVerb} "${name}"`;
  });
  delBtn?.addEventListener('click', () => {
    const name = listSelect.value;
    const patches = getPatches();
    if (!name || !patches[name]) return;
    delete patches[name];
    setPatches(patches);
    refresh();
    if (statusEl) statusEl.textContent = `Deleted "${name}"`;
  });

  refresh();

  return {
    refresh,
    saveNamedPatch(name, patchObj) {
      const clean = String(name || '').trim();
      if (!clean) return;
      const patches = getPatches();
      patches[clean] = patchObj;
      setPatches(patches);
      refresh(clean);
      if (nameInput) nameInput.value = clean;
      if (statusEl) statusEl.textContent = `Saved "${clean}"`;
    },
  };
}

export const SAVED_LASER_SINK_KEY = 'spirograph.laserSinkId';
export const SAVED_MIRROR_SINK_KEY = 'spirograph.mirrorSinkId';

/**
 * Shared Dual-Output "Laser DAC" + "Mirror Out" audio bridge (`setSinkId`)
 * across all tabs. Auto-injects selector rows above `anchorEl` if not already
 * in the DOM, and syncs both selections across tabs via localStorage.
 *
 * @param {{
 *   getCtx: () => AudioContext | null,
 *   anchorEl?: HTMLElement | null,
 * }} opts
 */
export function bindOutputSinkControl({ getCtx, anchorEl = null }) {
  let selectEl = /** @type {HTMLSelectElement | null} */ (document.getElementById('output-select'));
  let mirrorEl = /** @type {HTMLSelectElement | null} */ (document.getElementById('output-mirror-select'));
  let refreshBtn = document.getElementById('output-refresh-btn');
  let statusEl = document.getElementById('output-status');

  const anchor =
    anchorEl ||
    document.getElementById('audio-btn') ||
    document.getElementById('audio-toggle') ||
    document.getElementById('toggle-audio');

  if (!selectEl && anchor && anchor.parentElement) {
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginBottom = '5px';
    row.style.gap = '6px';
    row.innerHTML =
      '<label for="output-select" style="flex:0 0 auto;min-width:64px;">Laser DAC</label>' +
      '<select id="output-select" style="flex:1;min-width:0;"><option value="">System Default Output</option></select>' +
      '<button type="button" id="output-refresh-btn" class="mini-btn" title="Refresh audio output devices">↻</button>';
    anchor.parentElement.insertBefore(row, anchor);
    selectEl = /** @type {HTMLSelectElement} */ (row.querySelector('#output-select'));
    refreshBtn = row.querySelector('#output-refresh-btn');
  }

  if (!mirrorEl && anchor && anchor.parentElement) {
    const row2 = document.createElement('div');
    row2.className = 'row';
    row2.style.marginBottom = '6px';
    row2.style.gap = '6px';
    row2.innerHTML =
      '<label for="output-mirror-select" style="flex:0 0 auto;min-width:64px;">Mirror Out</label>' +
      '<select id="output-mirror-select" style="flex:1;min-width:0;"><option value="">Off (Single Output)</option></select>';
    anchor.parentElement.insertBefore(row2, anchor);
    mirrorEl = /** @type {HTMLSelectElement} */ (row2.querySelector('#output-mirror-select'));
  }

  /** @type {MediaStreamAudioDestinationNode | null} */
  let mirrorDest = null;
  /** @type {AudioNode | null} */
  let mirrorSource = null;
  /** @type {HTMLAudioElement | null} */
  let mirrorAudioEl = null;

  function stopMirror() {
    if (mirrorSource && mirrorDest) {
      try { mirrorSource.disconnect(mirrorDest); } catch { /* ignore */ }
    }
    if (mirrorAudioEl) {
      try {
        mirrorAudioEl.pause();
        mirrorAudioEl.srcObject = null;
      } catch { /* ignore */ }
      mirrorAudioEl = null;
    }
    mirrorDest = null;
    mirrorSource = null;
  }

  async function syncMirrorBridge() {
    const mirrorId = mirrorEl ? mirrorEl.value : '';
    try {
      if (mirrorId) localStorage.setItem(SAVED_MIRROR_SINK_KEY, mirrorId);
      else localStorage.removeItem(SAVED_MIRROR_SINK_KEY);
    } catch { /* ignore */ }

    if (!mirrorId || !mirrorDest) {
      if (mirrorAudioEl) {
        try { mirrorAudioEl.pause(); } catch { /* ignore */ }
      }
      return;
    }
    if (!mirrorAudioEl) {
      mirrorAudioEl = new Audio();
      mirrorAudioEl.autoplay = true;
      mirrorAudioEl.srcObject = mirrorDest.stream;
    }
    try {
      if (typeof mirrorAudioEl.setSinkId === 'function') {
        await mirrorAudioEl.setSinkId(mirrorId);
      }
      await mirrorAudioEl.play();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `⚠ Mirror out failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  async function attachMirrorSource(ctx, sourceNode) {
    stopMirror();
    if (!ctx || !sourceNode || typeof ctx.createMediaStreamDestination !== 'function') return;
    mirrorDest = ctx.createMediaStreamDestination();
    mirrorSource = sourceNode;
    sourceNode.connect(mirrorDest);
    await syncMirrorBridge();
  }

  async function populate(unlockLabels = false) {
    if (!selectEl || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      if (unlockLabels) {
        try {
          const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
          tmp.getTracks().forEach((t) => t.stop());
        } catch {
          // ignore if mic declined
        }
      }
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioOuts = devices.filter((d) => d.kind === 'audiooutput');
      const savedPrimary = selectEl.value || localStorage.getItem(SAVED_LASER_SINK_KEY) || '';
      const savedMirror = (mirrorEl && mirrorEl.value) || localStorage.getItem(SAVED_MIRROR_SINK_KEY) || '';

      selectEl.innerHTML = '<option value="">System Default Output</option>';
      if (mirrorEl) mirrorEl.innerHTML = '<option value="">Off (Single Output)</option>';

      let idx = 1;
      for (const d of audioOuts) {
        if (d.deviceId === 'default') continue;
        const text = d.label || `Audio Output ${idx}`;
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = text;
        if (d.deviceId === savedPrimary) opt.selected = true;
        selectEl.appendChild(opt);

        if (mirrorEl) {
          const opt2 = document.createElement('option');
          opt2.value = d.deviceId;
          opt2.textContent = text;
          if (d.deviceId === savedMirror) opt2.selected = true;
          mirrorEl.appendChild(opt2);
        }
        idx += 1;
      }
    } catch {
      // ignore
    }
  }

  async function applyToContext(ctx) {
    if (!selectEl) return;
    const sinkId = selectEl.value;
    try {
      if (sinkId) localStorage.setItem(SAVED_LASER_SINK_KEY, sinkId);
      else localStorage.removeItem(SAVED_LASER_SINK_KEY);
    } catch {
      // ignore
    }
    const label = selectEl.options[selectEl.selectedIndex]?.textContent || 'System Default Output';
    const mirrorLabel =
      mirrorEl && mirrorEl.value
        ? mirrorEl.options[mirrorEl.selectedIndex]?.textContent || 'Mirror'
        : '';
    const routeSummary = mirrorLabel ? `${label} + ${mirrorLabel}` : label;

    if (!ctx) {
      if (statusEl) statusEl.textContent = `Ready → ${routeSummary}`;
      return;
    }
    if (typeof ctx.setSinkId !== 'function') {
      if (statusEl) statusEl.textContent = '⚠ Browser does not support AudioContext.setSinkId';
      return;
    }
    try {
      await ctx.setSinkId(sinkId);
      await syncMirrorBridge();
      if (statusEl) statusEl.textContent = `● Live → ${routeSummary}`;
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `⚠ Output route failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  if (selectEl) {
    selectEl.addEventListener('change', () => applyToContext(getCtx()));
  }
  if (mirrorEl) {
    mirrorEl.addEventListener('change', () => applyToContext(getCtx()));
  }
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => populate(true));
  }
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => populate(false));
  }
  window.addEventListener('storage', (e) => {
    if (e.key === SAVED_LASER_SINK_KEY || e.key === SAVED_MIRROR_SINK_KEY) {
      populate(false).then(() => applyToContext(getCtx()));
    }
  });

  populate(false);

  return {
    populate,
    applyToContext,
    attachMirrorSource,
    stopMirror,
    getSinkId: () => (selectEl ? selectEl.value : ''),
  };
}

/**
 * Attach a compact per-slider "reset to default" button (`↺`) to every horizontal
 * slider row inside `rootEl`, and wire any `.panel-reset-btn` header buttons.
 * Dispatching native `input` / `change` events ensures smooth Live Glide is used.
 *
 * @param {HTMLElement | null} rootEl
 */
export function attachRightPanelResets(rootEl) {
  if (!rootEl) return;

  const resetSingleSlider = (/** @type {HTMLInputElement} */ slider) => {
    // If resetting a Visual Geometry slider while Slow Auto-Morph is active, release Auto-Morph
    if (
      slider.id === 'counter-spin' ||
      slider.id === 'lissajous' ||
      slider.id === 'toroid'
    ) {
      const autoMorph = /** @type {HTMLInputElement | null} */ (
        document.getElementById('auto-morph')
      );
      if (autoMorph && autoMorph.checked) {
        autoMorph.checked = false;
        autoMorph.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    slider.value = slider.defaultValue;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const rows = rootEl.querySelectorAll('.row, .control-row');
  rows.forEach((row) => {
    const slider = /** @type {HTMLInputElement | null} */ (
      row.querySelector('input[type="range"]:not(.eq-slider)')
    );
    if (!slider || row.querySelector('.row-reset-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'row-reset-btn';
    btn.title = `Reset to ${slider.defaultValue}`;
    btn.textContent = '↺';
    btn.addEventListener('click', () => resetSingleSlider(slider));
    row.appendChild(btn);
  });

  const panelBtns = rootEl.querySelectorAll('.panel-reset-btn');
  panelBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const panel = btn.closest('.panel');
      if (!panel) return;
      // Uncheck mode overrides inside the panel (but preserve hardware Inv X/Y & Swap X/Y!)
      panel.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        const check = /** @type {HTMLInputElement} */ (cb);
        if (check.id === 'invert-x' || check.id === 'invert-y' || check.id === 'swap-xy' || check.id === 'record-mode') {
          return;
        }
        if (check.checked !== check.defaultChecked) {
          check.checked = check.defaultChecked;
          check.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      panel.querySelectorAll('input[type="range"]:not(.eq-slider)').forEach((s) => {
        resetSingleSlider(/** @type {HTMLInputElement} */ (s));
      });
    });
  });
}

