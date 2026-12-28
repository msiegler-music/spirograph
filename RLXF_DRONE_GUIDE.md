# Tanpura / Shruti X-Y Laser Drone — RLXF Active Learning & Vibe Guide

## 1. Motivation & Purpose

Real-time X-Y laser oscilloscope synthesis has a unique human-in-the-loop problem:
- **High dimensionality**: `drone.html` exposes **39 coupled parameters** (Just-Intonation ragas, tuning references, jawari bridge saturation, sitar wavefolding, meend glide, 6-band EQ, 2D/3D geometry, circular string phases, and galvo LPF).
- **Hardware fragility**: Certain combinations (high-frequency upper harmonics + wide `galvoCutoff` + sharp wavefolding corners) can trip physical laser galvo slew limits or produce jaggy/disjoint scribbles.
- **Decoupled Audio vs. Visual taste**: A patch can look mesmerizing on the laser while sounding harsh (`👁️ Img👍 Snd👎`), or sound lush while collapsing into a dull/disjoint shape (`🎵 Snd👍 Img👎`).

The RLXF system solves this with an **online, hardware-safe Bayesian active learner** that walks smoothly through the 39-variable space, learns your **Image**, **Sound**, and **Galvo Safety** preferences simultaneously, and freezes converged styles into **reproducible Vibes**.

---

## 2. System Design & Architecture

### A. 39-Variable SafeOpt Bayesian Surrogate ([droneActiveLearner.js](file:///Users/msiegler/Projects/Spirograph/src/rlxf/droneActiveLearner.js))
- **Feature Encoding (`128D`)**: 52 raw normalized/circular/physics-prior dimensions + 76 multi-scale Random Fourier Features (RFF).
- **Three Decoupled Sherman-Morrison Bayesian Linear Heads**:
  1. `imageHead` — Visual mandala elegance (penalized by `jaggy`, `disjoint`, `snd_only`).
  2. `soundHead` — Musical raga/timbre beauty (penalized by `harsh_snd`, `img_only`).
  3. `safetyHead` — Physical galvo slew & corner hazard, paired with an online-calibrated `learnedSlewLimitKfs`.
- **Safety Rails**:
  - `gain` is hard-capped to your live `#gain` slider ceiling.
  - `invertX`, `invertY`, and `swapXY` (plus `liveMode`) start pinned so rig orientation never flips unexpectedly.
- **Split-Modality Pivots**: Voting `👁️ Img👍 Snd👎` preserves visual geometry/phases while mutating tuning/timbre/EQ; voting `🎵 Snd👍 Img👎` preserves musicality while exploring 2D/3D geometry & phases.

### B. Zero-Allocation Galvo Telemetry & `<36ms` Rescue ([galvoTelemetry.js](file:///Users/msiegler/Projects/Spirograph/src/rlxf/galvoTelemetry.js), [tanpura.worklet.js](file:///Users/msiegler/Projects/Spirograph/src/audio/tanpura.worklet.js))
- Measures post-EQ L/R buffers at 60fps with zero heap allocations: `peakSlew`, `rmsSlew`, `peakAccel`, `jaggyIndex` (sharp corner density), and `disjointIndex` (16×16 spatial occupancy vs. revisit density).
- Hitting **`⚡ Slew Trip` (`S` / `Space`)** triggers a `<36ms` click-free emergency snap-back in the AudioWorklet to the last certified safe patch and immediately pulls `learnedSlewLimitKfs` below the trip point.

### C. Smoothness & Zero-Snap Transitions
- All parameters—including `galvoCutoff`, `pluckMode` (via `curPluckMix` envelope crossfade), `eq[0..5]` biquads, and shortest-arc circular `phaseOff0..2`—slew smoothly without clicks or abrupt jumps.

### D. Isolated Trajectories, Ensembles & Frozen Vibes ([server.py](file:///Users/msiegler/Projects/Spirograph/server.py))
- **Isolated Trajectories** (`data/trajectories/<id>.json`): Each trajectory is 100% independent. You can **`+ New`**, **`⑂ Fork`**, **`↶ Undo [Z]`**, or **`🗑 Drop`** (quarantines a hated trajectory to `data/archive/` with zero contamination).
- **Multi-Session Ensembles** (`data/ensembles.json`): Combine converged specialists and deal via **Specialist Cycle**, **Consensus Pareto**, or **Query-by-Committee** (with `🔒 Freeze Weights` on by default).
- **Frozen Vibes** (`data/vibes/<id>.json`): Immutable, read-only snapshots of a converged generative model.

---

## 3. What We Learned: Empirical Trajectory Summary

