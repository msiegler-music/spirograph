/**
 * Live Beat-Driven X-Y Laser Visualizer Controller (`live.html`).
 *
 * Powered by `MusicAnalyzer`:
 *  - 16-band Log-Compressed SuperFlux (vibrato & HVAC immune)
 *  - 4-second Autocorrelation Tempo Tracker + Phase-Locked Loop (PLL) Beat Clock (1-2-3-4)
 *  - HPSS-lite Percussive vs. Harmonic split, Structural Drop detector, and 12-Bin Chroma
 *  - Supports Microphone, Chrome Tab Audio, AND direct Local Audio File (`Load Song`)!
 */

import {
  attachRightPanelResets,
  bindEqControls,
  bindOutputSinkControl,
  bindPolarityControls,
  createEqChain,
} from './ui/suiteCommon.js';
import { CHROMA_NAMES, MusicAnalyzer } from './dsp/musicAnalyzer.js';
import { LIVE_PRESETS, SongChoreographer } from './dsp/livePresets.js';
import { LaserWebGLRenderer } from './ui/laserWebGL.js';

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('live-canvas'));
const glRenderer = new LaserWebGLRenderer(canvas, 1024);
const ctx = glRenderer.ready ? null : canvas.getContext('2d');

const state = {
  mode: 0,
  presetIndex: 0,
  autoScene: '4bars',
  choreoEnable: true,
  palette: 'emerald',
  petals: 5,
  reactivity: 0.95,
  spinBase: 0.00,
  tilt3d: 0.35,
  snareFold: 0.35,
  fmInject: 0.18,
  phosphorBloom: true,
  scanHz: 45,
  noiseGate: 0.08,
  beatThresh: 1.65,

  // MIR Signal Routing Matrix
  routePunch: 'beat',
  routeMorph: 'snare',
  routeSpin: 'off',
  routeTwist: 'harm',
  beatFlipSpin: true,
  beatStepPetals: false,

  gain: 0.80,
  gainTauSec: 1.2,
  persistence: 220,
  galvoCutoff: 1100,
  slewLimit: 0.018,
  invertX: false,
  invertY: false,
  swapXY: false,
};

const analyzer = new MusicAnalyzer(48000, 1024);
const choreographer = new SongChoreographer();

// Audio input analysis graph
let inputCtx = null;
let inputStream = null;
let inputSource = null;
let inputAnalyser = null;
let songAudioEl = null;
let songObjectUrl = null;
let inputKind = null; // 'mic' | 'tab' | 'song' | null

// Laser output synthesis graph
let outCtx = null;
let workletNode = null;
let eqNodes = [];
let analyserL = null;
let analyserR = null;
let isOutputLive = false;

// Zero-allocation audio & preview buffers
const floatDbBins = new Float32Array(512);
const bufL = new Float32Array(1024);
const bufR = new Float32Array(1024);
const previewX = new Float32Array(360);
const previewY = new Float32Array(360);

let calibratingUntilMs = 0;
let autoTuneUntilMs = 0;
/** @type {number[]} */
let autoEnergies = [];
/** @type {number[]} */
let autoFluxes = [];

let spinDir = 1;
let lastBarBeat = 1;
let barCount = 0;
let lastDropAutoMs = 0;
let simSpin = 0;
let simLiss = 0;
let simRot3dX = 0;
let simRot3dY = 0;
let simRot4dW = 0;
let lastTime = 0;

// Zero-allocation 3D/4D geometry tables & scratch point for preview renderer
const CUBE_VX = new Float32Array([-1, 1, 1, -1, -1, 1, 1, -1]);
const CUBE_VY = new Float32Array([-1, -1, 1, 1, -1, -1, 1, 1]);
const CUBE_VZ = new Float32Array([-1, -1, -1, -1, 1, 1, 1, 1]);
const CUBE_ORDER = new Uint8Array([0, 1, 2, 3, 0, 4, 5, 1, 5, 6, 2, 6, 7, 3, 7, 4]);
const TESS_ORDER = new Uint8Array([
  0, 1, 3, 2, 0, 4, 5, 7, 6, 4, 12, 13, 15, 14, 12, 8, 9, 11, 10, 8, 9, 1, 5, 13,
  15, 7, 3, 11, 10, 2, 6, 14,
]);
const OCT_VX = new Float32Array([1, -1, 0, 0, 0, 0]);
const OCT_VY = new Float32Array([0, 0, 1, -1, 0, 0]);
const OCT_VZ = new Float32Array([0, 0, 0, 0, 1, -1]);
const OCT_ORDER = new Uint8Array([4, 0, 2, 4, 1, 3, 4, 2, 1, 5, 0, 3, 5, 2, 0, 4]);
const _simPt = new Float64Array(2);

// DOM refs
const micBtn = document.getElementById('mic-btn');
const tabBtn = document.getElementById('tab-btn');
const songBtn = document.getElementById('song-btn');
const songFileInput = /** @type {HTMLInputElement} */ (document.getElementById('song-file-input'));
const songBarEl = document.getElementById('song-bar');
const songPlayBtn = document.getElementById('song-play-btn');
const songNameEl = document.getElementById('song-name');
const calRoomBtn = document.getElementById('cal-room-btn');
const autoTuneBtn = document.getElementById('auto-tune-btn');
const tapTempoBtn = document.getElementById('tap-tempo-btn');
const tapUnlockBtn = document.getElementById('tap-unlock-btn');

