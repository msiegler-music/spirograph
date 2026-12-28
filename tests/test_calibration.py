"""Unit tests for the Calibration & X-Y Galvo Explainer Lab (Logo Turtle compiler, Etch ribbon, diagnostics)."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JSC_PATH = Path("/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc")


class TestCalibrationLab(unittest.TestCase):
    def test_js_syntax_across_calibration_modules(self) -> None:
        node_bin = shutil.which("node")
        if not node_bin and not JSC_PATH.exists():
            self.skipTest("Neither node nor WebKit jsc available")

        modules = [
            "src/dsp/logoTurtle.js",
            "src/dsp/musicAnalyzer.js",
            "src/audio/calibration.worklet.js",
            "src/calibrationMain.js",
            "src/audio/live.worklet.js",
            "src/liveMain.js",
            "src/ui/sharedPolarity.js",
            "src/ui/suiteCommon.js",
            "src/ui/controls.js",
        ]
        for rel in modules:
            txt = (ROOT / rel).read_text(encoding="utf-8")
            # Strip ES module import/export wrappers to verify clean JS compilation
            cleaned_lines = []
            skip_import = False
            for line in txt.splitlines():
                stripped = line.lstrip()
                if stripped.startswith("import "):
                    if "from " not in stripped:
                        skip_import = True
                    continue
                if skip_import:
                    if "from " in stripped:
                        skip_import = False
                    continue
                cleaned_lines.append(line)
            cleaned = (
                "\n".join(cleaned_lines)
                .replace("export const ", "const ")
                .replace("export function ", "function ")
                .replace("export class ", "class ")
                .replace("import.meta.url", "'file:///module.js'")
            )
            with tempfile.NamedTemporaryFile("w", suffix=".js", delete=True) as fh:
                fh.write(f"new Function({cleaned!r});\n")
                fh.flush()
                cmd = [node_bin, fh.name] if node_bin else [str(JSC_PATH), fh.name]
                proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
                self.assertEqual(proc.returncode, 0, f"Syntax check failed for {rel}: {proc.stderr} {proc.stdout}")

    def test_logo_turtle_compiler_etch_ribbon_and_diagnostics(self) -> None:
        node_bin = shutil.which("node")
        if not node_bin and not JSC_PATH.exists():
            self.skipTest("Neither node nor WebKit jsc available")

        src = (ROOT / "src/dsp/logoTurtle.js").read_text(encoding="utf-8")
        cleaned = src.replace("export const ", "const ").replace("export function ", "function ")

        harness = f"""
{cleaned}

function assert(cond, msg) {{
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}}

// 1. Verify all 6 built-in Turtle recipes compile cleanly and stay within galvo bounds [-0.95, 0.95]
for (const key of Object.keys(TURTLE_RECIPES)) {{
  const rec = TURTLE_RECIPES[key];
  const out = compileTurtleProgram(rec.code, {{ targetSamples: 360 }});
  assert(out.ok === true, 'Recipe ' + key + ' failed: ' + out.error);
  assert(out.x.length === 360 && out.y.length === 360, 'Expected 360 resampled points for ' + key);
  for (let i = 0; i < out.x.length; i++) {{
    assert(Math.abs(out.x[i]) <= 0.95 && Math.abs(out.y[i]) <= 0.95, 'Out of bounds on ' + key);
  }}
}}

// 2. Square should close cleanly and report sharp corners
const sq = compileTurtleProgram('REPEAT 4 [ FD 100 RT 90 ]', {{ targetSamples: 240 }});
assert(sq.ok && sq.isClosed === true, 'Square should close back to start');
assert(sq.sharpCorners === 3, 'Expected 3 internal sharp corners on 5-vertex square, got ' + sq.sharpCorners);

// 3. Syntax errors are caught cleanly without throwing uncaught exceptions
const bad = compileTurtleProgram('REPEAT 4 [ FD 50');
assert(bad.ok === false && bad.error.indexOf(']') >= 0, 'Expected missing bracket error');

