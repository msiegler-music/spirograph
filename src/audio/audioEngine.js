/**
 * Web Audio API engine:
 * AudioWorkletNode -> GainNode -> 20kHz Lowpass -> 6-Band Peaking EQ -> AnalyserNode -> Destination
 */

import { EQ_FREQUENCIES, getBaseParams } from '../state/synthState.js';
import { musicalToThetaPerSec } from '../dsp/hypotrochoidMath.js';

const WAVE_TO_INDEX = {
  sine: 0,
  square: 1,
  triangle: 2,
  sawtooth: 3,
  spo2: 4,
};

export class AudioEngine {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {AudioWorkletNode | null} */
    this.workletNode = null;
    /** @type {GainNode | null} */
    this.gainNode = null;
    /** @type {BiquadFilterNode | null} */
    this.lowpassNode = null;
    /** @type {BiquadFilterNode[]} */
    this.eqNodes = [];
    /** @type {AnalyserNode | null} */
    this.analyserNode = null;
    this.outputSink = null;
    this.isPlaying = false;
  }

  setOutputSink(sinkCtrl) {
    this.outputSink = sinkCtrl;
  }

  /**
   * Initialize and start the audio graph.
   * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
   */
  async start(state) {
    if (this.isPlaying) return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    try {
      const savedSink = localStorage.getItem('spirograph.laserSinkId');
      if (savedSink && typeof this.ctx.setSinkId === 'function') {
        await this.ctx.setSinkId(savedSink);
      }
    } catch {
      // ignore if saved output device is no longer connected
    }

    const workletUrl = new URL(`./hypotrochoid.worklet.js?t=${Date.now()}`, import.meta.url);
    await this.ctx.audioWorklet.addModule(workletUrl);

    this.workletNode = new AudioWorkletNode(this.ctx, 'hypotrochoid-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });

    this.gainNode = this.ctx.createGain();
    // Start at 0 and glide smoothly to target volume via gainTauSec
    this.gainNode.gain.setValueAtTime(0, this.ctx.currentTime);

    this.lowpassNode = this.ctx.createBiquadFilter();
    this.lowpassNode.type = 'lowpass';
    this.lowpassNode.frequency.value = 20000;

    this.eqNodes = EQ_FREQUENCIES.map((freq, idx) => {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = 1.41;
      filter.gain.value = state.eq[idx] ?? 0;
      return filter;
    });

    this.analyserNode = this.ctx.createAnalyser();
    this.analyserNode.fftSize = state.fftSize;
    this.analyserNode.smoothingTimeConstant = state.spectrumSmoothing;

    // Wire chain: Worklet -> Gain -> 20kHz LP -> 6x EQ -> Analyser -> Destination
    /** @type {AudioNode} */
    let prev = this.workletNode;
    prev.connect(this.gainNode);
    prev = this.gainNode;
    prev.connect(this.lowpassNode);
    prev = this.lowpassNode;
    for (const eq of this.eqNodes) {
      prev.connect(eq);
      prev = eq;
    }
    prev.connect(this.analyserNode);
    this.analyserNode.connect(this.ctx.destination);
    if (this.outputSink) {
      await this.outputSink.attachMirrorSource(this.ctx, prev);
      await this.outputSink.applyToContext(this.ctx);
    }

    this.isPlaying = true;
    this.syncState(state);
  }

  /**
   * Stop and cleanly tear down the audio graph.
   */
  async stop() {
    if (!this.isPlaying) return;
    if (this.outputSink) this.outputSink.stopMirror();
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.ctx) {
      await this.ctx.close();
      this.ctx = null;
    }
    this.gainNode = null;
    this.lowpassNode = null;
    this.eqNodes = [];
    this.analyserNode = null;
    this.isPlaying = false;
  }

  /**
   * Push current synth state to the AudioWorklet, Gain, EQ, and Analyser nodes.
   * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
   */
  syncState(state) {
    if (!this.isPlaying || !this.ctx) return;

    const { R, r, d } = getBaseParams(state);
    const thetaPerSec =
      state.speed_mode === 'musical'
        ? musicalToThetaPerSec(state.note, state.octave, state.h_lock).thetaPerSec
        : state.speed_hz;

    if (this.workletNode) {
      this.workletNode.port.postMessage({
        R,
        r,
        d,
        thetaPerSec,
        lfoREnable: state.lfo_R_enable,
        lforEnable: state.lfo_r_enable,
        lfodEnable: state.lfo_d_enable,
        lfoWave: WAVE_TO_INDEX[state.lfo_wave] ?? 0,
        lfoRate: state.lfo_rate,
        lfoDepth: state.lfo_depth,
        lfoOffset: state.lfo_offset,
        lfoDuty: state.lfo_duty,
        lfoBpm: state.lfo_bpm,
        lfoDrive: state.lfo_drive,
        lfoSmooth: state.lfo_smooth,
        invertX: state.invertX,
        invertY: state.invertY,
        swapXY: state.swapXY,
      });
    }

    if (this.gainNode) {
      const tau = Math.max(0.05, state.gainTauSec ?? 1.5);
      this.gainNode.gain.setTargetAtTime(state.volume, this.ctx.currentTime, tau * 0.35);
    }

    for (let i = 0; i < this.eqNodes.length; i++) {
      this.eqNodes[i].gain.setTargetAtTime(state.eq[i] ?? 0, this.ctx.currentTime, 0.01);
    }

    if (this.analyserNode) {
      if (this.analyserNode.fftSize !== state.fftSize) {
        this.analyserNode.fftSize = state.fftSize;
      }
      this.analyserNode.smoothingTimeConstant = state.spectrumSmoothing;
    }
  }

  /**
   * @returns {AnalyserNode | null}
   */
  getAnalyser() {
    return this.analyserNode;
  }

  /**
   * @returns {number}
   */
  getSampleRate() {
    return this.ctx ? this.ctx.sampleRate : 44100;
  }
}