/** @type {number[]} */
let tapTimes = [];
function handleTapTempo(snapBarOne = false) {
  const now = performance.now();
  if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2200) {
    tapTimes = [];
  }
  tapTimes.push(now);
  if (tapTimes.length > 6) tapTimes.shift();

  let bpm = NaN;
  if (tapTimes.length >= 2) {
    let sum = 0;
    for (let i = 1; i < tapTimes.length; i++) sum += tapTimes[i] - tapTimes[i - 1];
    const avgMs = sum / (tapTimes.length - 1);
    if (avgMs > 250 && avgMs < 1300) bpm = 60000 / avgMs;
  }
  analyzer.applyTapTempo(bpm, snapBarOne || tapTimes.length === 1);
  tapTempoBtn.classList.add('live');
  if (Number.isFinite(bpm)) {
    inputStatusEl.textContent = `● Tap-locked ${Math.round(bpm)} BPM (PLL tracks ±2.5% drift)`;
  } else {
    inputStatusEl.textContent = 'Tap again on the next beat [T]…';
  }
}

tapTempoBtn.addEventListener('click', () => handleTapTempo(false));
tapUnlockBtn.addEventListener('click', () => {
  tapTimes = [];
  analyzer.unlockTapTempo();
  tapTempoBtn.classList.remove('live');
  inputStatusEl.textContent = '● Auto BPM unlocked';
});
window.addEventListener('keydown', (e) => {
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 't' || e.key === 'T') {
    e.preventDefault();
    handleTapTempo(e.shiftKey);
  }
});
const micSelect = /** @type {HTMLSelectElement} */ (document.getElementById('mic-select'));
const inputStatusEl = document.getElementById('input-status');
const mBassEl = document.getElementById('m-bass');
const mMidEl = document.getElementById('m-mid');
const mHighEl = document.getElementById('m-high');
const kickLedEl = document.getElementById('kick-led');
const snareLedEl = document.getElementById('snare-led');
const dropLedEl = document.getElementById('drop-led');
const bpmReadoutEl = document.getElementById('bpm-readout');
const noteReadoutEl = document.getElementById('note-readout');
const barDots = [
  document.getElementById('bar-dot-1'),
  document.getElementById('bar-dot-2'),
  document.getElementById('bar-dot-3'),
  document.getElementById('bar-dot-4'),
];
const audioBtn = document.getElementById('audio-btn');
const outputSink = bindOutputSinkControl({ getCtx: () => outCtx });

const eqCtrl = bindEqControls({
  getNodes: () => eqNodes,
  getCtx: () => outCtx,
});

function syncWorkletParams(choreoBoost = null) {
  if (!workletNode) return;
  const react = choreoBoost ? Math.min(1.5, state.reactivity * choreoBoost.reactMult) : state.reactivity;
  const tilt = choreoBoost ? Math.min(1.0, state.tilt3d + choreoBoost.tiltBoost) : state.tilt3d;
  const fold = choreoBoost ? Math.min(1.0, state.snareFold + choreoBoost.foldBoost) : state.snareFold;
  const fm = choreoBoost ? Math.min(1.0, state.fmInject + choreoBoost.fmBoost) : state.fmInject;
  const spin = choreoBoost ? state.spinBase + choreoBoost.spinBoost : state.spinBase;

  workletNode.port.postMessage({
    type: 'params',
    mode: state.mode,
    scanHz: state.scanHz,
    petals: state.petals,
    reactivity: react,
    spinBase: spin,
    tilt3d: tilt,
    snareFold: fold,
    fmInject: fm,
    gain: state.gain,
    gainTauSec: state.gainTauSec,
    galvoCutoff: state.galvoCutoff,
    slewLimit: state.slewLimit,
    invertX: state.invertX,
    invertY: state.invertY,
    swapXY: state.swapXY,
  });
}

function setActiveMode(nextMode) {
  state.mode = ((nextMode % 14) + 14) % 14;
  document.querySelectorAll('.viz-mode-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.getAttribute('data-mode')) === state.mode);
  });
  syncWorkletParams();
}

function applyPreset(index) {
  const idx = ((index % LIVE_PRESETS.length) + LIVE_PRESETS.length) % LIVE_PRESETS.length;
  const p = LIVE_PRESETS[idx];
  state.presetIndex = idx;
  state.petals = p.petals;
  state.reactivity = p.reactivity;
  state.tilt3d = p.tilt3d;
  state.snareFold = p.snareFold;
  state.fmInject = p.fmInject;
  state.spinBase = p.spinBase;
  state.routePunch = p.routePunch;
  state.routeMorph = p.routeMorph;
  state.routeSpin = p.routeSpin;
  state.routeTwist = p.routeTwist;
  state.palette = p.palette;

  const setVal = (id, val, txt) => {
    const el = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (document.getElementById(id));
    if (el) el.value = String(val);
    const lbl = document.getElementById(`${id}-val`);
    if (lbl && txt !== undefined) lbl.textContent = txt;
  };
  setVal('preset-select', idx);
  setVal('petals', p.petals, String(p.petals));
  setVal('reactivity', p.reactivity, p.reactivity.toFixed(2));
  setVal('tilt-3d', p.tilt3d, p.tilt3d.toFixed(2));
  setVal('snare-fold', p.snareFold, p.snareFold.toFixed(2));
  setVal('fm-inject', p.fmInject, p.fmInject.toFixed(2));
  setVal('spin-base', p.spinBase, p.spinBase.toFixed(2));
  setVal('route-punch', p.routePunch);
  setVal('route-morph', p.routeMorph);
  setVal('route-spin', p.routeSpin);
  setVal('route-twist', p.routeTwist);
  setVal('laser-palette', p.palette);

  setActiveMode(p.mode);
}

bindPolarityControls(state, syncWorkletParams);

function startRoomFloorCalibration(durationMs = 800) {
  analyzer.beginRoomCalibration();
  calibratingUntilMs = performance.now() + durationMs;
  inputStatusEl.textContent = 'Calibrating 16-band room noise floor (0.8s)…';
}

