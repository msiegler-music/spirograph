/**
 * Entry-Point Calibration & X-Y Galvo Explainer Controller (`calibration.html`).
 *
 * Four interactive pedagogical & hardware alignment modes:
 *  1. Etch-a-Sketch Lab: Dual tactile rotary knobs + keyboard (A/D or ←/→ for X, W/S or ↑/↓ for Y)
 *     in either Persistent Vector Ribbon (42 Hz) or Live DC Laser Dot mode.
 *  2. Turtle / Logo Graphics: Programmable vector blocks & live code (`REPEAT`, `FD`, `RT`, `ARC`)
 *     with 0.35 Hz Slow-Mo Turtle Avatar walk vs 42 Hz Laser Persistence.
 *  3. Wave Building Blocks: Step-by-step interactive lessons showing how 1D Left (X) and Right (Y)
 *     audio waves construct lines, circles (90° quadrature), Lissajous knots, and 2-circle Spirographs.
 *  4. Rig Orientation & ILDA Calibration: Global `Invert X`, `Invert Y`, `Swap X/Y` source of truth
 *     persisted across all 5 tabs in the suite, with 4 guided diagnostic patterns.
 */

import {
  attachRightPanelResets,
  bindEqControls,
  bindOutputSinkControl,
  bindPolarityControls,
  createEqChain,
} from './ui/suiteCommon.js';
import { formatRigSummary, saveRigPolarity } from './ui/sharedPolarity.js';
import {
  TURTLE_RECIPES,
  buildEtchRibbon,
  compileTurtleProgram,
  generateDiagnosticPattern,
} from './dsp/logoTurtle.js';

const WAVE_Lessons = [
  {
    id: 'horiz',
    title: '1. Horizontal Line (X Only)',
    tag: 'L=Sine · R=0',
    explain: '<b>Left channel plays a Sine wave; Right is silent (0V).</b> Only the X-mirror tilts back and forth, stretching a single dot into a horizontal laser line.',
    waveX: 1, waveY: 0, ratioX: 1, ratioY: 1, phaseDeg: 0, epiAmp: 0, epiRatio: -3,
  },
  {
    id: 'mono',
    title: '2. Mono 45° Diagonal',
    tag: 'L=R (0° Phase)',
    explain: '<b>Identical wave in Left &amp; Right (0° phase difference).</b> When X goes right, Y goes up by the exact same amount — why ordinary mono audio always draws a flat 45° slash!',
    waveX: 1, waveY: 1, ratioX: 1, ratioY: 1, phaseDeg: 0, epiAmp: 0, epiRatio: -3,
  },
  {
    id: 'circle',
    title: '3. The Quadrature Circle',
    tag: '90° Phase Shift',
    explain: '<b>Shift X by 90° (Cosine vs. Sine).</b> Now X reaches peak voltage right when Y crosses zero — inflating the flat diagonal into a spinning 2D circle! Try dragging Phase 0°→180°.',
    waveX: 1, waveY: 1, ratioX: 1, ratioY: 1, phaseDeg: 90, epiAmp: 0, epiRatio: -3,
  },
  {
    id: 'fig8',
    title: '4. Musical Octave = Figure-8',
    tag: 'Ratio 1 : 2',
    explain: '<b>Y vibrates at 2× X’s frequency (a musical Octave!).</b> While X swings left-to-right once, Y completes two full cycles — tying the circle into a Figure-8.',
    waveX: 1, waveY: 1, ratioX: 1, ratioY: 2, phaseDeg: 90, epiAmp: 0, epiRatio: -3,
  },
  {
    id: 'fifth',
    title: '5. Just Fifth = Lissajous Knot',
    tag: 'Ratio 2 : 3',
    explain: '<b>2:3 frequency ratio = a pure musical Perfect Fifth!</b> Harmonic ratios lock into stationary mandalas; slight detuning makes them slowly rotate in 3D.',
    waveX: 1, waveY: 1, ratioX: 2, ratioY: 3, phaseDeg: 90, epiAmp: 0, epiRatio: -3,
  },
  {
    id: 'spiro',
    title: '6. Spirograph = Circle + Circle',
    tag: '2 Epicycles',
    explain: '<b>Add a smaller fast counter-spinning circle (-3×) onto the main circle!</b> Every Hypotrochoid &amp; Tanpura mandala in this suite is built by stacking spinning quadrature circles.',
    waveX: 1, waveY: 1, ratioX: 1, ratioY: 1, phaseDeg: 90, epiAmp: 0.34, epiRatio: -3,
  },
  {
    id: 'square_slew',
    title: '7. Square vs. Galvo Inertia',
    tag: 'Slew Stress Test',
    explain: '<b>Why sharp digital waves hurt galvos:</b> A 90° Square pair teleports between 4 corners at infinite speed! Physical mirrors have mass, so Slew Limit &amp; Galvo LPF turn jumps into transit lines.',
    waveX: 3, waveY: 3, ratioX: 1, ratioY: 1, phaseDeg: 90, epiAmp: 0, epiRatio: -3,
  },
];

const ALIGN_STEPS = {
  x_axis: {
    callout: 'STEP 1: Arrow on your laser wall MUST point RIGHT (───▶). If it points Up/Down → check Swap X/Y. If Left → check Invert X.',
  },
  y_axis: {
    callout: 'STEP 2: Arrow on your laser wall MUST point UP (▲). If it points Down → check Invert Y.',
  },
  corners: {
    callout: 'STEP 3: Tune Galvo LPF & Corner Dwell until outer square corners are crisp without ringing overshoot and the circle touches all 4 inner edges.',
  },
  ilda: {
    callout: 'STEP 4: Full ILDA Frame — Diagonal arrow MUST point TOP-RIGHT (↗), circle must be round (1:1 aspect), and center + crosshair lines should overlap cleanly.',
  },
};

