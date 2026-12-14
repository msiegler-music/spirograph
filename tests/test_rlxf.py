"""Tests for Drone 39-Variable Sound+Image RLXF Learner, Trajectory Isolation, Ensembles, and API Server."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import server

ROOT = Path(__file__).resolve().parent.parent
JSC_PATH = Path("/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc")


class TestDroneRLXF(unittest.TestCase):
    def test_rlxf_files_and_no_script_processor(self) -> None:
        rlxf_files = [
            "server.py",
            "src/rlxf/galvoTelemetry.js",
            "src/rlxf/droneActiveLearner.js",
            "src/ui/droneRlxfUI.js",
            "src/styles/rlxf.css",
        ]
        for rel in rlxf_files:
            p = ROOT / rel
            self.assertTrue(p.exists(), f"Missing {rel}")
            txt = p.read_text(encoding="utf-8")
            self.assertNotIn("ScriptProcessorNode", txt)

        drone_html = (ROOT / "drone.html").read_text(encoding="utf-8")
        self.assertIn("src/styles/rlxf.css", drone_html)
        self.assertIn("initDroneRlxfUI", drone_html)
        self.assertIn("GalvoTelemetryMonitor", drone_html)

    def test_server_isolated_trajectories_undo_ensembles_and_discard(self) -> None:
        tmp_dir = Path(tempfile.mkdtemp(prefix="spiro_rlxf_test_"))
        orig_data = server.DATA_DIR
        orig_traj = server.TRAJ_DIR
        orig_arch = server.ARCHIVE_DIR
        orig_ens = server.ENSEMBLES_PATH
        orig_votes = server.VOTES_PATH
        orig_report = server.REPORT_PATH
        try:
            server.DATA_DIR = tmp_dir
            server.TRAJ_DIR = tmp_dir / "trajectories"
            server.ARCHIVE_DIR = tmp_dir / "archive"
            server.ENSEMBLES_PATH = tmp_dir / "ensembles.json"
            server.VOTES_PATH = tmp_dir / "rlxf_drone_votes.jsonl"
            server.REPORT_PATH = tmp_dir / "rlxf_drone_report.json"

            # 1. Create Trajectory A ("Warm Sub-Om") and cast 2 votes
            t_a = server.create_trajectory({"name": "Warm Sub-Om", "activate": True})["trajectory"]
            server.append_vote_record(
                {
                    "trajectoryId": t_a["id"],
                    "vote": "peak",
                    "patch": {"tuningIdx": 0, "subOm": 0.65},
                    "telemetry": {"peakSlew": 0.95, "jaggyIndex": 0.12},
                }
            )
            server.append_vote_record(
                {
                    "trajectoryId": t_a["id"],
                    "vote": "img_only",
                    "patch": {"tuningIdx": 4, "sitarBite": 0.95},
                    "telemetry": {"peakSlew": 1.35, "jaggyIndex": 0.28},
                }
            )
            self.assertEqual(len(server.load_votes(trajectory_id=t_a["id"])), 2)

            # 2. Undo last vote on Trajectory A -> back to 1 vote
            undo_res = server.undo_last_vote(t_a["id"])
            self.assertTrue(undo_res["undone"])
            self.assertEqual(undo_res["remainingVotes"], 1)

            # 3. Create isolated Trajectory B ("Hated Jaggy Experiment") & Trajectory C (Fork of A)
            t_b = server.create_trajectory({"name": "Hated Jaggy Experiment", "activate": True})["trajectory"]
            server.append_vote_record(
                {
                    "trajectoryId": t_b["id"],
                    "vote": "slew_trip",
                    "patch": {"tuningIdx": 9, "jawari": 1.0},
                    "telemetry": {"peakSlew": 2.60},
                }
            )
            t_c = server.create_trajectory({"forkFromId": t_a["id"], "name": "Warm Sub-Om Fork"})["trajectory"]
            self.assertEqual(len(t_c["votes"]), 1)  # inherited A's 1 good vote, NOT B's votes!

            # 4. Save a Multi-Session Ensemble Set combining A, B, and C
            ens_res = server.save_ensemble_set(
                {
                    "name": "Night Laser Set",
                    "trajectoryIds": [t_a["id"], t_b["id"], t_c["id"]],
                    "strategy": "specialist",
                    "freezeWeights": True,
                }
            )
            self.assertTrue(ens_res["ok"])
            self.assertEqual(len(ens_res["ensemble"]["trajectoryIds"]), 3)

            # 5. Quarantine / Discard hated Trajectory B -> purged from fleet AND stripped from Ensemble Set,
            #    while Trajectory A & C remain 100% intact!
            disc_res = server.discard_trajectory(t_b["id"])
            self.assertTrue(disc_res["ok"])
            remaining_ids = {t["id"] for t in disc_res["trajectories"]}
            self.assertIn(t_a["id"], remaining_ids)
            self.assertIn(t_c["id"], remaining_ids)
            self.assertNotIn(t_b["id"], remaining_ids)
            self.assertEqual(disc_res["ensembles"][0]["trajectoryIds"], [t_a["id"], t_c["id"]])
            self.assertEqual(len(server.load_votes(trajectory_id=t_a["id"])), 1)
        finally:
            server.DATA_DIR = orig_data
            server.TRAJ_DIR = orig_traj
            server.ARCHIVE_DIR = orig_arch
            server.ENSEMBLES_PATH = orig_ens
            server.VOTES_PATH = orig_votes
            server.REPORT_PATH = orig_report
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_js_39var_sound_image_isolation_ensemble_and_convergence(self) -> None:
        node_bin = shutil.which("node")
        has_jsc = JSC_PATH.exists()
        if not node_bin and not has_jsc:
            self.skipTest("Neither node nor WebKit jsc found")

        tmp_dir = Path(tempfile.mkdtemp(prefix="spiro_js_test_"))
        try:
            telem_src = (ROOT / "src/rlxf/galvoTelemetry.js").read_text(encoding="utf-8")
            learner_src = (ROOT / "src/rlxf/droneActiveLearner.js").read_text(encoding="utf-8")

            telem_clean = telem_src.replace("export function ", "function ").replace("export class ", "class ")
            learner_clean = (
                learner_src.replace("import { estimateAnalyticalPhysics } from './galvoTelemetry.js';", "")
                .replace("export const ", "const ")
                .replace("export function ", "function ")
                .replace("export class ", "class ")
            )

            harness = f"""
{telem_clean}
{learner_clean}

