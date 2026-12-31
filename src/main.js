/**
 * Main application bootstrap and requestAnimationFrame loop.
 */

import { createInitialState } from './state/synthState.js';
import { AudioEngine } from './audio/audioEngine.js';
import { OscilloscopeRenderer } from './visuals/oscilloscopeRenderer.js';
import { SpectrumRenderer } from './visuals/spectrumRenderer.js';
import { initControls } from './ui/controls.js';
import { attachEqSpectrum, bindOutputSinkControl } from './ui/suiteCommon.js';

const state = createInitialState();
const audioEngine = new AudioEngine();
audioEngine.setOutputSink(bindOutputSinkControl({ getCtx: () => audioEngine.ctx }));
attachEqSpectrum({ getNodes: () => audioEngine.eqNodes, getCtx: () => audioEngine.ctx });

const oscCanvas = /** @type {HTMLCanvasElement} */ (
  document.getElementById('oscilloscope-canvas')
);
const specCanvas = /** @type {HTMLCanvasElement} */ (
  document.getElementById('spectrum-canvas')
);

const oscilloscope = new OscilloscopeRenderer(oscCanvas);
const spectrum = new SpectrumRenderer(specCanvas);
const ui = initControls(state, audioEngine);

window.addEventListener('resize', () => {
  oscilloscope.resize();
  spectrum.resize();
});

let lastTime = 0;

/**
 * @param {number} now
 */
function frame(now) {
  if (!lastTime) lastTime = now;
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  const modulated = oscilloscope.render(state, dt);
  ui.updateModulatedReadouts(modulated);

  if (state.spectrumVisible) {
    spectrum.render(
      audioEngine.getAnalyser(),
      audioEngine.getSampleRate(),
      state,
      modulated.thetaPerSec
    );
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