async function populateMicList() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioIns = devices.filter((d) => d.kind === 'audioinput');
    const prev = micSelect.value;
    micSelect.innerHTML = '<option value="">Default Microphone</option>';
    for (const d of audioIns) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Mic ${micSelect.length}`;
      if (d.deviceId === prev) opt.selected = true;
      micSelect.appendChild(opt);
    }
  } catch {
    // ignore before permission
  }
}

async function stopInput() {
  if (songAudioEl) {
    songAudioEl.pause();
    songAudioEl = null;
  }
  if (songObjectUrl) {
    URL.revokeObjectURL(songObjectUrl);
    songObjectUrl = null;
  }
  songBarEl.classList.remove('visible');
  if (inputSource) {
    try { inputSource.disconnect(); } catch { /* ignore */ }
    inputSource = null;
  }
  if (inputStream) {
    inputStream.getTracks().forEach((t) => t.stop());
    inputStream = null;
  }
  if (inputCtx) {
    try { await inputCtx.close(); } catch { /* ignore */ }
    inputCtx = null;
  }
  inputAnalyser = null;
  inputKind = null;
  micBtn.textContent = 'Start Mic';
  micBtn.classList.remove('live');
  tabBtn.textContent = 'Tab Audio';
  tabBtn.classList.remove('live');
  songBtn.classList.remove('live');
  bpmReadoutEl.textContent = '-- BPM · 0%';
  noteReadoutEl.textContent = 'Note: --';
  inputStatusEl.textContent = 'Input idle — click Start Mic, Tab Audio, or Load Song';
}

async function startMic() {
  if (inputKind === 'mic') {
    await stopInput();
    return;
  }
  await stopInput();
  try {
    inputStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: micSelect.value ? { exact: micSelect.value } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    inputCtx = new AudioCtx();
    if (inputCtx.state === 'suspended') await inputCtx.resume();
    inputSource = inputCtx.createMediaStreamSource(inputStream);
    inputAnalyser = inputCtx.createAnalyser();
    inputAnalyser.fftSize = 1024;
    inputAnalyser.smoothingTimeConstant = 0.20;
    inputSource.connect(inputAnalyser);
    analyzer._rebuildBinMaps(inputCtx.sampleRate, 1024);

    inputKind = 'mic';
    micBtn.textContent = 'Stop Mic';
    micBtn.classList.add('live');
    startRoomFloorCalibration(800);
    await populateMicList();
  } catch (err) {
    inputStatusEl.textContent = `⚠ Mic error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function startTabCapture() {
  if (inputKind === 'tab') {
    await stopInput();
    return;
  }
  await stopInput();
  try {
    inputStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    inputStream.getVideoTracks().forEach((t) => t.stop());
    const audioTracks = inputStream.getAudioTracks();
    if (audioTracks.length === 0) {
      await stopInput();
      inputStatusEl.textContent = '⚠ No tab audio shared — check "Share tab audio"';
      return;
    }
    audioTracks[0].addEventListener('ended', () => { stopInput(); });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    inputCtx = new AudioCtx();
    if (inputCtx.state === 'suspended') await inputCtx.resume();
    inputSource = inputCtx.createMediaStreamSource(inputStream);
    inputAnalyser = inputCtx.createAnalyser();
    inputAnalyser.fftSize = 1024;
    inputAnalyser.smoothingTimeConstant = 0.20;
    inputSource.connect(inputAnalyser);
    analyzer._rebuildBinMaps(inputCtx.sampleRate, 1024);
    analyzer.clearRoomFloor();

    inputKind = 'tab';
    tabBtn.textContent = 'Stop Tab';
    tabBtn.classList.add('live');
    inputStatusEl.textContent = '● Tab audio live — SuperFlux + PLL Beat Clock active';
  } catch {
    inputStatusEl.textContent = '⚠ Tab capture cancelled or unavailable';
  }
}

async function loadLocalSong(file) {
  await stopInput();
  try {
    songObjectUrl = URL.createObjectURL(file);
    songAudioEl = new Audio(songObjectUrl);
    songAudioEl.loop = true;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    inputCtx = new AudioCtx();
    if (inputCtx.state === 'suspended') await inputCtx.resume();
    inputSource = inputCtx.createMediaElementSource(songAudioEl);
    inputAnalyser = inputCtx.createAnalyser();
    inputAnalyser.fftSize = 1024;
    inputAnalyser.smoothingTimeConstant = 0.20;

    // Route song cleanly to analyser AND speakers so you hear your test track!
    inputSource.connect(inputAnalyser);
    inputSource.connect(inputCtx.destination);
    analyzer._rebuildBinMaps(inputCtx.sampleRate, 1024);
    analyzer.clearRoomFloor();

    await songAudioEl.play();
    inputKind = 'song';
    songBtn.classList.add('live');
    songNameEl.textContent = file.name;
    songPlayBtn.textContent = 'Pause';
    songBarEl.classList.add('visible');
    inputStatusEl.textContent = `● Playing "${file.name}" — SuperFlux + PLL Beat Clock active`;
  } catch (err) {
    inputStatusEl.textContent = `⚠ Could not play file: ${err instanceof Error ? err.message : String(err)}`;
  }
}

micBtn.addEventListener('click', startMic);
tabBtn.addEventListener('click', startTabCapture);
songBtn.addEventListener('click', () => songFileInput.click());
songFileInput.addEventListener('change', () => {
  const f = songFileInput.files && songFileInput.files[0];
  if (f) loadLocalSong(f);
  songFileInput.value = '';
});
songPlayBtn.addEventListener('click', () => {
  if (!songAudioEl) return;
  if (songAudioEl.paused) {
    songAudioEl.play();
    songPlayBtn.textContent = 'Pause';
  } else {
    songAudioEl.pause();
    songPlayBtn.textContent = 'Play';
  }
});

calRoomBtn.addEventListener('click', () => {
  if (inputAnalyser) startRoomFloorCalibration(800);
});
autoTuneBtn.addEventListener('click', () => {
  if (!inputAnalyser) {
    inputStatusEl.textContent = '⚠ Start Mic, Tab Audio, or Load Song first';
    return;
  }
  autoTuneUntilMs = performance.now() + 2500;
  autoEnergies = [];
  autoFluxes = [];
  autoTuneBtn.classList.add('live');
  inputStatusEl.textContent = 'Auto-tuning Gate & Beat Thresh (2.5s)…';
});
micSelect.addEventListener('change', () => {
  if (inputKind === 'mic') startMic();
});