function evalWaveJs(type, phase) {
  if (type === 0) return 0;
  if (type === 1) return Math.sin(phase);
  const u = (phase / (Math.PI * 2)) % 1;
  const up = u < 0 ? u + 1 : u;
  if (type === 2) return up < 0.25 ? up * 4 : (up < 0.75 ? 2 - up * 4 : up * 4 - 4);
  if (type === 3) return up < 0.5 ? 1 : -1;
  return 1 - 2 * up;
}

export function initCalibrationApp() {
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('calibration-canvas'));
  const ctx = canvas.getContext('2d');

  // Offscreen phosphor trail layer so educational guides & mirror schematic stay razor-sharp
  const trailCanvas = document.createElement('canvas');
  const trailCtx = trailCanvas.getContext('2d');

  const dialXCanvas = /** @type {HTMLCanvasElement} */ (document.getElementById('etch-dial-x'));
  const dialYCanvas = /** @type {HTMLCanvasElement} */ (document.getElementById('etch-dial-y'));
  const dialXCtx = dialXCanvas.getContext('2d');
  const dialYCtx = dialYCanvas.getContext('2d');

  const state = {
    tab: 'etch', // 'etch' | 'turtle' | 'waves' | 'align'
    showGuides: true,

    // Etch-a-Sketch state
    etchX: 0.0,
    etchY: 0.0,
    dialAngleX: 0.0,
    dialAngleY: 0.0,
    etchRibbonMode: true, // true = persistent 42Hz vector ribbon, false = live DC laser spot

    // Turtle state
    turtleRecipe: 'star5',
    turtleSlowMo: false,
    turtleSlowHz: 0.35,

    // Wave Building Blocks state
    lessonId: 'circle',
    waveTypeX: 1,
    waveTypeY: 1,
    baseHz: 1.2, // Default slow-mo 1.2 Hz on entry so newcomer literally watches the circle & waves form!
    ratioX: 1,
    ratioY: 1,
    phaseDeg: 90,
    epiAmp: 0.0,
    epiRatio: -3,

    // Rig Align pattern
    alignPattern: 'ilda',

    // Shared Output & Galvo Physics
    gain: 0.80,
    gainTauSec: 1.2,
    persistence: 240,
    scanHz: 42,
    slewLimit: 0.018,
    galvoCutoff: 950,
    cornerDwell: 3,
    invertX: false,
    invertY: false,
    swapXY: false,
  };

  /** @type {Array<{ x: number, y: number }>} */
  let etchTrail = [{ x: 0, y: 0 }];
  let activePathX = new Float32Array(360);
  let activePathY = new Float32Array(360);

  // Zero-allocation audio & visual telemetry buffers
  let audioCtx = null;
  let workletNode = null;
  let eqNodes = [];
  let analyserL = null;
  let analyserR = null;
  let isPlaying = false;

  const bufL = new Float32Array(1024);
  const bufR = new Float32Array(1024);
  const HIST_LEN = 220;
  const histX = new Float32Array(HIST_LEN);
  const histY = new Float32Array(HIST_LEN);
  let histCursor = 0;

  // Offline / Visual galvo physics twin (runs when audio is stopped so demo works on page load!)
  let simScanPos = 0;
  let simTheta = 0;
  let simX = 0;
  let simY = 0;
  let simVelX = 0;
  let simVelY = 0;
  let prevTipX = 0;
  let prevTipY = -1;

  // Keyboard state for two-handed Etch-a-Sketch steering
  const heldKeys = { left: false, right: false, up: false, down: false };

  // --- Worklet Synchronization ---
  function getWorkletModeCode() {
    if (state.tab === 'waves') return 2;
    if (state.tab === 'etch' && !state.etchRibbonMode) return 0;
    return 1;
  }

  function getEffectiveScanHz() {
    if (state.tab === 'turtle' && state.turtleSlowMo) return state.turtleSlowHz;
    return state.scanHz;
  }

  function pushPath(xArr, yArr) {
    activePathX = xArr;
    activePathY = yArr;
    if (simScanPos >= activePathX.length) simScanPos = 0;
    if (workletNode) {
      workletNode.port.postMessage({ type: 'path', x: xArr, y: yArr });
    }
  }

  function syncWorkletParams() {
    if (!workletNode) return;
    workletNode.port.postMessage({
      type: 'params',
      mode: getWorkletModeCode(),
      dcX: state.etchX,
      dcY: state.etchY,
      scanHz: getEffectiveScanHz(),
      slewLimit: state.slewLimit,
      galvoCutoff: state.galvoCutoff,
      cornerDwell: state.cornerDwell,
      gain: state.gain,
      gainTauSec: state.gainTauSec,
      invertX: state.invertX,
      invertY: state.invertY,
      swapXY: state.swapXY,
      waveTypeX: state.waveTypeX,
      waveTypeY: state.waveTypeY,
      baseHz: state.baseHz,
      ratioX: state.ratioX,
      ratioY: state.ratioY,
      phaseXRad: (state.phaseDeg * Math.PI) / 180,
      phaseYRad: 0,
      epiAmp: state.epiAmp,
      epiRatio: state.epiRatio,
    });
  }

  function refreshActiveModePath() {
    if (state.tab === 'etch') {
      const rib = buildEtchRibbon(etchTrail, 360);
      pushPath(rib.x, rib.y);
    } else if (state.tab === 'turtle') {
      compileAndApplyTurtle();
    } else if (state.tab === 'align') {
      const pat = generateDiagnosticPattern(/** @type {any} */ (state.alignPattern));
      pushPath(pat.x, pat.y);
    }
    syncWorkletParams();
  }

  // --- Audio Lifecycle ---
  const audioBtn = document.getElementById('audio-btn');
  const outputSink = bindOutputSinkControl({ getCtx: () => audioCtx });
  const eqCtrl = bindEqControls({
    getNodes: () => eqNodes,
    getCtx: () => audioCtx,
  });

  audioBtn.addEventListener('click', async () => {
    if (isPlaying) {
      outputSink.stopMirror();
      if (workletNode) workletNode.disconnect();
      if (audioCtx) await audioCtx.close();
      audioCtx = null;
      workletNode = null;
      eqNodes = [];
      analyserL = null;
      analyserR = null;
      isPlaying = false;
      audioBtn.textContent = 'Start Audio';
      audioBtn.classList.remove('live');
    } else {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        await outputSink.applyToContext(audioCtx);
        await audioCtx.audioWorklet.addModule(
          new URL(`./audio/calibration.worklet.js?t=${Date.now()}`, import.meta.url)
        );
        workletNode = new AudioWorkletNode(audioCtx, 'calibration-galvo-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });

        eqNodes = createEqChain(audioCtx, eqCtrl.sliders);
        workletNode.connect(eqNodes[0]);
        const tail = eqNodes[eqNodes.length - 1];

        const splitter = audioCtx.createChannelSplitter(2);
        analyserL = audioCtx.createAnalyser();
        analyserR = audioCtx.createAnalyser();
        analyserL.fftSize = 1024;
        analyserR.fftSize = 1024;

        tail.connect(audioCtx.destination);
        await outputSink.attachMirrorSource(audioCtx, tail);
        tail.connect(splitter);
        splitter.connect(analyserL, 0);
        splitter.connect(analyserR, 1);

        isPlaying = true;
        audioBtn.textContent = 'Stop Audio';
        audioBtn.classList.add('live');
        pushPath(activePathX, activePathY);
        syncWorkletParams();
      } catch (err) {
        console.error('Failed to start Calibration AudioWorklet:', err);
      }
    }
  });

  // --- Tab Switching ---
  const tabBtns = document.querySelectorAll('.cal-tab-btn');
  const panes = document.querySelectorAll('.cal-pane');
  function selectTab(tabName) {
    state.tab = tabName;
    tabBtns.forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tabName));
    panes.forEach((p) => p.classList.toggle('active', p.id === `pane-${tabName}`));
    clearTrailLayer();
    refreshActiveModePath();
  }
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-tab');
      if (t) selectTab(t);
    });
  });

  // --- Mode 1: Etch-a-Sketch Dual Rotary Knobs & Controls ---
  const voltXEl = document.getElementById('etch-volt-x');
  const voltYEl = document.getElementById('etch-volt-y');
  const etchCountEl = document.getElementById('etch-pts-count');
  const etchFrameEl = document.getElementById('etch-frame');

  function drawRotaryDial(dCtx, w, h, angleRad, normVal, accentColor) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rOuter = w * 0.44;
    const rInner = w * 0.33;

    dCtx.clearRect(0, 0, w, h);

    // Outer voltage arc [-1..+1] mapped across [-135deg .. +135deg]
    dCtx.beginPath();
    dCtx.arc(cx, cy, rOuter, 0.75 * Math.PI, 2.25 * Math.PI);
    dCtx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    dCtx.lineWidth = 4;
    dCtx.stroke();

    const zeroAng = 1.5 * Math.PI;
    const valAng = zeroAng + normVal * 0.75 * Math.PI;
    dCtx.beginPath();
    dCtx.arc(cx, cy, rOuter, Math.min(zeroAng, valAng), Math.max(zeroAng, valAng));
    dCtx.strokeStyle = accentColor;
    dCtx.lineWidth = 4;
    dCtx.stroke();

    // Knurled rotary knob body
    dCtx.beginPath();
    dCtx.arc(cx, cy, rInner, 0, Math.PI * 2);
    dCtx.fillStyle = '#121c17';
    dCtx.fill();
    dCtx.lineWidth = 1.5;
    dCtx.strokeStyle = 'rgba(56, 255, 122, 0.45)';
    dCtx.stroke();

    // Rotating tick marks
    for (let t = 0; t < 12; t++) {
      const a = angleRad + (t / 12) * Math.PI * 2;
      dCtx.beginPath();
      dCtx.moveTo(cx + Math.cos(a) * (rInner - 4), cy + Math.sin(a) * (rInner - 4));
      dCtx.lineTo(cx + Math.cos(a) * rInner, cy + Math.sin(a) * rInner);
      dCtx.strokeStyle = 'rgba(158, 232, 181, 0.35)';
      dCtx.lineWidth = 1;
      dCtx.stroke();
    }

    // Indicator pointer dot
    const px = cx + Math.cos(angleRad) * (rInner * 0.62);
    const py = cy + Math.sin(angleRad) * (rInner * 0.62);
    dCtx.beginPath();
    dCtx.arc(px, py, 3.8, 0, Math.PI * 2);
    dCtx.fillStyle = accentColor;
    dCtx.fill();
  }

  function renderEtchDials() {
    drawRotaryDial(dialXCtx, dialXCanvas.width, dialXCanvas.height, state.dialAngleX, state.etchX, '#38ff7a');
    drawRotaryDial(dialYCtx, dialYCanvas.width, dialYCanvas.height, state.dialAngleY, -state.etchY, '#5ce1ff');
    const sx = state.etchX >= 0 ? '+' : '';
    const sy = -state.etchY >= 0 ? '+' : '';
    voltXEl.textContent = `L: ${sx}${state.etchX.toFixed(2)} V`;
    voltYEl.textContent = `R: ${sy}${(-state.etchY).toFixed(2)} V`;
    etchCountEl.textContent = `${etchTrail.length} pts`;
  }

  let etchRibbonSyncTimer = 0;
  function nudgeEtch(dx, dy) {
    if (dx === 0 && dy === 0) return;
    state.etchX = Math.max(-0.85, Math.min(0.85, state.etchX + dx));
    state.etchY = Math.max(-0.85, Math.min(0.85, state.etchY + dy));
    state.dialAngleX += dx * 3.4;
    state.dialAngleY -= dy * 3.4;

    const last = etchTrail[etchTrail.length - 1];
    if (!last || Math.hypot(state.etchX - last.x, state.etchY - last.y) >= 0.018) {
      etchTrail.push({ x: state.etchX, y: state.etchY });
      if (etchTrail.length > 420) etchTrail.shift();
      if (state.tab === 'etch' && state.etchRibbonMode && !etchRibbonSyncTimer) {
        etchRibbonSyncTimer = window.setTimeout(() => {
          etchRibbonSyncTimer = 0;
          const rib = buildEtchRibbon(etchTrail, 360);
          pushPath(rib.x, rib.y);
        }, 28);
      }
    }

    if (workletNode && state.tab === 'etch' && !state.etchRibbonMode) {
      workletNode.port.postMessage({ type: 'dc', x: state.etchX, y: state.etchY });
    }
    renderEtchDials();
  }

  function bindDialInteraction(dialCanvas, axis) {
    let dragging = false;
    let lastClientX = 0;
    let lastClientY = 0;

    dialCanvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      dialCanvas.setPointerCapture(e.pointerId);
      if (state.tab !== 'etch') selectTab('etch');
    });

    dialCanvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dpx = e.clientX - lastClientX;
      const dpy = e.clientY - lastClientY;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      const delta = (dpx - dpy) * 0.0055;
      if (axis === 'x') nudgeEtch(delta, 0);
      else nudgeEtch(0, -delta);
    });

    const endDrag = () => { dragging = false; };
    dialCanvas.addEventListener('pointerup', endDrag);
    dialCanvas.addEventListener('pointercancel', endDrag);

    dialCanvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (state.tab !== 'etch') selectTab('etch');
      const delta = (-e.deltaY + e.deltaX) * 0.0018;
      if (axis === 'x') nudgeEtch(delta, 0);
      else nudgeEtch(0, -delta);
    }, { passive: false });
  }

  bindDialInteraction(dialXCanvas, 'x');
  bindDialInteraction(dialYCanvas, 'y');

  document.getElementById('etch-mode-select').addEventListener('change', (e) => {
    state.etchRibbonMode = /** @type {HTMLSelectElement} */ (e.target).value === 'ribbon';
    refreshActiveModePath();
  });

  document.getElementById('etch-shake-btn').addEventListener('click', () => {
    etchFrameEl.classList.remove('shaking');
    void etchFrameEl.offsetWidth;
    etchFrameEl.classList.add('shaking');
    etchTrail = [{ x: state.etchX, y: state.etchY }];
    clearTrailLayer();
    refreshActiveModePath();
    renderEtchDials();
  });

  document.getElementById('etch-undo-btn').addEventListener('click', () => {
    if (etchTrail.length > 1) {
      etchTrail.splice(Math.max(1, etchTrail.length - 12));
      const tip = etchTrail[etchTrail.length - 1];
      state.etchX = tip.x;
      state.etchY = tip.y;
      renderEtchDials();
      refreshActiveModePath();
    }
  });

  document.getElementById('etch-center-btn').addEventListener('click', () => {
    state.etchX = 0;
    state.etchY = 0;
    etchTrail = [{ x: 0, y: 0 }];
    clearTrailLayer();
    renderEtchDials();
    refreshActiveModePath();
  });

  document.getElementById('etch-demo-stairs').addEventListener('click', () => {
    if (state.tab !== 'etch') selectTab('etch');
    etchTrail = [
      { x: -0.65, y: 0.65 }, { x: -0.65, y: 0.22 }, { x: -0.22, y: 0.22 },
      { x: -0.22, y: -0.22 }, { x: 0.22, y: -0.22 }, { x: 0.22, y: -0.65 },
      { x: 0.65, y: -0.65 },
    ];
    state.etchX = 0.65;
    state.etchY = -0.65;
    renderEtchDials();
    refreshActiveModePath();
  });

  document.getElementById('etch-demo-diamond').addEventListener('click', () => {
    if (state.tab !== 'etch') selectTab('etch');
    etchTrail = [
      { x: 0, y: -0.70 }, { x: 0.70, y: 0 }, { x: 0, y: 0.70 },
      { x: -0.70, y: 0 }, { x: 0, y: -0.70 },
    ];
    state.etchX = 0;
    state.etchY = -0.70;
    renderEtchDials();
    refreshActiveModePath();
  });

  // Two-handed keyboard Etch-a-Sketch steering (A/D or Left/Right = X, W/S or Up/Down = Y)
  window.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
      return;
    }
    if (state.tab !== 'etch') return;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { heldKeys.left = true; e.preventDefault(); }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { heldKeys.right = true; e.preventDefault(); }
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { heldKeys.up = true; e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { heldKeys.down = true; e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') heldKeys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') heldKeys.right = false;
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') heldKeys.up = false;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') heldKeys.down = false;
  });

  // --- Mode 2: Logo / Turtle Graphics ---
  const turtleCodeEl = /** @type {HTMLTextAreaElement} */ (document.getElementById('turtle-code'));
  const turtleStatusEl = document.getElementById('turtle-status');
  const turtleLessonEl = document.getElementById('turtle-lesson');
  const turtleSlowCheck = /** @type {HTMLInputElement} */ (document.getElementById('turtle-slow-mo'));

  function compileAndApplyTurtle() {
    const res = compileTurtleProgram(turtleCodeEl.value, { targetSamples: 480 });
    if (!res.ok) {
      turtleStatusEl.textContent = `⚠ ${res.error}`;
      turtleStatusEl.classList.add('error');
      return;
    }
    turtleStatusEl.classList.remove('error');
    const loopLabel = res.isClosed ? 'Closed loop ✓' : 'Auto-retraced';
    turtleStatusEl.textContent = `✓ ${res.opCount} ops · ${res.sharpCorners} sharp corners · ${loopLabel}`;
    pushPath(res.x, res.y);
    syncWorkletParams();
  }

  document.querySelectorAll('[data-turtle-recipe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-turtle-recipe');
      const rec = TURTLE_RECIPES[key];
      if (!rec) return;
      state.turtleRecipe = key;
      document.querySelectorAll('[data-turtle-recipe]').forEach((b) => b.classList.toggle('active', b === btn));
      turtleCodeEl.value = rec.code;
      turtleLessonEl.textContent = rec.lesson;
      clearTrailLayer();
      compileAndApplyTurtle();
    });
  });

  document.querySelectorAll('[data-logo-insert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const snippet = btn.getAttribute('data-logo-insert');
      if (snippet === 'CLEAR') {
        turtleCodeEl.value = '';
      } else if (snippet) {
        const cur = turtleCodeEl.value.trim();
        turtleCodeEl.value = cur ? `${cur}\n${snippet}` : snippet;
      }
      clearTrailLayer();
      compileAndApplyTurtle();
    });
  });

  turtleCodeEl.addEventListener('input', () => {
    compileAndApplyTurtle();
  });

  turtleSlowCheck.addEventListener('change', () => {
    state.turtleSlowMo = turtleSlowCheck.checked;
    clearTrailLayer();
    syncWorkletParams();
  });

  // --- Mode 3: Wave Building Blocks ---
  const lessonContainer = document.getElementById('wave-lessons-list');
  const waveExplainEl = document.getElementById('wave-lesson-explain');
  const waveXSel = /** @type {HTMLSelectElement} */ (document.getElementById('wave-type-x'));
  const waveYSel = /** @type {HTMLSelectElement} */ (document.getElementById('wave-type-y'));

  function setSliderUI(id, val, fmt) {
    const inp = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
    const lbl = document.getElementById(`${id}-val`);
    if (inp) inp.value = String(val);
    if (lbl) lbl.textContent = fmt(val);
  }

  function applyWaveLesson(lesson) {
    state.lessonId = lesson.id;
    state.waveTypeX = lesson.waveX;
    state.waveTypeY = lesson.waveY;
    state.ratioX = lesson.ratioX;
    state.ratioY = lesson.ratioY;
    state.phaseDeg = lesson.phaseDeg;
    state.epiAmp = lesson.epiAmp;
    state.epiRatio = lesson.epiRatio;

    waveExplainEl.innerHTML = lesson.explain;
    waveXSel.value = String(state.waveTypeX);
    waveYSel.value = String(state.waveTypeY);
    setSliderUI('wave-ratio-x', state.ratioX, (v) => `${v}×`);
    setSliderUI('wave-ratio-y', state.ratioY, (v) => `${v}×`);
    setSliderUI('wave-phase', state.phaseDeg, (v) => `${v}°`);
    setSliderUI('wave-epi-amp', state.epiAmp, (v) => v.toFixed(2));

    lessonContainer.querySelectorAll('.lesson-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-lesson') === lesson.id);
    });
    clearTrailLayer();
    syncWorkletParams();
  }

  for (const les of WAVE_Lessons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lesson-btn${les.id === state.lessonId ? ' active' : ''}`;
    btn.setAttribute('data-lesson', les.id);
    btn.innerHTML = `<span>${les.title}</span><span class="lesson-tag">${les.tag}</span>`;
    btn.addEventListener('click', () => applyWaveLesson(les));
    lessonContainer.appendChild(btn);
  }

  waveXSel.addEventListener('change', () => {
    state.waveTypeX = Number(waveXSel.value);
    clearTrailLayer();
    syncWorkletParams();
  });
  waveYSel.addEventListener('change', () => {
    state.waveTypeY = Number(waveYSel.value);
    clearTrailLayer();
    syncWorkletParams();
  });

  document.getElementById('wave-speed-slow').addEventListener('click', () => {
    state.baseHz = 0.8;
    setSliderUI('wave-base-hz', state.baseHz, (v) => `${v.toFixed(1)}Hz`);
    clearTrailLayer();
    syncWorkletParams();
  });
  document.getElementById('wave-speed-audio').addEventListener('click', () => {
    state.baseHz = 110;
    setSliderUI('wave-base-hz', state.baseHz, (v) => `${Math.round(v)}Hz`);
    clearTrailLayer();
    syncWorkletParams();
  });

  // --- Mode 4: Rig Orientation & Hardware Calibration ---
  const alignCalloutEl = document.getElementById('align-callout');
  const globalRigStatusEl = document.getElementById('global-rig-status');

  function updateGlobalRigBanner() {
    globalRigStatusEl.textContent = `✓ ${formatRigSummary(state)} — active across Calibration, Hypotrochoid, Quad Matrix, Vector Lab & Tanpura Drone.`;
  }

  document.querySelectorAll('[data-align-pattern]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pat = btn.getAttribute('data-align-pattern') || 'ilda';
      state.alignPattern = pat;
      document.querySelectorAll('[data-align-pattern]').forEach((b) => b.classList.toggle('active', b === btn));
      alignCalloutEl.textContent = ALIGN_STEPS[pat]?.callout || '';
      clearTrailLayer();
      refreshActiveModePath();
    });
  });

  bindPolarityControls(state, () => {
    clearTrailLayer();
    updateGlobalRigBanner();
    syncWorkletParams();
  });
  updateGlobalRigBanner();

  document.getElementById('reset-rig-polarity-btn').addEventListener('click', () => {
    state.invertX = false;
    state.invertY = false;
    state.swapXY = false;
    /** @type {HTMLInputElement} */ (document.getElementById('invert-x')).checked = false;
    /** @type {HTMLInputElement} */ (document.getElementById('invert-y')).checked = false;
    /** @type {HTMLInputElement} */ (document.getElementById('swap-xy')).checked = false;
    saveRigPolarity(state);
    clearTrailLayer();
    updateGlobalRigBanner();
    syncWorkletParams();
  });

  // --- Shared Range Sliders ---
  function bindRange(id, key, fmt, onExtra) {
    const inp = /** @type {HTMLInputElement} */ (document.getElementById(id));
    const lbl = document.getElementById(`${id}-val`);
    const update = () => {
      state[key] = Number(inp.value);
      if (lbl) lbl.textContent = fmt(state[key]);
      if (onExtra) onExtra(state[key]);
      syncWorkletParams();
    };
    inp.addEventListener('input', update);
    update();
  }

  bindRange('gain', 'gain', (v) => v.toFixed(2));
  bindRange('gain-tau', 'gainTauSec', (v) => `${v.toFixed(1)}s`);
  bindRange('persistence', 'persistence', (v) => `${v}ms`);
  bindRange('scan-hz', 'scanHz', (v) => `${v}Hz`);
  bindRange('slew-limit', 'slewLimit', (v) => v.toFixed(4));
  bindRange('galvo-lpf', 'galvoCutoff', (v) => `${v}Hz`);
  bindRange('corner-dwell', 'cornerDwell', (v) => String(v));

  bindRange('wave-base-hz', 'baseHz', (v) => (v < 10 ? `${v.toFixed(1)}Hz` : `${Math.round(v)}Hz`));
  bindRange('wave-ratio-x', 'ratioX', (v) => `${v}×`, clearTrailLayer);
  bindRange('wave-ratio-y', 'ratioY', (v) => `${v}×`, clearTrailLayer);
  bindRange('wave-phase', 'phaseDeg', (v) => `${v}°`, clearTrailLayer);
  bindRange('wave-epi-amp', 'epiAmp', (v) => v.toFixed(2), clearTrailLayer);

  document.getElementById('fade-in-btn').addEventListener('click', () => {
    state.gain = 0.80;
    setSliderUI('gain', 0.80, (v) => v.toFixed(2));
    syncWorkletParams();
  });
  document.getElementById('fade-out-btn').addEventListener('click', () => {
    state.gain = 0.0;
    setSliderUI('gain', 0.0, (v) => v.toFixed(2));
    syncWorkletParams();
  });

  const guidesCheck = /** @type {HTMLInputElement} */ (document.getElementById('show-guides'));
  guidesCheck.addEventListener('change', () => {
    state.showGuides = guidesCheck.checked;
  });

  attachRightPanelResets(document.getElementById('hud-right'));

  // --- Canvas Sizing & Zero-Allocation 60fps Explainer Renderer ---
  function clearTrailLayer() {
    if (!trailCtx) return;
    trailCtx.fillStyle = '#000';
    trailCtx.fillRect(0, 0, trailCanvas.width, trailCanvas.height);
  }

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    trailCanvas.width = canvas.width;
    trailCanvas.height = canvas.height;
    clearTrailLayer();
  }
  window.addEventListener('resize', resize);
  resize();

  // Initialize starting Etch-a-Sketch & Turtle state
  turtleCodeEl.value = TURTLE_RECIPES.star5.code;
  turtleLessonEl.textContent = TURTLE_RECIPES.star5.lesson;
  applyWaveLesson(WAVE_Lessons[2]); // pre-populate Circle lesson controls
  renderEtchDials();
  selectTab('etch');

  // Seed Etch-a-Sketch with a welcoming starter motif so canvas isn't just a single dot on arrival!
  etchTrail = [
    { x: -0.45, y: 0.35 }, { x: -0.45, y: -0.35 }, { x: 0.0, y: -0.62 },
    { x: 0.45, y: -0.35 }, { x: 0.45, y: 0.35 }, { x: -0.45, y: 0.35 },
  ];
  state.etchX = -0.45;
  state.etchY = 0.35;
  renderEtchDials();
  refreshActiveModePath();

  let lastTime = 0;
  function frame(now) {
    if (!lastTime) lastTime = now;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    // 1. Handle held keyboard Etch-a-Sketch keys smoothly at 60fps
    if (state.tab === 'etch') {
      const kSpeed = 0.72 * dt;
      const kx = (heldKeys.right ? kSpeed : 0) - (heldKeys.left ? kSpeed : 0);
      const ky = (heldKeys.down ? kSpeed : 0) - (heldKeys.up ? kSpeed : 0);
      if (kx !== 0 || ky !== 0) nudgeEtch(kx, ky);
    }

    // 2. Compute stage geometry (centered between left 310px HUD and right 294px HUD)
    const availLeft = 328;
    const availRight = canvas.width - 312;
    const stageCx = availRight > availLeft + 220 ? 0.5 * (availLeft + availRight) + 28 : canvas.width * 0.5;
    const stageCy = canvas.height * 0.5 + 34;
    const boxHalf = Math.max(110, Math.min((availRight - availLeft) * 0.36, canvas.height * 0.33));

    // 3. Fade phosphor trail canvas
    const alpha = state.persistence > 0 ? Math.min(1, dt / (state.persistence / 1000)) : 1;
    trailCtx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    trailCtx.fillRect(0, 0, trailCanvas.width, trailCanvas.height);

    let tipX = simX;
    let tipY = simY;
    let epiJointX = 0;
    let epiJointY = 0;
    let showEpiVectors = false;

    const invX = state.invertX ? -1 : 1;
    const invY = state.invertY ? -1 : 1;
    const swap = state.swapXY;
    const modeCode = getWorkletModeCode();

    if (isPlaying && analyserL && analyserR) {
      // Live Hardware Audio Path: draw actual post-EQ, post-Galvo-LPF stereo waveform!
      analyserL.getFloatTimeDomainData(bufL);
      analyserR.getFloatTimeDomainData(bufR);

      trailCtx.strokeStyle = '#38ff7a';
      trailCtx.lineWidth = 1.9;
      trailCtx.beginPath();
      for (let i = 0; i < bufL.length; i++) {
        const px = stageCx + bufL[i] * boxHalf;
        const py = stageCy + bufR[i] * boxHalf;
        if (i === 0) trailCtx.moveTo(px, py);
        else trailCtx.lineTo(px, py);
      }
      trailCtx.stroke();

      prevTipX = bufL[bufL.length - 8];
      prevTipY = bufR[bufR.length - 8];
      tipX = bufL[bufL.length - 1];
      tipY = bufR[bufR.length - 1];
    } else {
      // Visual Galvo Physics Twin (runs identically at 48kHz-equivalent sub-steps before Start Audio!)
      const subSteps = 64;
      const subDt = dt / subSteps;
      const omega = 6.2831853 * state.galvoCutoff;
      const kSpring = omega * omega;
      const cDamp = 2 * omega;
      const maxStep = state.slewLimit * (48000 * subDt);
      const maxStepSq = maxStep * maxStep;
      const scanHz = getEffectiveScanHz();
      const pLen = activePathX.length;

      trailCtx.strokeStyle = '#38ff7a';
      trailCtx.lineWidth = 1.9;
      trailCtx.beginPath();
      trailCtx.moveTo(stageCx + simX * boxHalf, stageCy + simY * boxHalf);

      for (let s = 0; s < subSteps; s++) {
        let rx = 0;
        let ry = 0;
        if (modeCode === 0) {
          rx = state.etchX;
          ry = state.etchY;
        } else if (modeCode === 1) {
          if (pLen >= 2) {
            const i0 = simScanPos | 0;
            const frac = simScanPos - i0;
            const i1 = i0 + 1 < pLen ? i0 + 1 : 0;
            rx = activePathX[i0] + (activePathX[i1] - activePathX[i0]) * frac;
            ry = activePathY[i0] + (activePathY[i1] - activePathY[i0]) * frac;
            simScanPos += scanHz * pLen * subDt;
            if (simScanPos >= pLen) simScanPos %= pLen;
          }
        } else {
          simTheta += state.baseHz * 6.2831853 * subDt;
          const phX = simTheta * state.ratioX + (state.phaseDeg * Math.PI) / 180;
          const phY = simTheta * state.ratioY;
          const norm = 1 / (1 + state.epiAmp);
          const wx1 = evalWaveJs(state.waveTypeX, phX) * norm * 0.78;
          const wy1 = evalWaveJs(state.waveTypeY, phY) * norm * 0.78;
          if (state.epiAmp > 0.005) {
            showEpiVectors = state.baseHz <= 4.0;
            epiJointX = wx1 * state.gain * invX;
            epiJointY = wy1 * state.gain * invY;
            if (swap) { const t = epiJointX; epiJointX = epiJointY; epiJointY = t; }
            rx = wx1 + state.epiAmp * Math.cos(simTheta * state.epiRatio) * norm * 0.78;
            ry = wy1 + state.epiAmp * Math.sin(simTheta * state.epiRatio) * norm * 0.78;
          } else {
            rx = wx1;
            ry = wy1;
          }
        }

        let gx = rx * state.gain * invX;
        let gy = ry * state.gain * invY;
        if (swap) { const tmp = gx; gx = gy; gy = tmp; }

        const accX = kSpring * (gx - simX) - cDamp * simVelX;
        const accY = kSpring * (gy - simY) - cDamp * simVelY;
        let dX = (simVelX + accX * subDt) * subDt;
        let dY = (simVelY + accY * subDt) * subDt;
        const dSq = dX * dX + dY * dY;
        if (dSq > maxStepSq) {
          const sc = maxStep / Math.sqrt(dSq);
          dX *= sc;
          dY *= sc;
        }
        simVelX = dX / subDt;
        simVelY = dY / subDt;
        if (s === subSteps - 4) {
          prevTipX = simX;
          prevTipY = simY;
        }
        simX = Math.max(-1, Math.min(1, simX + dX));
        simY = Math.max(-1, Math.min(1, simY + dY));
        trailCtx.lineTo(stageCx + simX * boxHalf, stageCy + simY * boxHalf);
      }
      trailCtx.stroke();
      tipX = simX;
      tipY = simY;
    }

    // Record scrolling L(X) and R(Y) wave strip history (zero allocation)
    histX[histCursor] = tipX;
    histY[histCursor] = tipY;
    histCursor = (histCursor + 1) % HIST_LEN;

    // 4. Composite main canvas: phosphor trail + crisp educational overlays
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(trailCanvas, 0, 0);

    // Subtle projection square boundary & crosshair graticule
    ctx.strokeStyle = 'rgba(56, 255, 122, 0.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(stageCx - boxHalf, stageCy - boxHalf, boxHalf * 2, boxHalf * 2);

    ctx.strokeStyle = 'rgba(56, 255, 122, 0.08)';
    ctx.beginPath();
    ctx.moveTo(stageCx - boxHalf, stageCy);
    ctx.lineTo(stageCx + boxHalf, stageCy);
    ctx.moveTo(stageCx, stageCy - boxHalf);
    ctx.lineTo(stageCx, stageCy + boxHalf);
    ctx.stroke();

    const beamPx = stageCx + tipX * boxHalf;
    const beamPy = stageCy + tipY * boxHalf;

    // 5. Educational X/Y Wave Projection Strips & Dual-Galvo Mirror Schematic
    if (state.showGuides && boxHalf >= 120) {
      const stripGap = 18;
      const stripThick = 52;

      // Top Strip: L(t) -> Horizontal X-Galvo Voltage
      const topY0 = stageCy - boxHalf - stripGap - stripThick;
      if (topY0 > 46) {
        ctx.fillStyle = 'rgba(10, 18, 14, 0.78)';
        ctx.fillRect(stageCx - boxHalf, topY0, boxHalf * 2, stripThick);
        ctx.strokeStyle = 'rgba(56, 255, 122, 0.28)';
        ctx.strokeRect(stageCx - boxHalf, topY0, boxHalf * 2, stripThick);

        // Scrolling X(t) wave rising upward in time
        ctx.strokeStyle = '#38ff7a';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        for (let k = 0; k < HIST_LEN; k++) {
          const idx = (histCursor - 1 - k + HIST_LEN) % HIST_LEN;
          const wx = stageCx + histX[idx] * boxHalf;
          const wy = topY0 + stripThick - (k / (HIST_LEN - 1)) * stripThick;
          if (k === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.stroke();

        ctx.fillStyle = '#9ee8b5';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('LEFT AUDIO (L) → X-MIRROR', stageCx - boxHalf + 6, topY0 + 12);

        // Dotted vertical projection ray from X-strip down to live laser dot
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(56, 255, 122, 0.42)';
        ctx.beginPath();
        ctx.moveTo(beamPx, topY0 + stripThick);
        ctx.lineTo(beamPx, beamPy);
        ctx.stroke();
        ctx.restore();
      }

      // Left Strip: R(t) -> Vertical Y-Galvo Voltage
      const leftX0 = stageCx - boxHalf - stripGap - stripThick;
      if (leftX0 > availLeft - 12) {
        ctx.fillStyle = 'rgba(10, 18, 18, 0.78)';
        ctx.fillRect(leftX0, stageCy - boxHalf, stripThick, boxHalf * 2);
        ctx.strokeStyle = 'rgba(92, 225, 255, 0.28)';
        ctx.strokeRect(leftX0, stageCy - boxHalf, stripThick, boxHalf * 2);

        // Scrolling Y(t) wave moving leftward in time
        ctx.strokeStyle = '#5ce1ff';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        for (let k = 0; k < HIST_LEN; k++) {
          const idx = (histCursor - 1 - k + HIST_LEN) % HIST_LEN;
          const wx = leftX0 + stripThick - (k / (HIST_LEN - 1)) * stripThick;
          const wy = stageCy + histY[idx] * boxHalf;
          if (k === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.stroke();

        ctx.save();
        ctx.translate(leftX0 + 11, stageCy + boxHalf - 8);
        ctx.rotate(-Math.PI * 0.5);
        ctx.fillStyle = '#9ceeff';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('RIGHT AUDIO (R) → Y-MIRROR', 0, 0);
        ctx.restore();

        // Dotted horizontal projection ray from Y-strip across to live laser dot
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(92, 225, 255, 0.42)';
        ctx.beginPath();
        ctx.moveTo(leftX0 + stripThick, beamPy);
        ctx.lineTo(beamPx, beamPy);
        ctx.stroke();
        ctx.restore();

        // Corner Mini Dual-Galvo Mirror Schematic (occupies the top-left intersection corner!)
        if (topY0 > 46) {
          const mCx = leftX0 + stripThick * 0.5;
          const mCy = topY0 + stripThick * 0.5;
          ctx.fillStyle = 'rgba(10, 16, 13, 0.85)';
          ctx.fillRect(leftX0, topY0, stripThick, stripThick);
          ctx.strokeStyle = 'rgba(56, 255, 122, 0.28)';
          ctx.strokeRect(leftX0, topY0, stripThick, stripThick);

          // X-Mirror paddle tilting with tipX
          const angX = -0.78 + tipX * 0.35;
          ctx.strokeStyle = '#38ff7a';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(mCx - 10 - Math.cos(angX) * 9, mCy + 8 - Math.sin(angX) * 9);
          ctx.lineTo(mCx - 10 + Math.cos(angX) * 9, mCy + 8 + Math.sin(angX) * 9);
          ctx.stroke();

          // Y-Mirror paddle tilting with tipY
          const angY = 0.78 + tipY * 0.35;
          ctx.strokeStyle = '#5ce1ff';
          ctx.beginPath();
          ctx.moveTo(mCx + 10 - Math.cos(angY) * 9, mCy - 8 - Math.sin(angY) * 9);
          ctx.lineTo(mCx + 10 + Math.cos(angY) * 9, mCy - 8 + Math.sin(angY) * 9);
          ctx.stroke();

          // Laser bounce path: Diode -> X-Mirror -> Y-Mirror -> Stage
          ctx.strokeStyle = 'rgba(56, 255, 122, 0.65)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(leftX0 + 3, mCy + 8);
          ctx.lineTo(mCx - 10, mCy + 8);
          ctx.lineTo(mCx + 10, mCy - 8);
          ctx.lineTo(leftX0 + stripThick, topY0 + stripThick);
          ctx.stroke();
        }
      }
    }

    // 6. Epicycle Clock-Hand Vectors in Slow-Mo Spirograph Lesson
    if (showEpiVectors && !isPlaying) {
      const jx = stageCx + epiJointX * boxHalf;
      const jy = stageCy + epiJointY * boxHalf;
      ctx.strokeStyle = 'rgba(255, 224, 102, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(stageCx, stageCy);
      ctx.lineTo(jx, jy);
      ctx.lineTo(beamPx, beamPy);
      ctx.stroke();

      ctx.fillStyle = '#ffe066';
      ctx.beginPath();
      ctx.arc(jx, jy, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // 7. Live Laser Beam Head Dot (or Oriented Logo Turtle Avatar in Turtle Slow-Mo!)
    if (state.tab === 'turtle' && state.turtleSlowMo) {
      const heading = Math.atan2(tipY - prevTipY, tipX - prevTipX);
      ctx.save();
      ctx.translate(beamPx, beamPy);
      ctx.rotate(heading);
      ctx.fillStyle = '#38ff7a';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-7, -6);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-7, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = '#d8ffe5';
      ctx.beginPath();
      ctx.arc(beamPx, beamPy, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 8. Rig Alignment Target Callouts on Stage
    if (state.tab === 'align') {
      ctx.fillStyle = 'rgba(255, 224, 102, 0.9)';
      ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      let label = 'VERIFY ARROW POINTS TOP-RIGHT (+X, UP) ON LASER WALL';
      if (state.alignPattern === 'x_axis') label = 'STEP 1: ARROW MUST POINT RIGHT (───▶) ON LASER WALL';
      else if (state.alignPattern === 'y_axis') label = 'STEP 2: ARROW MUST POINT UP (▲) ON LASER WALL';
      else if (state.alignPattern === 'corners') label = 'STEP 3: TUNE GALVO LPF & DWELL FOR CRISP SQUARE CORNERS';
      ctx.fillText(label, stageCx, stageCy + boxHalf + 20);
    } else if (!isPlaying) {
      ctx.fillStyle = 'rgba(158, 232, 181, 0.65)';
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        'Visual Galvo Simulator Live — click "Start Audio" on the right to send DC X-Y to your laser & speakers',
        stageCx,
        stageCy + boxHalf + 20
      );
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

initCalibrationApp();