// 4. Etch-a-Sketch ribbon retraces open trails with zero flyback jump
const rib = buildEtchRibbon([{{ x: -0.6, y: 0.0 }}, {{ x: 0.0, y: -0.5 }}, {{ x: 0.6, y: 0.0 }}], 200);
const wrapJump = Math.hypot(rib.x[0] - rib.x[199], rib.y[0] - rib.y[199]);
assert(wrapJump < 0.05, 'Etch ribbon wrap jump too large: ' + wrapJump);

// 5. All 4 hardware alignment diagnostic patterns generate smooth bounded buffers
for (const kind of ['ilda', 'x_axis', 'y_axis', 'corners']) {{
  const pat = generateDiagnosticPattern(kind);
  assert(pat.x.length >= 360 && pat.arcLength > 1.0, 'Invalid diagnostic pattern: ' + kind);
}}

if (typeof print === 'function') print('CALIBRATION_TESTS_OK'); else console.log('CALIBRATION_TESTS_OK');
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=True) as fh:
            fh.write(harness)
            fh.flush()
            cmd = [node_bin, fh.name] if node_bin else [str(JSC_PATH), fh.name]
            proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
            self.assertEqual(proc.returncode, 0, f"Turtle test failed: {proc.stderr} {proc.stdout}")
            self.assertIn("CALIBRATION_TESTS_OK", proc.stdout)

    def test_music_analyzer_120bpm_lock_and_hvac_rejection(self) -> None:
        node_bin = shutil.which("node")
        if not node_bin and not JSC_PATH.exists():
            self.skipTest("Neither node nor WebKit jsc available")

        src = (ROOT / "src/dsp/musicAnalyzer.js").read_text(encoding="utf-8")
        cleaned = src.replace("export const ", "const ").replace("export class ", "class ")

        harness = f"""
{cleaned}

function assert(cond, msg) {{
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}}

const ma = new MusicAnalyzer(48000, 1024);
const bins = new Float32Array(512);
const dt = 1 / 60;

// 1. Calibrate on steady HVAC room noise (-55 dB flat): must NOT trigger kicks or beats!
ma.beginRoomCalibration();
for (let f = 0; f < 45; f++) {{
  bins.fill(-55);
  ma.processFrame(bins, f * dt * 1000, dt, {{ noiseGate: 0.05, beatThresh: 1.55 }});
}}
ma.finishRoomCalibration();
for (let f = 45; f < 90; f++) {{
  bins.fill(-55);
  ma.processFrame(bins, f * dt * 1000, dt, {{ noiseGate: 0.05, beatThresh: 1.55 }});
  assert(ma.out.kick < 0.05, 'HVAC noise falsely triggered kick!');
}}

// 2. Feed a clean 120 BPM kick pulse train (1 kick every 30 frames = 0.50s) for 4.5 seconds
let kickHits = 0;
for (let f = 0; f < 270; f++) {{
  bins.fill(-82);
  const inBeat = (f % 30) < 3;
  if (inBeat) {{
    bins[1] = -14;
    bins[2] = -12;
    bins[3] = -18;
  }}
  ma.processFrame(bins, (90 + f) * dt * 1000, dt, {{ noiseGate: 0.04, beatThresh: 1.45 }});
  if (ma.out.kick > 0.95) kickHits++;
}}

assert(kickHits >= 7, 'Expected >=7 kick hits in 4.5s at 120 BPM, got ' + kickHits);
assert(Math.abs(ma.out.bpm - 120) <= 5, 'Expected BPM lock near 120, got ' + ma.out.bpm);
assert(ma.out.lockPct >= 40, 'Expected lock confidence >=40%, got ' + ma.out.lockPct + '%');
if (typeof print === 'function') print('MIR_120BPM_OK bpm=' + ma.out.bpm + ' lock=' + ma.out.lockPct + '% kicks=' + kickHits);
else console.log('MIR_120BPM_OK bpm=' + ma.out.bpm + ' lock=' + ma.out.lockPct + '% kicks=' + kickHits);
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=True) as fh:
            fh.write(harness)
            fh.flush()
            cmd = [node_bin, fh.name] if node_bin else [str(JSC_PATH), fh.name]
            proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
            self.assertEqual(proc.returncode, 0, f"MIR test failed: {proc.stderr} {proc.stdout}")
            self.assertIn("MIR_120BPM_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