function assert(cond, msg) {{
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}}

assert(DRONE_VAR_SPECS.length === 39, 'Expected 39 total Drone parameters');

const anchor = {{
  tuningIdx: 0, tonicRef: 'a440', tonicNote: 0, tonicOct: 2, tonicFine: 0,
  detuneCents: 4.5, jawari: 0.25, sitarBite: 0.35, pluckMode: false, cycleHz: 0.22,
  liveMode: true, glideSec: 2.2, subOm: 0.30, taraf: 0.20,
  meendMix: 0.15, meendRatio: 1.5, autoMeend: false,
  gain: 0.80, gainTauSec: 2.5, persistence: 180, galvoCutoff: 1100,
  invertX: true, invertY: false, swapXY: true,
  eq: [0, -2, -4, -6, -8, -10],
  counterSpin: 0.85, lissajous: 0.10, toroid: 0.15, autoMorph: false,
  phaseOff0: 0, phaseOff1: 60, phaseOff2: 120, xySkew: 5, phaseTauSec: 2.8,
}};

// 1. Test Decoupled Sound vs Image Learning & Undo Isolation
const fleet = new DroneTrajectoryEnsemble({{ initialPatch: anchor }});
const trajA = fleet.upsertTrajectory({{ id: 'traj_A', name: 'Warm Pareto Specialist', anchorPatch: anchor, votes: [] }});
fleet.selectTrajectory('traj_A');

// Cast an img_only vote (Image +0.78, Sound -0.68) and verify imageMean > 0 while soundMean < 0 on that patch!
const splitPatch = clonePatch(anchor);
splitPatch.toroid = 0.72;
splitPatch.sitarBite = 0.96;
trajA.recordVote('img_only', splitPatch, null);
const splitPred = trajA.predictPatch(splitPatch);
assert(splitPred.imageMean > 0.15, 'Expected positive imageMean after img_only vote, got ' + splitPred.imageMean);
assert(splitPred.soundMean < -0.15, 'Expected negative soundMean after img_only vote, got ' + splitPred.soundMean);

// Undo restores clean 0-vote state!
assert(trajA.undoLastVote() === true, 'Undo should succeed');
assert(trajA.votes.length === 0, 'Votes should be 0 after undo');
const cleanPred = trajA.predictPatch(splitPatch);
assert(Math.abs(cleanPred.imageMean) < 1e-9 && Math.abs(cleanPred.soundMean) < 1e-9, 'Weights should be strictly zero after undo');

