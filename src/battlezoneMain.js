/**
 * Playable Laser Battlezone Controller (`battlezone.html`).
 *
 * Drives `LaserBattlezoneEngine` at 60 FPS, renders the 1980 vector CRT beam
 * via `LaserWebGLRenderer` (with 2D Canvas fallback), and streams the live
 * wireframe polyline to `doom.worklet.js` over DC-coupled stereo X-Y audio.
 */

import {
  attachRightPanelResets,
  bindEqControls,
  bindOutputSinkControl,
  bindPolarityControls,
  createEqChain,
} from './ui/suiteCommon.js';
import { LaserBattlezoneEngine } from './dsp/laserBattlezone.js';
import { LaserWebGLRenderer } from './ui/laserWebGL.js';

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('bz-canvas'));
const glRenderer = new LaserWebGLRenderer(canvas, 2048);
const ctx = glRenderer.ready ? null : canvas.getContext('2d');

const radarCanvas = /** @type {HTMLCanvasElement} */ (document.getElementById('radar-canvas'));
const radarCtx = radarCanvas.getContext('2d');

const engine = new LaserBattlezoneEngine();

const state = {
  palette: 'emerald',
  scanHz: 38,
  gain: 0.80,
  persistence: 95,
  galvoCutoff: 1400,
  slewLimit: 0.022,
  invertX: false,
  invertY: false,
  swapXY: false,
};

const keys = {
  forward: false,
  backward: false,
  left: false,
  right: false,
};

let outCtx = null;
let workletNode = null;
let eqNodes = [];
let analyserL = null;
let analyserR = null;
let isOutputLive = false;

const bufL = new Float32Array(2048);
const bufR = new Float32Array(2048);
const previewX = new Float32Array(1024);
const previewY = new Float32Array(1024);

const audioBtn = document.getElementById('audio-btn');
const statScore = document.getElementById('stat-score');
const statLives = document.getElementById('stat-lives');
const statWave = document.getElementById('stat-wave');
const bannerEl = document.getElementById('bz-banner');

const outputSink = bindOutputSinkControl({ getCtx: () => outCtx });
const eqCtrl = bindEqControls({
  getNodes: () => eqNodes,
  getCtx: () => outCtx,
});

function syncWorkletParams() {
  if (!workletNode) return;
  workletNode.port.postMessage({
    type: 'params',
    scanHz: state.scanHz,
    gain: state.gain,
    galvoCutoff: state.galvoCutoff,
    slewLimit: state.slewLimit,
    invertX: state.invertX,
    invertY: state.invertY,
    swapXY: state.swapXY,
  });
}

bindPolarityControls(state, syncWorkletParams);

window.addEventListener('keydown', (e) => {
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) return;
  const k = e.key.toLowerCase();
  if (k === 'w' || e.key === 'ArrowUp') { keys.forward = true; e.preventDefault(); }
  if (k === 's' || e.key === 'ArrowDown') { keys.backward = true; e.preventDefault(); }
  if (k === 'a' || e.key === 'ArrowLeft') { keys.left = true; e.preventDefault(); }
  if (k === 'd' || e.key === 'ArrowRight') { keys.right = true; e.preventDefault(); }
  if (e.code === 'Space') { engine.shoot(); e.preventDefault(); }
  if (k === 'r') engine.reset();
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'w' || e.key === 'ArrowUp') keys.forward = false;
  if (k === 's' || e.key === 'ArrowDown') keys.backward = false;
  if (k === 'a' || e.key === 'ArrowLeft') keys.left = false;
  if (k === 'd' || e.key === 'ArrowRight') keys.right = false;
});

canvas.addEventListener('mousedown', () => engine.shoot());
document.getElementById('fire-btn').addEventListener('click', () => engine.shoot());
document.getElementById('restart-btn').addEventListener('click', () => engine.reset());
document.getElementById('explore-only').addEventListener('change', (e) => {
  engine.setExploreOnly(/** @type {HTMLInputElement} */ (e.target).checked);
});

function bindComplexityRange(id, prop, fmt) {
  const inp = /** @type {HTMLInputElement} */ (document.getElementById(id));
  const lbl = document.getElementById(`${id}-val`);
  const update = () => {
    const val = Number(inp.value);
    if (lbl) lbl.textContent = fmt(val);
    engine.setComplexity({ [prop]: val });
  };
  inp.addEventListener('input', update);
  update();
}

bindComplexityRange('bz-mtn', 'mountainScale', (v) => v.toFixed(1));
bindComplexityRange('bz-obstacles', 'obstacleCount', (v) => String(v));
bindComplexityRange('bz-grid', 'gridLines', (v) => String(v));
bindComplexityRange('bz-dof', 'viewRange', (v) => `${v}m`);

document.getElementById('bz-full3d').addEventListener('change', (e) => {
  engine.setComplexity({ full3dWire: /** @type {HTMLInputElement} */ (e.target).checked });
});
document.getElementById('bz-reticle').addEventListener('change', (e) => {
  engine.setComplexity({ showReticle: /** @type {HTMLInputElement} */ (e.target).checked });
});