// --- Laser Output ---
audioBtn.addEventListener('click', async () => {
  if (isOutputLive) {
    outputSink.stopMirror();
    if (workletNode) workletNode.disconnect();
    if (outCtx) await outCtx.close();
    outCtx = null;
    workletNode = null;
    eqNodes = [];
    analyserL = null;
    analyserR = null;
    isOutputLive = false;
    audioBtn.textContent = 'Start Laser Output';
    audioBtn.classList.remove('live');
    outputSink.applyToContext(null);
  } else {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      outCtx = new AudioCtx();
      if (outCtx.state === 'suspended') await outCtx.resume();
      await outCtx.audioWorklet.addModule(
        new URL(`./audio/live.worklet.js?t=${Date.now()}`, import.meta.url)
      );
      workletNode = new AudioWorkletNode(outCtx, 'live-viz-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });

      eqNodes = createEqChain(outCtx, eqCtrl.sliders);
      workletNode.connect(eqNodes[0]);
      const tail = eqNodes[eqNodes.length - 1];

      const splitter = outCtx.createChannelSplitter(2);
      analyserL = outCtx.createAnalyser();
      analyserR = outCtx.createAnalyser();
      analyserL.fftSize = 1024;
      analyserR.fftSize = 1024;

      tail.connect(outCtx.destination);
      tail.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);

      isOutputLive = true;
      audioBtn.textContent = 'Stop Laser Output';
      audioBtn.classList.add('live');
      syncWorkletParams();
      await outputSink.attachMirrorSource(outCtx, tail);
      await outputSink.applyToContext(outCtx);
    } catch (err) {
      console.error('Failed to start Live Viz AudioWorklet:', err);
    }
  }
});

// --- UI Bindings ---
const presetSelect = /** @type {HTMLSelectElement} */ (document.getElementById('preset-select'));
const choreoBadgeEl = document.getElementById('choreo-badge');
LIVE_PRESETS.forEach((p, idx) => {
  const opt = document.createElement('option');
  opt.value = String(idx);
  opt.textContent = p.name;
  presetSelect.appendChild(opt);
});
presetSelect.addEventListener('change', () => applyPreset(Number(presetSelect.value)));
document.getElementById('next-preset-btn').addEventListener('click', () => applyPreset(state.presetIndex + 1));
document.getElementById('choreo-enable').addEventListener('change', (e) => {
  state.choreoEnable = /** @type {HTMLInputElement} */ (e.target).checked;
});
document.getElementById('laser-palette').addEventListener('change', (e) => {
  state.palette = /** @type {HTMLSelectElement} */ (e.target).value;
});

document.querySelectorAll('.viz-mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setActiveMode(Number(btn.getAttribute('data-mode')) | 0);
  });
});

document.getElementById('auto-scene').addEventListener('change', (e) => {
  state.autoScene = /** @type {HTMLSelectElement} */ (e.target).value;
  barCount = 0;
});
document.getElementById('phosphor-bloom').addEventListener('change', (e) => {
  state.phosphorBloom = /** @type {HTMLInputElement} */ (e.target).checked;
});

function bindRange(id, key, fmt) {
  const inp = /** @type {HTMLInputElement} */ (document.getElementById(id));
  const lbl = document.getElementById(`${id}-val`);
  const update = () => {
    state[key] = Number(inp.value);
    if (lbl) lbl.textContent = fmt(state[key]);
    syncWorkletParams();
  };
  inp.addEventListener('input', update);
  update();
}

bindRange('noise-gate', 'noiseGate', (v) => v.toFixed(2));
bindRange('beat-thresh', 'beatThresh', (v) => v.toFixed(2));
bindRange('petals', 'petals', (v) => String(v));
bindRange('reactivity', 'reactivity', (v) => v.toFixed(2));
bindRange('spin-base', 'spinBase', (v) => v.toFixed(2));
bindRange('tilt-3d', 'tilt3d', (v) => v.toFixed(2));
bindRange('snare-fold', 'snareFold', (v) => v.toFixed(2));
bindRange('fm-inject', 'fmInject', (v) => v.toFixed(2));
bindRange('scan-hz', 'scanHz', (v) => `${v}Hz`);
bindRange('gain', 'gain', (v) => v.toFixed(2));
bindRange('gain-tau', 'gainTauSec', (v) => `${v.toFixed(1)}s`);
bindRange('persistence', 'persistence', (v) => `${v}ms`);
bindRange('galvo-lpf', 'galvoCutoff', (v) => `${v}Hz`);
bindRange('slew-limit', 'slewLimit', (v) => v.toFixed(4));

document.getElementById('route-punch').addEventListener('change', (e) => {
  state.routePunch = /** @type {HTMLSelectElement} */ (e.target).value;
});
document.getElementById('route-morph').addEventListener('change', (e) => {
  state.routeMorph = /** @type {HTMLSelectElement} */ (e.target).value;
});
document.getElementById('route-spin').addEventListener('change', (e) => {
  state.routeSpin = /** @type {HTMLSelectElement} */ (e.target).value;
});
document.getElementById('route-twist').addEventListener('change', (e) => {
  state.routeTwist = /** @type {HTMLSelectElement} */ (e.target).value;
});
document.getElementById('beat-flip-spin').addEventListener('change', (e) => {
  state.beatFlipSpin = /** @type {HTMLInputElement} */ (e.target).checked;
});
document.getElementById('beat-step-petals').addEventListener('change', (e) => {
  state.beatStepPetals = /** @type {HTMLInputElement} */ (e.target).checked;
});

