/**
 * Zero-Allocation WebGL Beam-Velocity Phosphor & RGB Laser Preview Renderer.
 *
 * Purely visual (screen-only; never touches DC-coupled L/R laser output).
 * Computes instantaneous beam velocity between consecutive (x, y) samples so
 * slow-moving segments glow white-hot while fast whips dim like real CRT
 * phosphor / galvo laser projection, with smooth persistence trails.
 */

const VERT_FADE = `
  attribute vec2 aPos;
  void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FRAG_FADE = `
  precision mediump float;
  uniform float uAlpha;
  void main() {
    gl_FragColor = vec4(0.0, 0.0, 0.0, uAlpha);
  }
`;

const VERT_BEAM = `
  attribute vec2 aPos;
  attribute float aHeat;
  attribute float aPhase;
  uniform float uAspect;
  varying float vHeat;
  varying float vPhase;
  void main() {
    vec2 p = aPos;
    if (uAspect > 1.0) p.x /= uAspect;
    else p.y *= uAspect;
    gl_Position = vec4(p * 0.86, 0.0, 1.0);
    vHeat = aHeat;
    vPhase = aPhase;
  }
`;

const FRAG_BEAM = `
  precision mediump float;
  uniform int uPalette;
  uniform float uTime;
  uniform float uBloom;
  varying float vHeat;
  varying float vPhase;

  vec3 paletteColor(int pal, float t) {
    if (pal == 1) {
      // Cyber Cyan / Magenta
      vec3 c1 = vec3(0.10, 0.95, 1.00);
      vec3 c2 = vec3(1.00, 0.18, 0.72);
      return mix(c1, c2, 0.5 + 0.5 * sin(t * 6.28318 + uTime * 1.4));
    }
    if (pal == 2) {
      // RGB Laser Prism
      return 0.55 + 0.45 * cos(6.28318 * (t + uTime * 0.25 + vec3(0.0, 0.33, 0.67)));
    }
    if (pal == 3) {
      // Solar Amber / Gold
      vec3 c1 = vec3(1.00, 0.42, 0.08);
      vec3 c2 = vec3(1.00, 0.88, 0.30);
      return mix(c1, c2, 0.5 + 0.5 * sin(t * 6.28318 + uTime));
    }
    // 0: Classic CRT Emerald
    return vec3(0.22, 1.00, 0.48);
  }

  void main() {
    vec3 base = paletteColor(uPalette, vPhase);
    float core = clamp(vHeat, 0.25, 1.0);
    vec3 col = mix(base * 0.65, vec3(0.95, 1.0, 0.97), pow(core, 2.2) * (0.55 + 0.35 * uBloom));
    float alpha = clamp(0.45 + core * 0.55, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

const PALETTE_INDEX = {
  emerald: 0,
  cyber: 1,
  rgb: 2,
  amber: 3,
};

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export class LaserWebGLRenderer {
  constructor(canvas, maxPoints = 1024) {
    this.canvas = canvas;
    this.maxPoints = maxPoints;
    this.gl = null;
    this.ready = false;

    try {
      const gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: true,
        preserveDrawingBuffer: true,
      });
      if (!gl) return;

      const fadeProg = linkProgram(gl, VERT_FADE, FRAG_FADE);
      const beamProg = linkProgram(gl, VERT_BEAM, FRAG_BEAM);
      if (!fadeProg || !beamProg) return;

      this.gl = gl;
      this.fadeProg = fadeProg;
      this.beamProg = beamProg;

      this.fadePosLoc = gl.getAttribLocation(fadeProg, 'aPos');
      this.fadeAlphaLoc = gl.getUniformLocation(fadeProg, 'uAlpha');

      this.beamPosLoc = gl.getAttribLocation(beamProg, 'aPos');
      this.beamHeatLoc = gl.getAttribLocation(beamProg, 'aHeat');
      this.beamPhaseLoc = gl.getAttribLocation(beamProg, 'aPhase');
      this.beamAspectLoc = gl.getUniformLocation(beamProg, 'uAspect');
      this.beamPaletteLoc = gl.getUniformLocation(beamProg, 'uPalette');
      this.beamTimeLoc = gl.getUniformLocation(beamProg, 'uTime');
      this.beamBloomLoc = gl.getUniformLocation(beamProg, 'uBloom');

      // Full-screen quad for phosphor decay
      this.fadeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.fadeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

      // Interleaved vertex buffer: [x, y, heat, phase] * maxPoints (zero allocation per frame)
      this.vertexData = new Float32Array(maxPoints * 4);
      this.beamBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.beamBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.vertexData.byteLength, gl.DYNAMIC_DRAW);

      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  resize(w, h) {
    if (!this.ready || !this.gl) return;
    this.gl.viewport(0, 0, w, h);
    this.gl.clearColor(0, 0, 0, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  render(xs, ys, count, { fadeAlpha, palette = 'emerald', bloom = true, timeSec = 0 }) {
    if (!this.ready || !this.gl) return;
    const gl = this.gl;
    const n = Math.min(count, this.maxPoints);
    if (n < 2) return;

    // 1. Persistence fade quad
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.fadeProg);
    if (this.beamHeatLoc >= 0) gl.disableVertexAttribArray(this.beamHeatLoc);
    if (this.beamPhaseLoc >= 0) gl.disableVertexAttribArray(this.beamPhaseLoc);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fadeBuf);
    gl.enableVertexAttribArray(this.fadePosLoc);
    gl.vertexAttribPointer(this.fadePosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(this.fadeAlphaLoc, fadeAlpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Pack [x, y, velocity-heat, phase] into pre-allocated Float32Array
    const v = this.vertexData;
    const invN = 1.0 / (n - 1);
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const y = -ys[i]; // match 2D canvas Y-down vs WebGL Y-up
      let heat = 0.85;
      if (i > 0) {
        const dx = x - xs[i - 1];
        const dy = ys[i] - ys[i - 1];
        const dist = Math.sqrt(dx * dx + dy * dy);
        // Slower beam -> hotter phosphor; faster whip -> dimmer
        heat = 1.0 / (1.0 + dist * 22.0);
      }
      const off = i * 4;
      v[off] = x;
      v[off + 1] = y;
      v[off + 2] = heat;
      v[off + 3] = i * invN;
    }

    // 3. Draw additive beam
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(this.beamProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.beamBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, v.subarray(0, n * 4));

    const stride = 16;
    gl.enableVertexAttribArray(this.beamPosLoc);
    gl.vertexAttribPointer(this.beamPosLoc, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.beamHeatLoc);
    gl.vertexAttribPointer(this.beamHeatLoc, 1, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(this.beamPhaseLoc);
    gl.vertexAttribPointer(this.beamPhaseLoc, 1, gl.FLOAT, false, stride, 12);

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    gl.uniform1f(this.beamAspectLoc, aspect);
    gl.uniform1i(this.beamPaletteLoc, PALETTE_INDEX[palette] ?? 0);
    gl.uniform1f(this.beamTimeLoc, timeSec);
    gl.uniform1f(this.beamBloomLoc, bloom ? 1.0 : 0.0);

    gl.drawArrays(gl.LINE_STRIP, 0, n);
  }
}