document.getElementById('bz-palette').addEventListener('change', (e) => {
  state.palette = /** @type {HTMLSelectElement} */ (e.target).value;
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

bindRange('scan-hz', 'scanHz', (v) => `${v}Hz`);
bindRange('gain', 'gain', (v) => v.toFixed(2));
bindRange('persistence', 'persistence', (v) => `${v}ms`);
bindRange('galvo-lpf', 'galvoCutoff', (v) => `${v}Hz`);
bindRange('slew-limit', 'slewLimit', (v) => v.toFixed(3));
attachRightPanelResets(document.getElementById('hud-right'));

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
        new URL(`./audio/vectorScan.worklet.js?t=${Date.now()}`, import.meta.url)
      );
      workletNode = new AudioWorkletNode(outCtx, 'vector-scan-processor', {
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
      analyserL.fftSize = 2048;
      analyserR.fftSize = 2048;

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
      console.error('Failed to start Battlezone Laser AudioWorklet:', err);
    }
  }
});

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

function drawRadar(nowSec) {
  const w = radarCanvas.width;
  const h = radarCanvas.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rad = w * 0.46;

  radarCtx.fillStyle = '#050a07';
  radarCtx.fillRect(0, 0, w, h);

  // Rings & FOV cone
  radarCtx.strokeStyle = 'rgba(56, 255, 122, 0.25)';
  radarCtx.lineWidth = 1;
  radarCtx.beginPath();
  radarCtx.arc(cx, cy, rad, 0, Math.PI * 2);
  radarCtx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
  radarCtx.moveTo(cx, cy);
  radarCtx.lineTo(cx - rad * 0.55, cy - rad * 0.82);
  radarCtx.moveTo(cx, cy);
  radarCtx.lineTo(cx + rad * 0.55, cy - rad * 0.82);
  radarCtx.stroke();

  // Rotating radar sweep line
  const sweep = (nowSec * 2.4) % (Math.PI * 2);
  radarCtx.strokeStyle = 'rgba(56, 255, 122, 0.55)';
  radarCtx.beginPath();
  radarCtx.moveTo(cx, cy);
  radarCtx.lineTo(cx + Math.cos(sweep) * rad, cy + Math.sin(sweep) * rad);
  radarCtx.stroke();

  const ca = Math.cos(engine.angle);
  const sa = Math.sin(engine.angle);
  const scale = rad / 42;

  // Enemy blips in player-relative radar coords
  radarCtx.fillStyle = '#ffe066';
  for (let i = 0; i < engine.enemies.length; i++) {
    const e = engine.enemies[i];
    if (!e.alive) continue;
    const dx = e.x - engine.px;
    const dz = e.z - engine.pz;
    const rx = dx * ca - dz * sa;
    const rz = dx * sa + dz * ca;
    const px = cx + rx * scale;
    const py = cy - rz * scale;
    radarCtx.beginPath();
    radarCtx.arc(px, py, 3.2, 0, Math.PI * 2);
    radarCtx.fill();
  }
}

let lastTime = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!lastTime) lastTime = now;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  engine.step(keys, dt);

  statScore.textContent = String(engine.score);
  statLives.textContent = String(engine.lives);
  statWave.textContent = String(engine.wave);
  if (engine.lives <= 0) bannerEl.textContent = 'TANK DESTROYED — PRESS [R]';
  else if (engine.targetLocked) bannerEl.textContent = '◆ ENEMY IN SIGHTS — FIRE! ◆';
  else bannerEl.textContent = '';

  drawRadar(now * 0.001);

  if (workletNode) {
    workletNode.port.postMessage({
      type: 'frame',
      xs: engine.xs,
      ys: engine.ys,
      count: engine.vertCount,
    });
  }

  const alpha = state.persistence > 0 ? Math.min(1, dt / (state.persistence / 1000)) : 1;

  if (isOutputLive && analyserL && analyserR) {
    analyserL.getFloatTimeDomainData(bufL);
    analyserR.getFloatTimeDomainData(bufR);
    if (glRenderer.ready) {
      glRenderer.render(bufL, bufR, bufL.length, {
        fadeAlpha: alpha,
        palette: state.palette,
        bloom: true,
        timeSec: now * 0.001,
      });
    }
  } else {
    const n = engine.vertCount;
    const invX = state.invertX ? -1 : 1;
    const invY = state.invertY ? -1 : 1;
    const swap = state.swapXY;
    for (let i = 0; i < n; i++) {
      let gx = engine.xs[i] * state.gain * invX;
      let gy = engine.ys[i] * state.gain * invY;
      if (swap) { const tmp = gx; gx = gy; gy = tmp; }
      previewX[i] = Math.max(-1, Math.min(1, gx));
      previewY[i] = Math.max(-1, Math.min(1, gy));
    }
    if (glRenderer.ready) {
      glRenderer.render(previewX, previewY, n, {
        fadeAlpha: alpha,
        palette: state.palette,
        bloom: true,
        timeSec: now * 0.001,
      });
    } else if (ctx) {
      ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const cx = canvas.width * 0.5;
      const cy = canvas.height * 0.5;
      const radius = Math.min(canvas.width, canvas.height) * 0.42;
      ctx.strokeStyle = '#38ff7a';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const px = cx + previewX[i] * radius;
        const py = cy + previewY[i] * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
}

requestAnimationFrame(frame);