const gainInput = /** @type {HTMLInputElement} */ (document.getElementById('gain'));
const gainVal = document.getElementById('gain-val');
document.getElementById('fade-in-btn').addEventListener('click', () => {
  state.gain = 0.80;
  gainInput.value = '0.80';
  gainVal.textContent = '0.80';
  syncWorkletParams();
});
document.getElementById('fade-out-btn').addEventListener('click', () => {
  state.gain = 0.0;
  gainInput.value = '0.00';
  gainVal.textContent = '0.00';
  syncWorkletParams();
});

attachRightPanelResets(document.getElementById('hud-right'));

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  if (glRenderer.ready) {
    glRenderer.resize(canvas.width, canvas.height);
  } else if (ctx) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
}
window.addEventListener('resize', resize);
resize();

function readRoutedSignal(srcKey) {
  const o = analyzer.out;
  if (srcKey === 'beat') return o.beatPulse;
  if (srcKey === 'bar') return o.barPulse;
  if (srcKey === 'groove') return o.beatWave;
  if (srcKey === 'kick') return o.kick;
  if (srcKey === 'snare') return o.snare;
  if (srcKey === 'perc') return o.percussive;
  if (srcKey === 'harm') return o.harmonic;
  if (srcKey === 'drop') return o.drop;
  if (srcKey === 'chord') return o.chordChange;
  return 0;
}