Across **66 unique votes** (`Trajectory #1`: 54 votes; `Trajectory #2 (from #1)`: 66 votes, reaching **`89% CONVERGED ✦`** and **`83%` out-of-sample Oracle accuracy** on the final 12 post-fork votes):

### Statistically Supported Drivers ($|t| > 2.0$)
1. **Keep the beam moving & midrange open**:
   - `rmsSlew` ($t = +3.61, d = +0.85$): Approved visuals had ~60% higher RMS beam motion (`0.263` vs. `0.164 kFS/s`).
   - `eq[1]` 1 kHz ($t = +3.44$ Image, $t = +2.13$ Sound) & `eq[3]` 4 kHz ($t = +2.34$ Sound): Deeply scooping `1 kHz` or dropping `galvoCutoff` to `250–450 Hz` consistently produced dull/disjoint rejections.
2. **Steady harmonic lock beats wandering**:
   - `autoMeend = OFF`: **67% Image+ / 75% Sound+** vs. `ON`: **27% Image+ / 33% Sound+**.
3. **Slower pluck cycles**:
   - `cycleHz` ($t = -2.08, d = -0.53$): Approved patches averaged `0.37 Hz` (median `0.22 Hz`) vs. `0.53 Hz` on rejections.
4. **Reliable Safe-Harbor Basin**:
   - **LCM-2 Fifths** (`tuningIdx = 0` Pa-Sa-Sa-Sa and `tuningIdx = 4` Shruti Fifths) in **Octaves 2–3** across `a440` and `cam60` (60/72 Hz camera-lock).

### Known Blind Spots (For Future Trajectories)
- **Galvo Slew Ceiling**: `0/66` `⚡ Slew Trip` votes; galvos were comfortable up to `2.18 kFS/s` observed peak slew, so the true trip ceiling is still unmapped.
- **Untested Ragas**: 86% of votes stayed in `tuningIdx` `0` and `4`; `Bhairav (#3)`, `Malkauns (#6)`, `Marwa (#7)`, and `Harmonic 7th (#9)` have `0` votes.

---

## 4. The Converged Vibe: **Steady Open-Mid Fifths**

Saved as an immutable Frozen Vibe in [vibe_1797209193_aa51f.json](file:///Users/msiegler/Projects/Spirograph/data/vibes/vibe_1797209193_aa51f.json):
- **Feel & Character**: Architectural stillness with an open, breathing midrange. Locked LCM-2 fifths (`Pa-Sa` / `Shruti Fifths`), minimal wandering (`autoMeend`/`autoMorph` off), tight detune (`1.2c–5.2c`), and an un-muffled `~1 kHz` / `1.1 kHz` window that supports both pure sine mandalas and rich `jawari`/`taraf` overtone blooms.

---

## 5. Practical Use & Reuse

### Quick Start (`Build` vs. `Run` Mode)
- **`Run` Mode** *(Listening / Performance)*:
  1. Click **`Run`** in the RLXF header — it automatically starts **`✦ Auto-Cruise`**.
  2. Pick **`✨ Steady Open-Mid Fifths (66v 🔒)`** (or any saved Vibe/Trajectory/Ensemble) from the dropdown.
  3. Choose your pace (`10s / 25s / 45s / 90s / 3m`). Use **`Next [N]`** to skip or **`⚡ Slew [S / Space]`** for instant galvo rescue.
- **`Build` Mode** *(Training New Vibes)*:
  - Click **`+ New`** to start a clean 0-vote trajectory (e.g., seeded on `Malkauns #6` or `Harmonic 7th #9` for a contrasting vibe).
  - Vote with **1-key dark-room shortcuts**:
    - `[1 / ↓]` `👎 Both Meh` · `[2 / ↑]` `👍 AV Cool` · `[3 / ↵]` `🔥 AV Peak`
    - `[I]` `👁️Img👍 Snd👎` · `[M]` `🎵Snd👍 Img👎`
    - `[S / Space]` `⚡ Slew Trip` · `[J]` `📐 Jaggy` · `[D]` `🌀 Disjoint` · `[H]` `🙉 Harsh Snd`
    - `[A]` `⇄ A/B Prev` · `[N]` `Deal Next` · `[Z]` `↶ Undo`
  - When **`CONVERGED ✦`** lights up gold, click **`✨ Save Vibe`** to freeze it forever.

### Reusing This Architecture
To port this RLXF loop to another synth page (`index.html`, `quad-1.html`, `drawing.html`):
1. Replace `DRONE_VAR_SPECS` and `estimateAnalyticalPhysics()` with that page's parameter specs and analytical slew prior.
2. Reuse `GalvoTelemetryMonitor`, `BayesianLinearHead`, `DroneTrajectoryEnsemble`, and `server.py` (`/api/rlxf/*`) as-is.
  