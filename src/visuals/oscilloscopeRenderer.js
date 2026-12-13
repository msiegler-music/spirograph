/**
 * Real-time centered 1:1 X-Y oscilloscope canvas renderer with dt-scaled persistence fade.
 * Zero allocations inside the inner point-drawing loop.
 */

import {
  evaluateStandardLfo,
  musicalToThetaPerSec,
  stepSpo2Envelope,
} from '../dsp/hypotrochoidMath.js';
import { getBaseParams } from '../state/synthState.js';

export class OscilloscopeRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire 2D context for oscilloscope canvas');
    this.ctx = ctx;

    this.width = 0;
    this.height = 0;
    this.scale = 1;

    this.theta = 0;
    this.lfoPhase = 0;
    this.spo2Smoothed = 0;
    this.hasLastPoint = false;
    this.lastX = 0;
    this.lastY = 0;

    // Reusable result object for modulated readouts (avoid per-frame allocations)
    this.modulated = { R: 100, r: 60, d: 80, thetaPerSec: 110 };

    this.resize();
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    // Preserve 1:1 aspect ratio so circles/hypotrochoids never stretch
    this.scale = Math.min(this.width, this.height) * 0.42;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, this.width, this.height);
    this.hasLastPoint = false;
  }

  /**
   * Render one animation frame.
   * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
   * @param {number} dt Frame delta in seconds
   * @returns {{ R: number, r: number, d: number, thetaPerSec: number }}
   */
  render(state, dt) {
    const safeDt = dt > 0 && dt < 0.25 ? dt : 1 / 60;
    const ctx = this.ctx;

    // 1. Persistence trail fade (dt-scaled alpha overlay)
    const persistenceMs = state.persistence;
    const alpha = persistenceMs > 0 ? Math.min(1, safeDt / (persistenceMs / 1000)) : 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Evaluate LFO
    let lfoVal = 0;
    if (state.lfo_wave === 'spo2') {
      this.lfoPhase = (this.lfoPhase + (state.lfo_bpm / 60) * safeDt) % 1;
      this.spo2Smoothed = stepSpo2Envelope(
        this.spo2Smoothed,
        this.lfoPhase,
        state.lfo_drive,
        state.lfo_smooth,
        safeDt
      );
      lfoVal = this.spo2Smoothed;
    } else {
      this.lfoPhase = (this.lfoPhase + state.lfo_rate * safeDt) % 1;
      lfoVal = evaluateStandardLfo(
        state.lfo_wave,
        this.lfoPhase,
        state.lfo_depth,
        state.lfo_offset,
        state.lfo_duty
      );
    }

    const base = getBaseParams(state);
    const R = state.lfo_R_enable ? base.R + lfoVal : base.R;
    const r = state.lfo_r_enable ? base.r + lfoVal : base.r;
    const d = state.lfo_d_enable ? base.d + lfoVal : base.d;

    const thetaPerSec =
      state.speed_mode === 'musical'
        ? musicalToThetaPerSec(state.note, state.octave, state.h_lock).thetaPerSec
        : state.speed_hz;

    this.modulated.R = R;
    this.modulated.r = r;
    this.modulated.d = d;
    this.modulated.thetaPerSec = thetaPerSec;

    if (r === 0) {
      return this.modulated;
    }

    // 3. Draw hypotrochoid trace centered at (width / 2, height / 2)
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const scale = this.scale;
    const diff = R - r;
    const ratio = diff / r;
    const norm = Math.abs(diff) + d || 1;
    const invNormScale = scale / norm;
    const invX = state.invertX ? -1 : 1;
    const invY = state.invertY ? -1 : 1;
    const swapXY = Boolean(state.swapXY);

    const pointsToDraw = 360;
    const totalTheta = thetaPerSec * 2 * Math.PI * safeDt;
    const step = totalTheta / pointsToDraw;
    let theta = this.theta;

    ctx.strokeStyle = '#38ff7a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();

    if (this.hasLastPoint) {
      ctx.moveTo(this.lastX, this.lastY);
    } else {
      let sx = (diff * Math.cos(theta) + d * Math.cos(theta * ratio)) * invX;
      let sy = (diff * Math.sin(theta) - d * Math.sin(theta * ratio)) * invY;
      if (swapXY) { const t = sx; sx = sy; sy = t; }
      ctx.moveTo(cx + sx * invNormScale, cy + sy * invNormScale);
    }

    let px = this.lastX;
    let py = this.lastY;

    // Zero-allocation inner point-drawing loop
    for (let i = 0; i < pointsToDraw; i++) {
      theta += step;
      let sx = (diff * Math.cos(theta) + d * Math.cos(theta * ratio)) * invX;
      let sy = (diff * Math.sin(theta) - d * Math.sin(theta * ratio)) * invY;
      if (swapXY) { const t = sx; sx = sy; sy = t; }
      px = cx + sx * invNormScale;
      py = cy + sy * invNormScale;
      ctx.lineTo(px, py);
    }

    ctx.stroke();

    this.theta = theta % (2 * Math.PI * 10000);
    this.lastX = px;
    this.lastY = py;
    this.hasLastPoint = true;

    return this.modulated;
  }
}