function strokeBeam() {
  if (state.phosphorBloom) {
    ctx.strokeStyle = 'rgba(56, 255, 122, 0.22)';
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = '#b8ffd0';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  } else {
    ctx.strokeStyle = '#38ff7a';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
}

function evalPreviewScene(outPt, mode, th, petals, punch, morph, twist, lissPhase, cX, sX, cY, sY, cW, sW, react, fftBands, beatPhase, barPhase) {
  const twoPi = 6.283185307179586;
  if (mode === 0) {
    const r = 0.38 + punch * 0.44 * react + morph * 0.22 * react * Math.cos(petals * th + twist * 2.4 * react);
    outPt[0] = r * Math.cos(th);
    outPt[1] = r * Math.sin(th);
  } else if (mode === 1) {
    const a1 = 0.40 + punch * 0.36 * react;
    const a2 = 0.10 + morph * 0.34 * react;
    const k = -(petals - 1);
    const tw = twist * 2.8 * react;
    outPt[0] = a1 * Math.cos(th) + a2 * Math.cos(k * th + tw);
    outPt[1] = a1 * Math.sin(th) + a2 * Math.sin(k * th + tw);
  } else if (mode === 2) {
    const rY = petals >= 6 ? 5 : 3;
    const sc = 0.42 + punch * 0.40 * react;
    outPt[0] = sc * Math.cos(2 * th + lissPhase);
    outPt[1] = sc * Math.sin(rY * th + morph * 1.4 * react);
  } else if (mode === 3) {
    const baseR = 0.38 + punch * 0.44 * react;
    const polyMod = 1 / (1 + (0.08 + morph * 0.28 * react) * Math.cos(petals * th + twist * 2.0));
    const r = Math.min(0.94, baseR * polyMod * 0.88);
    outPt[0] = r * Math.cos(th);
    outPt[1] = r * Math.sin(th);
  } else if (mode === 4) {
    const q = Math.max(3, Math.min(9, petals));
    const r = Math.cos(q * th) * (0.85 + morph * 0.55 * react) + 2.15;
    const sc = 0.82 + punch * 0.36 * react;
    const x3 = r * Math.cos(2 * th) * sc;
    const y3 = r * Math.sin(2 * th) * sc;
    const z3 = -Math.sin(q * th) * (1.1 + twist * 0.6 * react);
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 1.15 / (4.4 - z2 * 0.42);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 5) {
    let uCycle = (th / twoPi) % 1.0;
    if (uCycle < 0) uCycle += 1.0;
    const edgeFloat = uCycle * 16.0;
    const eIdx = edgeFloat | 0;
    const lin = edgeFloat - eIdx;
    const ease = 0.5 - 0.5 * Math.cos(lin * Math.PI);
    const a = CUBE_ORDER[eIdx & 15];
    const b = CUBE_ORDER[(eIdx + 1) & 15];
    const sc = 0.48 + punch * 0.28 * react;
    const shear = morph * 0.25 * react;
    const x3 = (CUBE_VX[a] + (CUBE_VX[b] - CUBE_VX[a]) * ease) * sc;
    const y3 = (CUBE_VY[a] + (CUBE_VY[b] - CUBE_VY[a]) * ease) * sc + x3 * shear;
    const z3 = (CUBE_VZ[a] + (CUBE_VZ[b] - CUBE_VZ[a]) * ease) * sc;
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.3 / (3.2 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 6) {
    const turns = Math.max(3, petals);
    const wave = 0.5 + 0.5 * Math.sin(th + lissPhase);
    const r = 0.18 + wave * (0.52 + punch * 0.30 * react);
    const ang = turns * th + twist * 2.2 * react;
    const x3 = r * Math.cos(ang);
    const y3 = r * Math.sin(ang);
    const z3 = (wave - 0.5) * (1.5 + morph * 0.9 * react);
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.5 / (3.1 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 7) {
    let u = (th / twoPi) % 1.0;
    if (u < 0) u += 1.0;
    const strand = u < 0.5 ? 0 : 1;
    const s = strand === 0 ? (u * 2.0) : (2.0 - u * 2.0);
    const y3 = (s - 0.5) * (1.4 + punch * 0.35 * react);
    const helixAng = s * twoPi * 2.5 + lissPhase + (strand === 1 ? Math.PI : 0);
    const rad = 0.32 + morph * 0.24 * react + punch * 0.14 * react;
    const x3 = Math.cos(helixAng) * rad;
    const z3 = Math.sin(helixAng) * rad;
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.4 / (3.0 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 8) {
    let uCycle = (th / twoPi) % 1.0;
    if (uCycle < 0) uCycle += 1.0;
    const edgeFloat = uCycle * 32.0;
    const eIdx = edgeFloat | 0;
    const lin = edgeFloat - eIdx;
    const ease = 0.5 - 0.5 * Math.cos(lin * Math.PI);
    const a = TESS_ORDER[eIdx & 31];
    const b = TESS_ORDER[(eIdx + 1) & 31];
    const x4 = ((a & 1) ? 1 : -1) + (((b & 1) ? 1 : -1) - ((a & 1) ? 1 : -1)) * ease;
    const y4 = ((a & 2) ? 1 : -1) + (((b & 2) ? 1 : -1) - ((a & 2) ? 1 : -1)) * ease;
    const z4 = ((a & 4) ? 1 : -1) + (((b & 4) ? 1 : -1) - ((a & 4) ? 1 : -1)) * ease;
    const w4 = ((a & 8) ? 1 : -1) + (((b & 8) ? 1 : -1) - ((a & 8) ? 1 : -1)) * ease;
    const rx4 = x4 * cW - w4 * sW;
    const rw4 = x4 * sW + w4 * cW;
    const p4 = (1.15 + punch * 0.35 * react) / (2.55 - rw4 * (0.75 + morph * 0.25 * react));
    const x3 = rx4 * p4;
    const y3 = y4 * p4;
    const z3 = z4 * p4;
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 1.9 / (3.3 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 9) {
    let uCycle = (th / twoPi) % 1.0;
    if (uCycle < 0) uCycle += 1.0;
    const edgeFloat = uCycle * 16.0;
    const eIdx = edgeFloat | 0;
    const lin = edgeFloat - eIdx;
    const ease = 0.5 - 0.5 * Math.cos(lin * Math.PI);
    const a = OCT_ORDER[eIdx & 15];
    const b = OCT_ORDER[(eIdx + 1) & 15];
    const sc = 0.68 + punch * 0.34 * react;
    const breathe = 1.0 + morph * 0.28 * react * Math.sin(lin * Math.PI);
    const x3 = (OCT_VX[a] + (OCT_VX[b] - OCT_VX[a]) * ease) * sc * breathe;
    const y3 = (OCT_VY[a] + (OCT_VY[b] - OCT_VY[a]) * ease) * sc * breathe;
    const z3 = (OCT_VZ[a] + (OCT_VZ[b] - OCT_VZ[a]) * ease) * sc * breathe;
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const x2 = x3 * cY + z1 * sY;
    const z2 = -x3 * sY + z1 * cY;
    const persp = 2.3 / (3.1 - z2);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 10) {
    let u = (th / twoPi) % 1.0;
    if (u < 0) u += 1.0;
    if (u < 0.45) {
      const a = (u / 0.45) * twoPi;
      const r = 0.20 + punch * 0.26 * react + morph * 0.10 * react * Math.cos(petals * a);
      outPt[0] = r * Math.cos(a);
      outPt[1] = r * Math.sin(a);
    } else if (u < 0.50) {
      const t = 0.5 - 0.5 * Math.cos(((u - 0.45) / 0.05) * Math.PI);
      const rIn = 0.20 + punch * 0.26 * react + morph * 0.10 * react;
      const rOut = 0.66 + morph * 0.22 * react;
      outPt[0] = rIn + (rOut - rIn) * t;
      outPt[1] = 0;
    } else if (u < 0.95) {
      const a = -((u - 0.50) / 0.45) * twoPi;
      const r = 0.66 + morph * 0.22 * react + 0.09 * Math.cos(petals * a + lissPhase);
      outPt[0] = r * Math.cos(a);
      outPt[1] = r * Math.sin(a);
    } else {
      const t = 0.5 - 0.5 * Math.cos(((u - 0.95) / 0.05) * Math.PI);
      const rOut = 0.66 + morph * 0.22 * react;
      const rIn = 0.20 + punch * 0.26 * react + morph * 0.10 * react;
      outPt[0] = rOut + (rIn - rOut) * t;
      outPt[1] = 0;
    }
  } else if (mode === 11) {
    let uF = (th / twoPi) % 1.0;
    if (uF < 0) uF += 1.0;
    const sym = uF < 0.5 ? uF * 2.0 : (1.0 - uF) * 2.0;
    const fIdx = sym * 15.0;
    const i0 = fIdx | 0;
    const i1 = i0 < 15 ? i0 + 1 : 15;
    const frac = fIdx - i0;
    const bandVal = fftBands[i0] + (fftBands[i1] - fftBands[i0]) * frac;
    const r = 0.34 + punch * 0.16 * react + bandVal * 0.52 * react;
    const x3 = r * Math.cos(th);
    const y3 = r * Math.sin(th);
    const z3 = (bandVal - 0.3) * 0.9 * react;
    const y1 = y3 * cX - z3 * sX;
    const z1 = y3 * sX + z3 * cX;
    const persp = 2.5 / (2.9 - z1 * 0.6);
    outPt[0] = x3 * persp;
    outPt[1] = y1 * persp;
  } else if (mode === 12) {
    const barAng = barPhase * twoPi;
    const beatAng = beatPhase * twoPi;
    const ecc = 0.62 + 0.28 * Math.cos(beatAng);
    const r1 = 0.42 + punch * 0.18 * react;
    const r2 = 0.22 + morph * 0.16 * react;
    const r3 = 0.08 + twist * 0.10 * react;
    const a1 = th + barAng;
    const a2 = -(petals - 1) * th + beatAng;
    const a3 = (petals + 1) * th - 2.0 * barAng;
    const ex = r1 * Math.cos(a1) + r2 * Math.cos(a2) + r3 * Math.cos(a3);
    const ey = (r1 * Math.sin(a1)) * ecc + r2 * Math.sin(a2) + r3 * Math.sin(a3);
    const cB = Math.cos(barAng);
    const sB = Math.sin(barAng);
    outPt[0] = ex * cB - ey * sB;
    outPt[1] = ex * sB + ey * cB;
  } else {
    const barAng = barPhase * twoPi;
    const beatAng = beatPhase * twoPi;
    let u = (th / twoPi) % 1.0;
    if (u < 0) u += 1.0;
    const ring = u < 0.5 ? 0 : 1;
    const a = (ring === 0 ? u * 2.0 : (u - 0.5) * 2.0) * twoPi;
    const rxMaj = 0.68 + punch * 0.18 * react;
    const ryMin = (0.36 + morph * 0.22 * react) * (ring === 0 ? 1.0 : 0.82);
    const lx = rxMaj * Math.cos(a + (ring === 0 ? beatAng : -beatAng));
    const ly = ryMin * Math.sin(a + (ring === 0 ? beatAng : -beatAng));
    const tilt = (ring === 0 ? 0.72 : -0.72) + 0.22 * Math.sin(beatAng);
    const y1 = ly * Math.cos(tilt);
    const z1 = ly * Math.sin(tilt);
    const cP = Math.cos(barAng);
    const sP = Math.sin(barAng);
    const x2 = lx * cP + z1 * sP;
    const z2 = -lx * sP + z1 * cP;
    const persp = 2.5 / (2.9 - z2 * 0.75);
    outPt[0] = x2 * persp;
    outPt[1] = y1 * persp;
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!lastTime) lastTime = now;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (inputAnalyser && inputCtx) {
    inputAnalyser.getFloatFrequencyData(floatDbBins);
    analyzer.processFrame(floatDbBins, now, dt, {
      noiseGate: state.noiseGate,
      beatThresh: state.beatThresh,
    });

    if (calibratingUntilMs > 0 && now >= calibratingUntilMs) {
      calibratingUntilMs = 0;
      analyzer.finishRoomCalibration();
      inputStatusEl.textContent = '● 16-band room floor locked — ready for beats';
    }

    if (autoTuneUntilMs > 0) {
      autoEnergies.push(analyzer.shortEnergy);
      autoFluxes.push(analyzer.out.percussive);
      if (now >= autoTuneUntilMs) {
        autoTuneUntilMs = 0;
        autoTuneBtn.classList.remove('live');
        if (autoEnergies.length >= 20) {
          const se = autoEnergies.slice().sort((a, b) => a - b);
          const p15 = se[Math.floor(se.length * 0.15)];
          const nextGate = Math.max(0.02, Math.min(0.28, Number((p15 * 0.9).toFixed(2))));
          const sf = autoFluxes.slice().sort((a, b) => a - b);
          const meanF = sf.reduce((a, b) => a + b, 0) / sf.length;
          const p92 = sf[Math.floor(sf.length * 0.92)];
          const nextThresh = Math.max(1.25, Math.min(2.40, Number((Math.round((meanF > 1e-4 ? (p92 / meanF) * 0.72 : 1.55) * 20) / 20).toFixed(2))));
          state.noiseGate = nextGate;
          state.beatThresh = nextThresh;
          /** @type {HTMLInputElement} */ (document.getElementById('noise-gate')).value = String(nextGate);
          document.getElementById('noise-gate-val').textContent = nextGate.toFixed(2);
          /** @type {HTMLInputElement} */ (document.getElementById('beat-thresh')).value = String(nextThresh);
          document.getElementById('beat-thresh-val').textContent = nextThresh.toFixed(2);
          inputStatusEl.textContent = `✓ Auto-tuned: Gate ${nextGate.toFixed(2)} · Beat Thresh ${nextThresh.toFixed(2)}`;
        }
      }
    }

    // Trigger Bar-1 transitions when Beat Clock wraps onto Beat 1
    if (analyzer.out.beatInBar === 1 && lastBarBeat !== 1) {
      barCount += 1;
      if (state.beatFlipSpin) spinDir = -spinDir;
      if (state.beatStepPetals) {
        state.petals = state.petals >= 9 ? 3 : state.petals + 1;
        /** @type {HTMLInputElement} */ (document.getElementById('petals')).value = String(state.petals);
        document.getElementById('petals-val').textContent = String(state.petals);
      }
      if (state.autoScene === '4bars' && barCount % 4 === 0) {
        applyPreset(state.presetIndex + 1);
      } else if (state.autoScene === '8bars' && barCount % 8 === 0) {
        applyPreset(state.presetIndex + 1);
      }
    }
    if (state.autoScene === 'drop' && analyzer.out.drop > 0.85 && now - lastDropAutoMs > 4000) {
      lastDropAutoMs = now;
      applyPreset(state.presetIndex + 1);
    }
    lastBarBeat = analyzer.out.beatInBar;
  }

  const o = analyzer.out;
  const choreo = state.choreoEnable
    ? choreographer.update(analyzer.shortEnergy, o.percussive, o.drop, dt)
    : null;
  if (choreoBadgeEl) {
    const ph = choreo ? choreo.phase : 'MANUAL';
    choreoBadgeEl.textContent = ph;
    choreoBadgeEl.classList.toggle('buildup', ph === 'BUILDUP');
    choreoBadgeEl.classList.toggle('drop', ph === 'DROP');
  }

  const punch = readRoutedSignal(state.routePunch);
  const morph = readRoutedSignal(state.routeMorph);
  const spinMod = readRoutedSignal(state.routeSpin);
  const twist = readRoutedSignal(state.routeTwist);

  const beatPhase = o.beatPhase;
  const barPhase = ((o.beatInBar - 1) + beatPhase) * 0.25;

  if (workletNode) {
    workletNode.port.postMessage({
      type: 'mod',
      punch,
      morph,
      spinMod,
      twist,
      spinDir,
      petals: state.petals,
      bands: analyzer.bandLin,
      beatPhase,
      barPhase,
    });
    if (choreo) syncWorkletParams(choreo);
  }

  // Update MIR HUD
  for (let b = 0; b < 4; b++) {
    if (barDots[b]) barDots[b].classList.toggle('on', (inputAnalyser !== null || analyzer.tapLocked) && o.beatInBar === b + 1);
  }
  if (inputAnalyser || analyzer.tapLocked) {
    bpmReadoutEl.textContent = analyzer.tapLocked
      ? `${o.bpm} BPM · TAP 🔒`
      : `${o.bpm} BPM · ${o.lockPct}%`;
    if (inputAnalyser) noteReadoutEl.textContent = `Note: ${CHROMA_NAMES[o.dominantNote] || '--'}`;
  }
  mBassEl.style.width = `${Math.round(o.percussive * 100)}%`;
  mMidEl.style.width = `${Math.round(o.harmonic * 100)}%`;
  mHighEl.style.width = `${Math.round(o.chordChange * 100)}%`;
  kickLedEl.classList.toggle('kick-hit', o.kick > 0.35);
  snareLedEl.classList.toggle('snare-hit', o.snare > 0.35);
  dropLedEl.classList.toggle('drop-hit', o.drop > 0.35);

  const alpha = state.persistence > 0 ? Math.min(1, dt / (state.persistence / 1000)) : 1;

  if (isOutputLive && analyserL && analyserR) {
    analyserL.getFloatTimeDomainData(bufL);
    analyserR.getFloatTimeDomainData(bufR);

    if (glRenderer.ready) {
      glRenderer.render(bufL, bufR, bufL.length, {
        fadeAlpha: alpha,
        palette: state.palette,
        bloom: state.phosphorBloom,
        timeSec: now * 0.001,
      });
    } else if (ctx) {
      ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const cx = canvas.width * 0.5;
      const cy = canvas.height * 0.5;
      const radius = Math.min(canvas.width, canvas.height) * 0.42;
      ctx.beginPath();
      for (let i = 0; i < bufL.length; i++) {
        const px = cx + bufL[i] * radius;
        const py = cy + bufR[i] * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      strokeBeam();
    }
  } else {
    const react = choreo ? Math.min(1.5, state.reactivity * choreo.reactMult) : state.reactivity;
    const tilt3d = choreo ? Math.min(1.0, state.tilt3d + choreo.tiltBoost) : state.tilt3d;
    const snareFold = choreo ? Math.min(1.0, state.snareFold + choreo.foldBoost) : state.snareFold;
    const fmInject = choreo ? Math.min(1.0, state.fmInject + choreo.fmBoost) : state.fmInject;
    const spinBase = choreo ? state.spinBase + choreo.spinBoost : state.spinBase;

    const twoPi = Math.PI * 2;
    simSpin = (simSpin + (spinBase + spinMod * 3.8 * react) * spinDir * dt) % twoPi;
    simLiss = (simLiss + (twist * 3.6 * react) * dt) % twoPi;
    simRot3dX = (simRot3dX + (0.45 + twist * 1.2 * react) * dt) % twoPi;
    simRot3dY = (simRot3dY + (0.65 + punch * 1.4 * react) * dt) % twoPi;
    simRot4dW = (simRot4dW + (0.55 + morph * 1.8 * react) * dt) % twoPi;

    const cS = Math.cos(simSpin);
    const sS = Math.sin(simSpin);
    const cX = Math.cos(simRot3dX);
    const sX = Math.sin(simRot3dX);
    const cY = Math.cos(simRot3dY);
    const sY = Math.sin(simRot3dY);
    const cW = Math.cos(simRot4dW);
    const sW = Math.sin(simRot4dW);
    const invX = state.invertX ? -1 : 1;
    const invY = state.invertY ? -1 : 1;
    const swap = state.swapXY;
    const petals = state.petals;
    const N = 359;

    for (let i = 0; i <= N; i++) {
      const th = (i / N) * twoPi;
      evalPreviewScene(_simPt, state.mode, th, petals, punch, morph, twist, simLiss, cX, sX, cY, sY, cW, sW, react, analyzer.bandLin, beatPhase, barPhase);
      let rx = _simPt[0];
      let ry = _simPt[1];

      if (snareFold > 0.01 && morph > 0.02) {
        const fold = 1.0 + morph * snareFold * 0.16 * Math.sin(7 * th);
        rx *= fold;
        ry *= fold;
      }
      if (fmInject > 0.01) {
        const fmDepth = fmInject * (0.04 + twist * 0.10 * react);
        rx += fmDepth * Math.sin(11 * th + simLiss * 2.0);
        ry += fmDepth * Math.cos(11 * th - simLiss * 2.0);
      }
      if (tilt3d > 0.01 && (state.mode < 4 || state.mode === 10)) {
        const tAng = tilt3d * 0.95 * Math.sin(simRot3dX);
        const ty = ry * Math.cos(tAng);
        const tz = ry * Math.sin(tAng);
        const persp = 2.6 / (2.6 - tz * 0.65);
        rx *= persp;
        ry = ty * persp;
      }

      let gx = (rx * cS - ry * sS) * state.gain * invX;
      let gy = (rx * sS + ry * cS) * state.gain * invY;
      if (swap) { const tmp = gx; gx = gy; gy = tmp; }
      previewX[i] = Math.max(-1, Math.min(1, gx));
      previewY[i] = Math.max(-1, Math.min(1, gy));
    }

    if (glRenderer.ready) {
      glRenderer.render(previewX, previewY, N + 1, {
        fadeAlpha: alpha,
        palette: state.palette,
        bloom: state.phosphorBloom,
        timeSec: now * 0.001,
      });
    } else if (ctx) {
      ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const cx = canvas.width * 0.5;
      const cy = canvas.height * 0.5;
      const radius = Math.min(canvas.width, canvas.height) * 0.42;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const px = cx + previewX[i] * radius;
        const py = cy + previewY[i] * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      strokeBeam();
    }
  }
}

requestAnimationFrame(frame);
