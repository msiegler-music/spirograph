"""Unit tests for Hypotrochoid DSP math, LFO waveforms, WAV header/length, and codebase invariants."""

import math
import struct
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def evaluate_hypotrochoid(R: float, r: float, d: float, theta: float):
    if r == 0 or not math.isfinite(r):
        return 0.0, 0.0, 1.0
    diff = R - r
    ratio = diff / r
    x = diff * math.cos(theta) + d * math.cos(theta * ratio)
    y = diff * math.sin(theta) - d * math.sin(theta * ratio)
    norm = abs(diff) + d or 1.0
    return x, y, norm


def musical_to_theta_per_sec(note: int, octave: int, h_lock: int):
    safe_h = h_lock if h_lock > 0 else 1
    midi = 12 + octave * 12 + note
    target_freq = 440.0 * (2.0 ** ((midi - 69) / 12.0))
    return midi, target_freq, target_freq / safe_h


def evaluate_standard_lfo(wave: str, phase01: float, depth: float, offset: float, duty: float):
    p = phase01 % 1.0
    if wave == "sine":
        raw = math.sin(p * 2.0 * math.pi)
    elif wave == "square":
        threshold = max(0.0, min(1.0, duty / 100.0))
        raw = 1.0 if p < threshold else -1.0
    elif wave == "triangle":
        raw = p * 4.0 if p < 0.25 else (2.0 - p * 4.0 if p < 0.75 else p * 4.0 - 4.0)
    elif wave == "sawtooth":
        raw = 1.0 - 2.0 * p
    else:
        raw = 0.0
    return raw * depth + offset


def evaluate_spo2_target(beat_phase: float, drive: float):
    p = beat_phase % 1.0
    systolic = math.exp(-(((p - 0.14) / 0.055) ** 2))
    dicrotic = 0.42 * math.exp(-(((p - 0.36) / 0.085) ** 2))
    return min(1.0, systolic + dicrotic) * drive


def build_wav_header(duration_sec: int = 5, sample_rate: int = 44100, channels: int = 2, bits: int = 16):
    num_frames = duration_sec * sample_rate
    block_align = channels * (bits // 8)
    byte_rate = sample_rate * block_align
    data_size = num_frames * block_align
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        bits,
        b"data",
        data_size,
    )
    return header, 44 + data_size


