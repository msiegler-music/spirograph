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

  return {
    sliders,
    getValues: () => sliders.map((s) => Number(s.value)),
    setValues: applyValues,
  };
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

