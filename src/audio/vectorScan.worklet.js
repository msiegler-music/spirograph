/**
 * Zero-Allocation Vector Frame X-Y Laser Scanner AudioWorkletProcessor.
 *
 * Continuously scans the latest 3D wireframe vertex polyline (xs, ys, count)
 * at `scanHz` (default 38Hz) with cosine-eased segment interpolation,
 * critically-damped 2nd-order Galvo LPF, and Euclidean slew-rate limiting.
 */

class VectorScanProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.maxVerts = 1024;
    this.xs = new Float32Array(this.maxVerts);
    this.ys = new Float32Array(this.maxVerts);
    this.vertCount = 4;
    this.xs[0] = -0.3; this.ys[0] = -0.3;
    this.xs[1] = 0.3;  this.ys[1] = -0.3;
    this.xs[2] = 0.3;  this.ys[2] = 0.3;
    this.xs[3] = -0.3; this.ys[3] = 0.3;

    this.phase = 0.0;
    this.scanHz = 38;
    this.gain = 0.80;
    this.curGain = 0.0;
    this.galvoCutoff = 1400;
    this.curCutoff = 1400;
    this.slewLimit = 0.022;
    this.invertX = 1;
    this.invertY = 1;
    this.swapXY = false;

    this.curX = 0.0;
    this.curY = 0.0;
    this.velX = 0.0;
    this.velY = 0.0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'frame' && msg.xs && msg.ys && msg.count >= 2) {
        const n = Math.min(this.maxVerts, msg.count | 0);
        for (let i = 0; i < n; i++) {
          this.xs[i] = msg.xs[i];
          this.ys[i] = msg.ys[i];
        }
        this.vertCount = n;
      } else if (msg.type === 'params') {
        if (msg.scanHz !== undefined) this.scanHz = Math.max(15, Math.min(90, msg.scanHz));
        if (msg.gain !== undefined) this.gain = msg.gain;
        if (msg.galvoCutoff !== undefined) this.galvoCutoff = Math.max(150, Math.min(6400, msg.galvoCutoff));
        if (msg.slewLimit !== undefined) this.slewLimit = Math.max(0.002, msg.slewLimit);
        if (msg.invertX !== undefined) this.invertX = msg.invertX ? -1 : 1;
        if (msg.invertY !== undefined) this.invertY = msg.invertY ? -1 : 1;
        if (msg.swapXY !== undefined) this.swapXY = Boolean(msg.swapXY);
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length < 2) return true;

    const outL = output[0];
    const outR = output[1];
    const frames = outL.length;
    const dt = 1 / sampleRate;
    const twoPi = 6.283185307179586;

    const xs = this.xs;
    const ys = this.ys;
    const n = this.vertCount;
    const segs = n > 1 ? n - 1 : 1;
    const phaseStep = this.scanHz * dt;
    const gainAlpha = 1 - Math.exp(-dt / 0.25);
    const cutAlpha = 1 - Math.exp(-dt / 0.05);
    const slew = this.slewLimit;
    const slewSq = slew * slew;
    const invX = this.invertX;
    const invY = this.invertY;
    const swapXY = this.swapXY;

    let phase = this.phase;
    let curGain = this.curGain;
    let curCutoff = this.curCutoff;
    let curX = this.curX;
    let curY = this.curY;
    let velX = this.velX;
    let velY = this.velY;

    for (let i = 0; i < frames; i++) {
      curGain += gainAlpha * (this.gain - curGain);
      curCutoff += cutAlpha * (this.galvoCutoff - curCutoff);

      phase += phaseStep;
      if (phase >= 1.0) phase -= 1.0;

      const fIdx = phase * segs;
      const idx = fIdx | 0;
      const lin = fIdx - idx;
      const ease = 0.5 - 0.5 * Math.cos(lin * 3.141592653589793);
      const nextIdx = idx + 1 < n ? idx + 1 : 0;

      const rx = xs[idx] + (xs[nextIdx] - xs[idx]) * ease;
      const ry = ys[idx] + (ys[nextIdx] - ys[idx]) * ease;

      let gx = rx * curGain * invX;
      let gy = ry * curGain * invY;
      if (swapXY) {
        const tmp = gx;
        gx = gy;
        gy = tmp;
      }
      if (gx > 1.0) gx = 1.0; else if (gx < -1.0) gx = -1.0;
      if (gy > 1.0) gy = 1.0; else if (gy < -1.0) gy = -1.0;

      // Unconditionally stable 2-pole critically-damped exponential LPF (zero ringing up to 6400Hz+)
      const lpA = 1.0 - Math.exp(-twoPi * curCutoff * dt);
      velX += lpA * (gx - velX);
      velY += lpA * (gy - velY);
      let stepX = lpA * (velX - curX);
      let stepY = lpA * (velY - curY);

      const stepSq = stepX * stepX + stepY * stepY;
      if (stepSq > slewSq) {
        const sc = slew / Math.sqrt(stepSq);
        stepX *= sc;
        stepY *= sc;
      }
      curX += stepX;
      curY += stepY;

      outL[i] = curX;
      outR[i] = curY;
    }

    this.phase = phase;
    this.curGain = curGain;
    this.curCutoff = curCutoff;
    this.curX = curX;
    this.curY = curY;
    this.velX = velX;
    this.velY = velY;

    return true;
  }
}

registerProcessor('vector-scan-processor', VectorScanProcessor);