class TestHypotrochoidMath(unittest.TestCase):
    def test_hypotrochoid_at_theta_zero(self):
        x, y, norm = evaluate_hypotrochoid(100, 60, 80, 0.0)
        self.assertAlmostEqual(x, 120.0, places=6)
        self.assertAlmostEqual(y, 0.0, places=6)
        self.assertAlmostEqual(norm, 120.0, places=6)
        self.assertAlmostEqual(x / norm, 1.0, places=6)

    def test_hypotrochoid_r_zero_safety(self):
        x, y, norm = evaluate_hypotrochoid(100, 0, 80, 1.234)
        self.assertEqual((x, y, norm), (0.0, 0.0, 1.0))

    def test_musical_a4_is_440hz(self):
        # A4 => note=9 (A), octave=4 => midi = 12 + 48 + 9 = 69 => 440 Hz
        midi, freq, theta_per_sec = musical_to_theta_per_sec(9, 4, 1)
        self.assertEqual(midi, 69)
        self.assertAlmostEqual(freq, 440.0, places=6)
        self.assertAlmostEqual(theta_per_sec, 440.0, places=6)

        _, _, locked = musical_to_theta_per_sec(9, 4, 4)
        self.assertAlmostEqual(locked, 110.0, places=6)

    def test_lfo_waveforms(self):
        self.assertAlmostEqual(evaluate_standard_lfo("sine", 0.25, 10.0, 5.0, 50.0), 15.0, places=6)
        self.assertAlmostEqual(evaluate_standard_lfo("square", 0.1, 10.0, 0.0, 25.0), 10.0, places=6)
        self.assertAlmostEqual(evaluate_standard_lfo("square", 0.5, 10.0, 0.0, 25.0), -10.0, places=6)
        self.assertAlmostEqual(evaluate_standard_lfo("triangle", 0.25, 10.0, 0.0, 50.0), 10.0, places=6)
        self.assertAlmostEqual(evaluate_standard_lfo("sawtooth", 0.0, 10.0, 0.0, 50.0), 10.0, places=6)

    def test_spo2_peak_and_bounds(self):
        peak = evaluate_spo2_target(0.14, 100.0)
        baseline = evaluate_spo2_target(0.85, 100.0)
        self.assertGreater(peak, 95.0)
        self.assertLess(baseline, 1.0)

    def test_wav_header_and_5s_length(self):
        header, total_bytes = build_wav_header(5, 44100, 2, 16)
        self.assertEqual(len(header), 44)
        self.assertEqual(header[0:4], b"RIFF")
        self.assertEqual(header[8:12], b"WAVE")
        self.assertEqual(header[12:16], b"fmt ")
        self.assertEqual(header[36:40], b"data")
        self.assertEqual(total_bytes, 44 + 220500 * 4)

    def test_chebyshev_jawari_and_skew_equivalence(self):
        # Verify Chebyshev 2x, 3x, 5x + factored X-Y skew matches direct sin/cos to < 1e-12
        for q in [0.0, 0.37, 1.85, 4.12]:
            for skew in [-0.45, 0.0, 0.62]:
                h2, h3, h5 = 0.25, 0.17, 0.09
                direct_x = math.cos(q) + h2 * math.cos(2 * q) + h3 * math.cos(3 * q) + h5 * math.cos(5 * q)
                direct_y = (
                    math.sin(q + skew)
                    + h2 * math.sin(2 * q + skew)
                    + h3 * math.sin(3 * q + skew)
                    + h5 * math.sin(5 * q + skew)
                )

                c, s = math.cos(q), math.sin(q)
                c2, s2 = 2 * c * c - 1, 2 * s * c
                c3, s3 = c * c2 - s * s2, s * c2 + c * s2
                c5, s5 = c3 * c2 - s3 * s2, s3 * c2 + c3 * s2
                fast_x = c + h2 * c2 + h3 * c3 + h5 * c5
                fast_yu = s + h2 * s2 + h3 * s3 + h5 * s5
                fast_y = fast_yu * math.cos(skew) + fast_x * math.sin(skew)

                self.assertAlmostEqual(direct_x, fast_x, places=12)
                self.assertAlmostEqual(direct_y, fast_y, places=12)

    def test_sitar_bridge_grazing_harmonics_and_dc_centering(self):
        def graze_u(u: float, drive: float, bite: float) -> float:
            d_clamped = min(1.0, max(0.0, drive))
            T = 1.0 - 0.88 * d_clamped
            u_out = u
            if u > T:
                span = 1.0 - T + 1e-4
                dn = (u - T) / span
                dn2 = dn * dn
                g_tanpura = dn / (1.0 + 2.4 * dn)
                g_sitar = dn * (1.0 - 4.2 * dn2 + 3.4 * dn2 * dn2)
                u_out = T + span * (g_tanpura + bite * (g_sitar - g_tanpura))
            om_t = 1.0 - T
            return u_out + 0.27 * om_t * om_t * (1.0 + 0.38 * bite)

        N = 1024
        # 1. C1 continuity right across bridge contact u = T
        T_test = 1.0 - 0.88 * 0.75
        eps = 1e-6
        slope_below = (graze_u(T_test, 0.75, 0.9) - graze_u(T_test - eps, 0.75, 0.9)) / eps
        slope_above = (graze_u(T_test + eps, 0.75, 0.9) - graze_u(T_test, 0.75, 0.9)) / eps
        self.assertAlmostEqual(slope_below, 1.0, places=3)
        self.assertAlmostEqual(slope_above, 1.0, places=3)

        # 2. DC centering stays tightly bounded (< 0.035 single-string, ~0 across 4 orthogonal strings)
        samples_tanpura = [graze_u(math.cos(2 * math.pi * i / N), 0.75, 0.0) for i in range(N)]
        samples_sitar = [graze_u(math.cos(2 * math.pi * i / N), 0.75, 1.0) for i in range(N)]
        self.assertLess(abs(sum(samples_tanpura) / N), 0.035)
        self.assertLess(abs(sum(samples_sitar) / N), 0.035)

        # 3. Sitar Bite (1.0) dramatically boosts upper metallic harmonics (H5..H14) over khula tanpura (0.0)
        def upper_harmonic_energy(sig):
            energy = 0.0
            for h in range(5, 15):
                re = sum(sig[i] * math.cos(2 * math.pi * h * i / N) for i in range(N)) * (2 / N)
                im = sum(sig[i] * math.sin(2 * math.pi * h * i / N) for i in range(N)) * (2 / N)
                energy += re * re + im * im
            return energy

        e_tanpura = upper_harmonic_energy(samples_tanpura)
        e_sitar = upper_harmonic_energy(samples_sitar)
        self.assertGreater(e_sitar, e_tanpura * 8.0)

    def test_shruti_tonic_reference_standards(self):
        cam_lock = [30, 36, 40, 45, 48, 50, 60, 72, 75, 80, 90, 120]

        def compute_tonic_hz(ref: str, note: int, oct_: int, fine: int) -> float:
            if ref == "cam60":
                return cam_lock[note] * (2.0 ** (oct_ - 2)) * (2.0 ** (fine / 1200.0))
            midi = 12 + oct_ * 12 + note + fine / 100.0
            if ref == "a432":
                return 432.0 * (2.0 ** ((midi - 69.0) / 12.0))
            if ref == "om136":
                return 136.10 * (2.0 ** ((midi - 49.0) / 12.0))
            if ref == "bin64":
                return 64.0 * (2.0 ** ((midi - 36.0) / 12.0))
            return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))

        self.assertAlmostEqual(compute_tonic_hz("a440", 0, 2, 0), 65.40639, places=4)
        self.assertAlmostEqual(compute_tonic_hz("om136", 1, 2, 0), 68.05, places=4)
        self.assertAlmostEqual(compute_tonic_hz("om136", 1, 3, 0), 136.10, places=4)
        self.assertAlmostEqual(compute_tonic_hz("bin64", 0, 2, 0), 64.0, places=6)
        self.assertAlmostEqual(compute_tonic_hz("bin64", 0, 3, 0), 128.0, places=6)
        self.assertAlmostEqual(compute_tonic_hz("a432", 9, 1, 0), 54.0, places=6)
        self.assertAlmostEqual(compute_tonic_hz("cam60", 6, 2, 0), 60.0, places=6)
        self.assertAlmostEqual(compute_tonic_hz("cam60", 7, 2, 0), 72.0, places=6)

    def test_project_structure_and_no_script_processor(self):
        endpoints = ["calibration.html", "index.html", "quad-1.html", "drawing.html", "drone.html", "live.html"]
        required = [
            *endpoints,
            "src/main.js",
            "src/calibrationMain.js",
            "src/liveMain.js",
            "src/state/synthState.js",
            "src/dsp/hypotrochoidMath.js",
            "src/dsp/logoTurtle.js",
            "src/audio/hypotrochoid.worklet.js",
            "src/audio/quadrature.worklet.js",
            "src/audio/galvo.worklet.js",
            "src/audio/tanpura.worklet.js",
            "src/audio/calibration.worklet.js",
            "src/audio/live.worklet.js",
            "src/audio/audioEngine.js",
            "src/audio/wavExporter.js",
            "src/visuals/oscilloscopeRenderer.js",
            "src/visuals/spectrumRenderer.js",
            "src/ui/controls.js",
            "src/ui/sharedPolarity.js",
            "src/ui/suiteCommon.js",
            "src/styles/hud.css",
            "src/styles/main.css",
            "src/styles/calibration.css",
        ]
        for rel in required:
            path = ROOT / rel
            self.assertTrue(path.exists(), f"Missing required file: {rel}")
            content = path.read_text(encoding="utf-8")
            self.assertNotIn("ScriptProcessorNode", content, f"Deprecated ScriptProcessorNode in {rel}")
            self.assertNotIn("createScriptProcessor", content, f"Deprecated createScriptProcessor in {rel}")

        for page in endpoints:
            html = (ROOT / page).read_text(encoding="utf-8")
            self.assertIn("src/styles/hud.css", html, f"{page} missing shared hud.css")
            self.assertIn('id="mode-nav"', html, f"{page} missing top mode-nav bar")
            self.assertIn('href="./calibration.html"', html, f"{page} missing Calibration nav link")
            self.assertIn("<h3>DC-Coupled Output</h3>", html, f"{page} missing unified DC-Coupled Output header")
            self.assertIn('id="gain-tau"', html, f"{page} missing unified Gain Glide")
            self.assertIn('id="fade-in-btn"', html, f"{page} missing Fade In button")
            self.assertIn('id="fade-out-btn"', html, f"{page} missing Fade Out button")
            self.assertIn('id="eq-reset-btn"', html, f"{page} missing Flat EQ reset button")
            self.assertIn('class="eq-slider"', html, f"{page} missing 6-band EQ panel")

            if page == "calibration.html":
                self.assertIn('id="invert-x"', html, "calibration.html missing Inv X")
                self.assertIn('id="invert-y"', html, "calibration.html missing Inv Y")
                self.assertIn('id="swap-xy"', html, "calibration.html missing Swap X/Y")
            else:
                self.assertNotIn('id="invert-x"', html, f"{page} should not duplicate Inv X")
                self.assertNotIn('id="invert-y"', html, f"{page} should not duplicate Inv Y")
                self.assertNotIn('id="swap-xy"', html, f"{page} should not duplicate Swap X/Y")
                self.assertIn('id="rig-cal-badge"', html, f"{page} missing Rig Calibration status link")


if __name__ == "__main__":
    unittest.main()
