/**
 * Logo / Turtle Graphics Vector Compiler, Etch-a-Sketch Ribbon Builder,
 * and Guided X-Y Laser Galvo Diagnostic Patterns.
 *
 * Coordinate convention (matches HTML5 Canvas & DC-coupled scope renderers across the suite):
 *  - X in [-1, +1]: -1 = Left,  +1 = Right
 *  - Y in [-1, +1]: -1 = Top,   +1 = Bottom
 *  - Logo Turtle Heading: 0 deg = UP (0, -1), 90 deg = RIGHT (+1, 0), 180 deg = DOWN (0, +1)
 *  - 100 Turtle units = 0.80 normalized laser scale (auto-fitted if drawing exceeds bounds).
 */

export const TURTLE_RECIPES = {
  star5: {
    name: '5-Point Star',
    code: 'REPEAT 5 [\n  FD 135\n  RT 144\n]',
    lesson: '5 sharp 144° corners — listen to the 5 harmonic snaps per cycle, then raise Corner Dwell!',
  },
  square: {
    name: 'Crisp Square',
    code: 'REPEAT 4 [\n  FD 110\n  RT 90\n]',
    lesson: '4 right-angle turns: X mirror brakes to 0 while Y mirror accelerates. Tune Galvo LPF & Dwell!',
  },
  flower: {
    name: 'Smooth Arc Flower',
    code: 'REPEAT 8 [\n  ARC 180 38\n  RT 135\n]',
    lesson: 'Constant-curvature arcs keep mirror acceleration gentle — notice how much quieter the galvos sound!',
  },
  polyspiral: {
    name: '12-Point Spiro Star',
    code: 'REPEAT 12 [\n  FD 130\n  RT 150\n]',
    lesson: '12 × 150° = 1800° (5 full turns) — closes into a symmetric laser mandala.',
  },
  crystal: {
    name: '6-Fold Laser Crystal',
    code: 'REPEAT 6 [\n  FD 55\n  LT 60 FD 32 BK 32\n  RT 120 FD 32 BK 32\n  LT 60 BK 55\n  RT 60\n]',
    lesson: 'Continuous out-and-back dendrite branches — zero beam jumps needed!',
  },
  house: {
    name: '1-Stroke Euler House',
    code: 'GOTO -45 45\nSETH 0\nFD 75\nRT 45 FD 53\nRT 90 FD 53\nRT 45 FD 75\nRT 90 FD 75\nRT 135 FD 106\nLT 135 FD 75\nLT 135 FD 106',
    lesson: 'Eulerian path puzzle: draws the entire house + X roof & cross in one unbroken laser line!',
  },
};

/**
 * Resample a 2D polyline `pts` (`Array<[number, number]>`) at uniform arc-length intervals.
 * If `retraceIfOpen` is true and the path does not close on itself, smoothly walks back
 * (either linearly or reversing along the polyline) so a 2-channel unblanked galvo never slams.
 *
 * @param {Array<[number, number]>} pts
 * @param {number} [targetCount=480]
 * @param {{ retraceReverse?: boolean }} [opts]
 * @returns {{ x: Float32Array, y: Float32Array, isClosed: boolean, arcLength: number, sharpCorners: number }}
 */