// 2. Train Trajectory A to Convergence with realistic Sound + Image + Slew preferences
let convergedAt = null;
for (let step = 1; step <= 24; step++) {{
  const cand = trajA.proposePatch({{ mode: 'active', commit: true }});
  assert(cand.gain <= 0.80 + 1e-6, 'Gain exceeded ceiling');
  assert(cand.invertX === true && cand.invertY === false && cand.swapXY === true, 'Rig pins violated');

  const phys = estimateAnalyticalPhysics(cand);
  const simTelemetry = {{
    instSlew: phys.estSlewKfs * 1.1,
    peakSlew: phys.estSlewKfs * 1.15,
    rmsSlew: phys.estSlewKfs * 0.6,
    peakAccel: phys.estSlewKfs * 1.4,
    jaggyIndex: phys.estJagginess,
    disjointIndex: phys.estDisjoint,
    maxRadius: cand.gain,
    windowFrames: 90,
  }};

  const imgBeauty = (cand.galvoCutoff < 1850 ? 0.35 : -0.35) + (1 - phys.estDisjoint) * 0.45 + (cand.toroid * 0.25);
  const sndBeauty = (cand.tonicOct <= 2 ? 0.38 : -0.45) + (cand.subOm * 0.35) + (cand.sitarBite < 0.72 ? 0.28 : -0.45);

  let vote = 'cool';
  if (simTelemetry.peakSlew > 1.55) vote = 'slew_trip';
  else if (phys.estJagginess > 0.56) vote = 'jaggy';
  else if (phys.estDisjoint > 0.54) vote = 'disjoint';
  else if (cand.sitarBite > 0.86 && imgBeauty < 0.45) vote = 'harsh_snd';
  else if (imgBeauty >= 0.50 && sndBeauty < 0.25) vote = 'img_only';
  else if (sndBeauty >= 0.50 && imgBeauty < 0.25) vote = 'snd_only';
  else if (imgBeauty > 0.62 && sndBeauty > 0.62) vote = 'peak';
  else if (imgBeauty > 0.38 && sndBeauty > 0.38) vote = 'cool';
  else vote = 'meh';

  const rec = trajA.recordVote(vote, cand, simTelemetry);
  if (vote === 'slew_trip') trajA.getEmergencySafePatch();
  if (rec.convergence.isConverged && convergedAt === null) convergedAt = step;
}}

const convA = trajA.getConvergenceMetrics();
assert(convergedAt !== null, 'Expected Traj A to converge within 24 votes (pct=' + convA.pct + '%)');

// 3. Verify 100% Trajectory Isolation when Trajectory B is poisoned & discarded
const snapBeforeB = trajA.predictPatch(anchor).coolProb;
const trajB = fleet.upsertTrajectory({{ id: 'traj_B_poison', name: 'Poisoned Traj', anchorPatch: anchor, votes: [] }});
for (let k = 0; k < 8; k++) {{
  trajB.recordVote('meh', anchor, null);
}}
assert(Math.abs(trajA.predictPatch(anchor).coolProb - snapBeforeB) < 1e-12, 'Traj B mutated Traj A!');
fleet.discardTrajectory('traj_B_poison');
assert(!fleet.learners.has('traj_B_poison'), 'Poisoned trajectory should be purged');

// 4. Create Specialist Trajectory C and verify Multi-Trajectory Ensemble Dealing (specialist, consensus, committee)
const trajC = fleet.upsertTrajectory({{ id: 'traj_C', name: 'Camera-60 Crystal Specialist', anchorPatch: anchor, inheritedSlewLimitKfs: 1.35, votes: [] }});
for (let k = 0; k < 6; k++) {{
  const p = trajC.proposePatch({{ mode: 'active', commit: true }});
  p.tonicRef = 'cam60';
  trajC.recordVote('peak', p, null);
}}

for (const strat of ['specialist', 'consensus', 'committee']) {{
  const dealt = fleet.dealFromEnsemble({{ memberIds: ['traj_A', 'traj_C'], strategy: strat, mode: 'exploit' }});
  assert(dealt.patch && dealt.patch.gain <= 0.80 + 1e-6, 'Ensemble deal violated gain cap on ' + strat);
  assert(dealt.patch.invertX === true && dealt.patch.swapXY === true, 'Ensemble deal violated rig pins on ' + strat);
}}

const msg = 'JS_AV_ENSEMBLE_OK convergedAt=' + convergedAt + ' pct=' + convA.pct + '% oracle=' + convA.oracleAccuracyPct + '%';
if (typeof print === 'function') print(msg); else console.log(msg);
"""
            script_file = tmp_dir / "run_av_ensemble_sim.js"
            script_file.write_text(harness, encoding="utf-8")

            cmd = [node_bin, str(script_file)] if node_bin else [str(JSC_PATH), str(script_file)]
            proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
            self.assertEqual(
                proc.returncode,
                0,
                f"JS simulation failed:\\nSTDOUT: {proc.stdout}\\nSTDERR: {proc.stderr}",
            )
            self.assertIn("JS_AV_ENSEMBLE_OK", proc.stdout)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
