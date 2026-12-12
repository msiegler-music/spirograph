/**
 * Logarithmic Spectrum Analyzer overlay with transparent background,
 * log-scale frequency grid lines, and automatic harmonic peak labels (F1, F2, ...).
 */

const GRID_FREQS = [
  { hz: 100, label: '100' },
  { hz: 200, label: '200' },
  { hz: 500, label: '500' },
  { hz: 1000, label: '1k' },
  { hz: 2000, label: '2k' },
  { hz: 5000, label: '5k' },
  { hz: 10000, label: '10k' },
  { hz: 20000, label: '20k' },
];

const MIN_LOG_FREQ = 20;

export class SpectrumRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire 2D context for spectrum canvas');
    this.ctx = ctx;

    /** @type {Uint8Array} */
    this.freqData = new Uint8Array(2048);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width || window.innerWidth));
    const h = Math.max(120, Math.floor(rect.height || 200));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /**
   * Convert frequency (Hz) to horizontal pixel position on a log scale.
   * @param {number} freq
   * @param {number} maxFreq
   * @param {number} width
   */
  freqToX(freq, maxFreq, width) {
    const clampedMax = Math.max(MIN_LOG_FREQ + 1, maxFreq);
    if (freq <= MIN_LOG_FREQ) return 0;
    const logMin = Math.log10(MIN_LOG_FREQ);
    const logMax = Math.log10(clampedMax);
    const norm = (Math.log10(freq) - logMin) / (logMax - logMin);
    return norm * width;
  }

  /**
   * Render spectrum overlay frame.
   * @param {AnalyserNode | null} analyser
   * @param {number} sampleRate
   * @param {ReturnType<import('../state/synthState.js').createInitialState>} state
   * @param {number} thetaPerSec
   */
  render(analyser, sampleRate, state, thetaPerSec) {
    if (!state.spectrumVisible) return;

    this.resize();
    const ctx = this.ctx;
    const width = this.canvas.width;
    const height = this.canvas.height;
    const maxFreq = Math.max(500, Math.min(22050, state.freqZoom));
    const ampZoom = Math.max(1, state.ampZoom);

    // Clear transparently so hypotrochoid stays visible behind it
    ctx.clearRect(0, 0, width, height);

    // Draw subtle bottom translucent strip
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(0, 0, width, height);

    // 1. Log-scale frequency grid lines
    ctx.font = '11px monospace';
    ctx.textAlign = 'center';
    for (let i = 0; i < GRID_FREQS.length; i++) {
      const g = GRID_FREQS[i];
      if (g.hz > maxFreq) continue;
      const x = this.freqToX(g.hz, maxFreq, width);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height - 18);
      ctx.stroke();

      ctx.fillStyle = 'rgba(200, 220, 210, 0.8)';
      ctx.fillText(g.label, x, height - 5);
    }

    // 2. Harmonic markers (F1, F2, ...) based on thetaPerSec
    if (thetaPerSec >= 10) {
      ctx.font = '10px monospace';
      ctx.textAlign = 'center';
      for (let h = 1; h <= 12; h++) {
        const harmonicFreq = thetaPerSec * h;
        if (harmonicFreq < MIN_LOG_FREQ) continue;
        if (harmonicFreq > maxFreq) break;
        const x = this.freqToX(harmonicFreq, maxFreq, width);
        ctx.strokeStyle = 'rgba(56, 255, 122, 0.28)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, 14);
        ctx.lineTo(x, height - 18);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#38ff7a';
        ctx.fillText(`F${h}`, x, 12);
      }
    }

    // 3. FFT Spectrum curve
    if (!analyser) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.textAlign = 'center';
      ctx.font = '12px monospace';
      ctx.fillText('Start Audio to view live FFT spectrum', width / 2, height / 2);
      return;
    }

    const binCount = analyser.frequencyBinCount;
    if (this.freqData.length !== binCount) {
      this.freqData = new Uint8Array(binCount);
    }
    analyser.getByteFrequencyData(this.freqData);

    const nyquist = sampleRate / 2;
    const plotHeight = height - 22;

    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;

    for (let i = 1; i < binCount; i++) {
      const freq = (i / binCount) * nyquist;
      if (freq < MIN_LOG_FREQ) continue;
      if (freq > maxFreq) break;

      const x = this.freqToX(freq, maxFreq, width);
      const mag = Math.min(1, (this.freqData[i] / 255) * ampZoom);
      const y = plotHeight - mag * (plotHeight - 16);

      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
}