export function resampleVectorPath(pts, targetCount = 480, opts = {}) {
  if (!pts || pts.length === 0) {
    return {
      x: new Float32Array(targetCount),
      y: new Float32Array(targetCount),
      isClosed: true,
      arcLength: 0,
      sharpCorners: 0,
    };
  }
  if (pts.length === 1) {
    const xs = new Float32Array(targetCount).fill(pts[0][0]);
    const ys = new Float32Array(targetCount).fill(pts[0][1]);
    return { x: xs, y: ys, isClosed: true, arcLength: 0, sharpCorners: 0 };
  }

  // Count sharp corners (> 42 deg turn) on original vertices
  let sharpCorners = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const dx1 = pts[i][0] - pts[i - 1][0];
    const dy1 = pts[i][1] - pts[i - 1][1];
    const dx2 = pts[i + 1][0] - pts[i][0];
    const dy2 = pts[i + 1][1] - pts[i][1];
    const m1 = Math.hypot(dx1, dy1);
    const m2 = Math.hypot(dx2, dy2);
    if (m1 > 1e-4 && m2 > 1e-4) {
      const cosA = (dx1 * dx2 + dy1 * dy2) / (m1 * m2);
      if (cosA < 0.74) sharpCorners++;
    }
  }

  const endDist = Math.hypot(
    pts[pts.length - 1][0] - pts[0][0],
    pts[pts.length - 1][1] - pts[0][1]
  );
  const isClosed = endDist < 0.035;

  /** @type {Array<[number, number]>} */
  const work = pts.slice();
  if (!isClosed) {
    if (opts.retraceReverse) {
      // Walk backward along exact etched trail (zero flyback crossing line!)
      for (let i = pts.length - 2; i >= 0; i--) {
        work.push(pts[i]);
      }
    } else {
      // Close smoothly back to origin vertex along uniform resampling
      work.push([pts[0][0], pts[0][1]]);
    }
  }

  const cumLen = new Float64Array(work.length);
  let totalLen = 0;
  for (let i = 1; i < work.length; i++) {
    const d = Math.hypot(work[i][0] - work[i - 1][0], work[i][1] - work[i - 1][1]);
    totalLen += d;
    cumLen[i] = totalLen;
  }

  const xs = new Float32Array(targetCount);
  const ys = new Float32Array(targetCount);
  if (totalLen < 1e-6) {
    xs.fill(work[0][0]);
    ys.fill(work[0][1]);
    return { x: xs, y: ys, isClosed: true, arcLength: 0, sharpCorners };
  }

  let segIdx = 0;
  for (let s = 0; s < targetCount; s++) {
    const targetD = (s / targetCount) * totalLen;
    while (segIdx < work.length - 2 && cumLen[segIdx + 1] < targetD) {
      segIdx++;
    }
    const d0 = cumLen[segIdx];
    const d1 = cumLen[segIdx + 1];
    const span = d1 - d0;
    const t = span > 1e-8 ? (targetD - d0) / span : 0;
    xs[s] = work[segIdx][0] + (work[segIdx + 1][0] - work[segIdx][0]) * t;
    ys[s] = work[segIdx][1] + (work[segIdx + 1][1] - work[segIdx][1]) * t;
  }

  return { x: xs, y: ys, isClosed, arcLength: totalLen, sharpCorners };
}

/**
 * Tokenize Logo / Turtle source text into uppercase command words, numbers, and '[' / ']'.
 * @param {string} src
 * @returns {string[]}
 */
export function tokenizeLogo(src) {
  const lines = String(src || '').split(/\r?\n/);
  const cleaned = lines
    .map((line) => line.replace(/[;#].*$/, ''))
    .join(' ')
    .replace(/\[/g, ' [ ')
    .replace(/\]/g, ' ] ');
  return cleaned
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0)
    .map((tok) => tok.toUpperCase());
}

/**
 * Parse token stream into an AST supporting arbitrarily nested `REPEAT n [ ... ]`.
 * @param {string[]} tokens
 */
function parseLogoAst(tokens) {
  let pos = 0;

  function readNum(cmdName) {
    if (pos >= tokens.length) {
      throw new Error(`${cmdName} expects a number`);
    }
    const v = Number(tokens[pos++]);
    if (!Number.isFinite(v)) {
      throw new Error(`${cmdName} got "${tokens[pos - 1]}" instead of a number`);
    }
    return v;
  }

  function parseBlock(stopOnBracket) {
    const nodes = [];
    while (pos < tokens.length) {
      const tok = tokens[pos++];
      if (tok === ']') {
        if (stopOnBracket) return nodes;
        throw new Error('Unexpected "]" without matching "["');
      }
      if (tok === '[') {
        throw new Error('Unexpected "[" (use REPEAT n [ ... ])');
      }
      if (tok === 'FD' || tok === 'FORWARD') {
        nodes.push({ op: 'FD', val: readNum(tok) });
      } else if (tok === 'BK' || tok === 'BACK') {
        nodes.push({ op: 'FD', val: -readNum(tok) });
      } else if (tok === 'RT' || tok === 'RIGHT') {
        nodes.push({ op: 'TURN', val: readNum(tok) });
      } else if (tok === 'LT' || tok === 'LEFT') {
        nodes.push({ op: 'TURN', val: -readNum(tok) });
      } else if (tok === 'SETH' || tok === 'SETHEADING') {
        nodes.push({ op: 'SETH', val: readNum(tok) });
      } else if (tok === 'GOTO' || tok === 'SETXY') {
        const x = readNum(tok);
        const y = readNum(tok);
        nodes.push({ op: 'GOTO', x, y });
      } else if (tok === 'ARC') {
        const deg = readNum(tok);
        const rad = readNum(tok);
        nodes.push({ op: 'ARC', deg, rad });
      } else if (tok === 'HOME') {
        nodes.push({ op: 'HOME' });
      } else if (tok === 'REPEAT') {
        const count = Math.max(0, Math.min(360, Math.round(readNum('REPEAT'))));
        if (tokens[pos] !== '[') {
          throw new Error('REPEAT expects "[" after repeat count');
        }
        pos++; // consume '['
        const body = parseBlock(true);
        nodes.push({ op: 'REPEAT', count, body });
      } else {
        throw new Error(`Unknown Logo command "${tok}"`);
      }
    }
    if (stopOnBracket) {
      throw new Error('Missing closing "]" on REPEAT block');
    }
    return nodes;
  }

  return parseBlock(false);
}

/**
 * Compile a Logo / Turtle script into normalized X-Y galvo path buffers (`[-0.84, +0.84]`).
 *
 * @param {string} source
 * @param {{ targetSamples?: number, maxOps?: number, autoCenter?: boolean }} [opts]
 */
export function compileTurtleProgram(source, opts = {}) {
  const targetSamples = opts.targetSamples || 480;
  const maxOps = opts.maxOps || 2400;
  const autoCenter = opts.autoCenter !== false;

  const tokens = tokenizeLogo(source);
  if (tokens.length === 0) {
    return {
      ok: true,
      x: new Float32Array(targetSamples),
      y: new Float32Array(targetSamples),
      vertices: [[0, 0]],
      sharpCorners: 0,
      isClosed: true,
      opCount: 0,
      error: null,
    };
  }

  let ast;
  try {
    ast = parseLogoAst(tokens);
  } catch (err) {
    return {
      ok: false,
      x: new Float32Array(targetSamples),
      y: new Float32Array(targetSamples),
      vertices: [[0, 0]],
      sharpCorners: 0,
      isClosed: true,
      opCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  // Execute AST in Turtle coordinates (100 units = 0.80 normalized radius, heading 0 = UP)
  let tx = 0;
  let ty = 0;
  let headingDeg = 0;
  let ops = 0;
  /** @type {Array<[number, number]>} */
  const rawPts = [[0, 0]];

  function execNodes(nodes) {
    for (let i = 0; i < nodes.length; i++) {
      if (ops > maxOps) return;
      const n = nodes[i];
      if (n.op === 'FD') {
        ops++;
        const rad = (headingDeg * Math.PI) / 180;
        tx += Math.sin(rad) * n.val;
        ty -= Math.cos(rad) * n.val;
        rawPts.push([tx, ty]);
      } else if (n.op === 'TURN') {
        ops++;
        headingDeg = (headingDeg + n.val) % 360;
      } else if (n.op === 'SETH') {
        ops++;
        headingDeg = n.val % 360;
      } else if (n.op === 'HOME') {
        ops++;
        tx = 0;
        ty = 0;
        headingDeg = 0;
        rawPts.push([0, 0]);
      } else if (n.op === 'GOTO') {
        ops++;
        tx = n.x;
        ty = -n.y; // Cartesian +Y = Up in user GOTO
        if (rawPts.length === 1 && rawPts[0][0] === 0 && rawPts[0][1] === 0) {
          rawPts[0] = [tx, ty];
        } else {
          rawPts.push([tx, ty]);
        }
      } else if (n.op === 'ARC') {
        const steps = Math.max(4, Math.min(72, Math.ceil(Math.abs(n.deg) / 6)));
        const stepDeg = n.deg / steps;
        const stepLen = (Math.abs(stepDeg) * Math.PI / 180) * Math.abs(n.rad);
        for (let s = 0; s < steps && ops <= maxOps; s++) {
          ops++;
          headingDeg += stepDeg * 0.5;
          const rad = (headingDeg * Math.PI) / 180;
          tx += Math.sin(rad) * stepLen;
          ty -= Math.cos(rad) * stepLen;
          headingDeg += stepDeg * 0.5;
          rawPts.push([tx, ty]);
        }
      } else if (n.op === 'REPEAT') {
        for (let r = 0; r < n.count && ops <= maxOps; r++) {
          execNodes(n.body);
        }
      }
    }
  }

  execNodes(ast);

  // Normalize & optionally center bounding box cleanly inside [-0.80, +0.80]
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < rawPts.length; i++) {
    const px = rawPts[i][0];
    const py = rawPts[i][1];
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  const cx = autoCenter ? 0.5 * (minX + maxX) : 0;
  const cy = autoCenter ? 0.5 * (minY + maxY) : 0;
  const span = Math.max(maxX - minX, maxY - minY);
  // 100 units = 0.80 scale, or auto-shrink if drawing exceeds +-100 units
  const scale = span > 190 ? (1.60 / span) : 0.008;

  /** @type {Array<[number, number]>} */
  const normPts = rawPts.map(([px, py]) => [
    Math.max(-0.92, Math.min(0.92, (px - cx) * scale)),
    Math.max(-0.92, Math.min(0.92, (py - cy) * scale)),
  ]);

  const resampled = resampleVectorPath(normPts, targetSamples, { retraceReverse: false });
  return {
    ok: true,
    x: resampled.x,
    y: resampled.y,
    vertices: normPts,
    sharpCorners: resampled.sharpCorners,
    isClosed: resampled.isClosed,
    opCount: ops,
    error: null,
  };
}

/**
 * Convert an Etch-a-Sketch trail of `{ x, y }` points into a retraced zero-flyback galvo ribbon.
 * @param {Array<{ x: number, y: number }>} trail
 * @param {number} [targetSamples=360]
 */
export function buildEtchRibbon(trail, targetSamples = 360) {
  if (!trail || trail.length === 0) {
    return { x: new Float32Array(targetSamples), y: new Float32Array(targetSamples) };
  }
  /** @type {Array<[number, number]>} */
  const pts = trail.map((p) => [p.x, p.y]);
  const res = resampleVectorPath(pts, targetSamples, { retraceReverse: true });
  return { x: res.x, y: res.y };
}

/**
 * Guided Hardware Orientation & Galvo Tuning Diagnostic Patterns.
 * @param {'ilda' | 'x_axis' | 'y_axis' | 'corners'} kind
 */
export function generateDiagnosticPattern(kind = 'ilda') {
  if (kind === 'x_axis') {
    // Bold Horizontal Left -> Right arrow (+X check): must point RIGHT on your wall!
    const pts = [
      [-0.78, 0.0],
      [-0.78, -0.10], [-0.78, 0.10], [-0.78, 0.0], // flat tail bar on Left
      [0.78, 0.0],
      [0.46, -0.28], [0.78, 0.0], [0.46, 0.28], [0.78, 0.0], // big arrowhead on Right
    ];
    return resampleVectorPath(pts, 360, { retraceReverse: true });
  }

  if (kind === 'y_axis') {
    // Bold Vertical Bottom -> Top arrow (Up check): must point UP on your wall!
    const pts = [
      [0.0, 0.78],
      [-0.10, 0.78], [0.10, 0.78], [0.0, 0.78], // flat tail bar at Bottom
      [0.0, -0.78],
      [-0.28, -0.46], [0.0, -0.78], [0.28, -0.46], [0.0, -0.78], // big arrowhead at Top
    ];
    return resampleVectorPath(pts, 360, { retraceReverse: true });
  }

  if (kind === 'corners') {
    // Nested squares + inscribed circle for tuning Corner Dwell, Slew Limit, and Galvo LPF
    /** @type {Array<[number, number]>} */
    const pts = [
      [0.78, -0.78], [0.78, 0.78], [-0.78, 0.78], [-0.78, -0.78], [0.78, -0.78],
      [0.48, -0.48], [0.48, 0.48], [-0.48, 0.48], [-0.48, -0.48], [0.48, -0.48],
      [0.48, 0.0],
    ];
    for (let i = 1; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      pts.push([Math.cos(a) * 0.48, Math.sin(a) * 0.48]);
    }
    pts.push([0.48, -0.48], [0.78, -0.78]);
    return resampleVectorPath(pts, 480, { retraceReverse: false });
  }

  // Default 'ilda': Full ILDA Diagnostic Grid + TOP-RIGHT Polarity Arrow
  /** @type {Array<[number, number]>} */
  const pts = [
    [0.82, -0.82], [0.82, 0.82], [-0.82, 0.82], [-0.82, -0.82], [0.82, -0.82],
    [-0.82, 0.82], [-0.82, -0.82], [0.82, 0.82], [0.0, 0.0],
    [0.82, 0.0], [-0.82, 0.0], [0.0, 0.0],
    [0.0, -0.82], [0.0, 0.82], [0.0, 0.0],
    [0.42, -0.42], [0.42, 0.42], [-0.42, 0.42], [-0.42, -0.42], [0.42, -0.42],
    [0.42, 0.0],
  ];
  for (let i = 1; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    pts.push([Math.cos(a) * 0.42, Math.sin(a) * 0.42]);
  }
  pts.push(
    [0.0, 0.0], [0.64, -0.64],
    [0.42, -0.64], [0.64, -0.64], [0.64, -0.42], [0.64, -0.64],
    [0.82, -0.82]
  );
  return resampleVectorPath(pts, 520, { retraceReverse: false });
}
