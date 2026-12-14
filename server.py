#!/usr/bin/env python3
"""Local static + Multi-Trajectory & Ensemble RLXF server for Spirograph / Tanpura Drone.

Serves static suite assets on http://localhost:8000/ and persists:
  - Isolated learning trajectories in ./data/trajectories/<traj_id>.json
    (so any hated trajectory can be undone, forked, or discarded with zero contamination)
  - Named multi-session Ensemble Sets in ./data/ensembles.json
    (so independent converged specialists can be combined and dealt across sessions)
  - Fleet-wide telemetry & convergence overview in ./data/rlxf_drone_report.json
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import threading
import time
import uuid
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent
DATA_DIR = ROOT_DIR / "data"
TRAJ_DIR = DATA_DIR / "trajectories"
VIBES_DIR = DATA_DIR / "vibes"
ARCHIVE_DIR = DATA_DIR / "archive"
ENSEMBLES_PATH = DATA_DIR / "ensembles.json"
VOTES_PATH = DATA_DIR / "rlxf_drone_votes.jsonl"  # legacy mirror / active log
REPORT_PATH = DATA_DIR / "rlxf_drone_report.json"

_FILE_LOCK = threading.Lock()


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _rel_path_str(p: Path) -> str:
    try:
        return str(p.relative_to(ROOT_DIR))
    except ValueError:
        return str(p)


def _safe_id(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "", str(raw or ""))
    return cleaned[:48] or f"traj_{uuid.uuid4().hex[:8]}"


def ensure_data_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    TRAJ_DIR.mkdir(parents=True, exist_ok=True)
    VIBES_DIR.mkdir(parents=True, exist_ok=True)
    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)


def _vibe_file(vibe_id: str) -> Path:
    return VIBES_DIR / f"{_safe_id(vibe_id)}.json"


def _load_all_vibes() -> list[dict[str, Any]]:
    ensure_data_dirs()
    items: list[dict[str, Any]] = []
    for p in sorted(VIBES_DIR.glob("*.json")):
        try:
            obj = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(obj, dict) and obj.get("id"):
                items.append(obj)
        except (OSError, json.JSONDecodeError):
            continue
    items.sort(key=lambda v: v.get("createdAt", ""))
    return items


def _traj_file(traj_id: str) -> Path:
    return TRAJ_DIR / f"{_safe_id(traj_id)}.json"


def _load_meta() -> dict[str, Any]:
    if ENSEMBLES_PATH.exists():
        try:
            data = json.loads(ENSEMBLES_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {
                    "activeTrajectoryId": data.get("activeTrajectoryId"),
                    "activeEnsembleId": data.get("activeEnsembleId"),
                    "ensembles": data.get("ensembles") if isinstance(data.get("ensembles"), list) else [],
                }
        except (OSError, json.JSONDecodeError):
            pass
    return {"activeTrajectoryId": None, "activeEnsembleId": None, "ensembles": []}


def _save_meta(meta: dict[str, Any]) -> None:
    ensure_data_dirs()
    ENSEMBLES_PATH.write_text(json.dumps(meta, indent=2), encoding="utf-8")


def _load_all_trajectories() -> list[dict[str, Any]]:
    ensure_data_dirs()
    items: list[dict[str, Any]] = []
    for p in sorted(TRAJ_DIR.glob("*.json")):
        try:
            obj = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(obj, dict) and obj.get("id"):
                items.append(obj)
        except (OSError, json.JSONDecodeError):
            continue
    items.sort(key=lambda t: t.get("createdAt", ""))
    return items


def _create_trajectory_unlocked(
    name: str | None = None,
    fork_from_id: str | None = None,
    inherit_slew_limit: float | None = None,
    anchor_patch: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ensure_data_dirs()
    existing = _load_all_trajectories()
    traj_id = f"traj_{int(time.time())}_{uuid.uuid4().hex[:5]}"
    default_name = f"Trajectory #{len(existing) + 1}"
    clean_name = (name or "").strip() or default_name

    fork_votes: list[dict[str, Any]] = []
    slew_seed = inherit_slew_limit
    if fork_from_id:
        src_path = _traj_file(fork_from_id)
        if src_path.exists():
            try:
                src_obj = json.loads(src_path.read_text(encoding="utf-8"))
                fork_votes = list(src_obj.get("votes") or [])
                if slew_seed is None:
                    slew_seed = src_obj.get("inheritedSlewLimitKfs")
                if not name:
                    clean_name = f"{src_obj.get('name', 'Traj')} (Fork)"
            except (OSError, json.JSONDecodeError):
                pass

    now = _now_iso()
    traj: dict[str, Any] = {
        "id": traj_id,
        "name": clean_name,
        "createdAt": now,
        "updatedAt": now,
        "forkedFrom": fork_from_id,
        "inheritedSlewLimitKfs": slew_seed,
        "anchorPatch": anchor_patch,
        "votes": fork_votes,
        "summary": None,
    }
    _traj_file(traj_id).write_text(json.dumps(traj, indent=2), encoding="utf-8")
    return traj


def _ensure_active_trajectory_unlocked() -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    meta = _load_meta()
    trajs = _load_all_trajectories()

    # Migrate legacy single-file VOTES_PATH if present and no trajectory files exist yet
    if not trajs and VOTES_PATH.exists() and VOTES_PATH.stat().st_size > 0:
        legacy_votes = load_votes()
        migrated = _create_trajectory_unlocked(name="Trajectory #1")
        migrated["votes"] = legacy_votes
        _traj_file(migrated["id"]).write_text(json.dumps(migrated, indent=2), encoding="utf-8")
        trajs = [migrated]

    if not trajs:
        created = _create_trajectory_unlocked(name="Trajectory #1")
        trajs = [created]

    by_id = {t["id"]: t for t in trajs}
    active_id = meta.get("activeTrajectoryId")
    if not active_id or active_id not in by_id:
        active_id = trajs[-1]["id"]
        meta["activeTrajectoryId"] = active_id
        _save_meta(meta)

    return by_id[active_id], trajs, meta


def summarize_votes(votes: list[dict[str, Any]], latest_report: dict[str, Any] | None = None) -> dict[str, Any]:
    counts: dict[str, int] = {}
    slew_trip_peaks: list[float] = []
    safe_peaks: list[float] = []
    for entry in votes:
        label = str(entry.get("vote", "unknown"))
        counts[label] = counts.get(label, 0) + 1
        telem = entry.get("telemetry") or {}
        peak_slew = telem.get("peakSlew")
        if isinstance(peak_slew, (int, float)) and peak_slew > 0:
            if label == "slew_trip":
                slew_trip_peaks.append(float(peak_slew))
            elif label in ("cool", "peak"):
                safe_peaks.append(float(peak_slew))

    summary: dict[str, Any] = {
        "updatedAt": _now_iso(),
        "totalVotes": len(votes),
        "voteCounts": counts,
        "observedSafePeakSlewMax": round(max(safe_peaks), 3) if safe_peaks else None,
        "observedTripPeakSlewMin": round(min(slew_trip_peaks), 3) if slew_trip_peaks else None,
    }
    if latest_report:
        summary["learner"] = latest_report
    return summary


def _refresh_fleet_report_unlocked() -> dict[str, Any]:
    active_traj, trajs, meta = _ensure_active_trajectory_unlocked()
    active_summary = summarize_votes(active_traj.get("votes") or [], active_traj.get("summary"))
    fleet = {
        **active_summary,
        "activeTrajectoryId": active_traj["id"],
        "activeTrajectoryName": active_traj["name"],
        "trajectoryCount": len(trajs),
        "trajectoriesOverview": [
            {
                "id": t["id"],
                "name": t["name"],
                "votes": len(t.get("votes") or []),
                "updatedAt": t.get("updatedAt"),
                "convergence": (t.get("summary") or {}).get("convergence"),
            }
            for t in trajs
        ],
        "ensembles": meta.get("ensembles") or [],
    }
    REPORT_PATH.write_text(json.dumps(fleet, indent=2), encoding="utf-8")
    return fleet


# --- Legacy-compatible + Trajectory-aware public functions ---

def load_votes(limit: int | None = None, trajectory_id: str | None = None) -> list[dict[str, Any]]:
    if trajectory_id:
        p = _traj_file(trajectory_id)
        if p.exists():
            try:
                rows = list(json.loads(p.read_text(encoding="utf-8")).get("votes") or [])
                return rows[-limit:] if (limit and limit > 0) else rows
            except (OSError, json.JSONDecodeError):
                return []
    if TRAJ_DIR.exists() and any(TRAJ_DIR.glob("*.json")):
        active, _, _ = _ensure_active_trajectory_unlocked()
        rows = list(active.get("votes") or [])
        return rows[-limit:] if (limit and limit > 0) else rows
    if not VOTES_PATH.exists():
        return []
    rows = []
    with VOTES_PATH.open("r", encoding="utf-8") as fh:
        for line in fh:
            raw = line.strip()
            if not raw:
                continue
            try:
                rows.append(json.loads(raw))
            except json.JSONDecodeError:
                continue
    return rows[-limit:] if (limit and limit > 0) else rows


def load_report() -> dict[str, Any]:
    if not REPORT_PATH.exists():
        return {}
    try:
        return json.loads(REPORT_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def get_full_state() -> dict[str, Any]:
    with _FILE_LOCK:
        active_traj, trajs, meta = _ensure_active_trajectory_unlocked()
        vibes = _load_all_vibes()
        return {
            "ok": True,
            "activeTrajectoryId": active_traj["id"],
            "activeEnsembleId": meta.get("activeEnsembleId"),
            "trajectories": trajs,
            "ensembles": meta.get("ensembles") or [],
            "vibes": vibes,
        }


def save_vibe_snapshot(payload: dict[str, Any]) -> dict[str, Any]:
    """Freeze a converged trajectory into an immutable, reproducible Vibe snapshot."""
    ensure_data_dirs()
    with _FILE_LOCK:
        active_traj, trajs, _ = _ensure_active_trajectory_unlocked()
        src_id = payload.get("trajectoryId") or active_traj["id"]
        by_id = {t["id"]: t for t in trajs}
        src = by_id.get(src_id, active_traj)

        vibe_id = f"vibe_{int(time.time())}_{uuid.uuid4().hex[:5]}"
        name = (payload.get("name") or "").strip() or f"{src.get('name', 'Drone')} Vibe"
        vibe_obj: dict[str, Any] = {
            "id": vibe_id,
            "name": name[:64],
            "frozen": True,
            "createdAt": _now_iso(),
            "sourceTrajectoryId": src["id"],
            "sourceTrajectoryName": src.get("name"),
            "avBalance": payload.get("avBalance", 0.5),
            "gainCeiling": payload.get("gainCeiling", 0.85),
            "learnedSlewLimitKfs": payload.get("learnedSlewLimitKfs", 2.65),
            "anchorPatch": src.get("anchorPatch"),
            "votes": list(src.get("votes") or []),
            "summary": payload.get("summary") or src.get("summary"),
        }
        _vibe_file(vibe_id).write_text(json.dumps(vibe_obj, indent=2), encoding="utf-8")
        return {"ok": True, "vibe": vibe_obj, "vibes": _load_all_vibes()}


def delete_vibe_snapshot(vibe_id: str) -> dict[str, Any]:
    with _FILE_LOCK:
        p = _vibe_file(vibe_id)
        if p.exists():
            stamp = time.strftime("%Y%m%d_%H%M%S", time.gmtime())
            shutil.move(str(p), str(ARCHIVE_DIR / f"deleted_{p.stem}_{stamp}.json"))
        return {"ok": True, "vibes": _load_all_vibes()}


def create_trajectory(payload: dict[str, Any]) -> dict[str, Any]:
    with _FILE_LOCK:
        _, _, meta = _ensure_active_trajectory_unlocked()
        traj = _create_trajectory_unlocked(
            name=payload.get("name"),
            fork_from_id=payload.get("forkFromId"),
            inherit_slew_limit=payload.get("inheritSlewLimitKfs"),
            anchor_patch=payload.get("anchorPatch"),
        )
        if payload.get("activate", True):
            meta["activeTrajectoryId"] = traj["id"]
            _save_meta(meta)
        _refresh_fleet_report_unlocked()
        return {"ok": True, "trajectory": traj, "activeTrajectoryId": meta["activeTrajectoryId"]}


def select_trajectory(trajectory_id: str) -> dict[str, Any]:
    with _FILE_LOCK:
        _, trajs, meta = _ensure_active_trajectory_unlocked()
        by_id = {t["id"]: t for t in trajs}
        if trajectory_id not in by_id:
            return {"ok": False, "error": f"Unknown trajectory {trajectory_id}"}
        meta["activeTrajectoryId"] = trajectory_id
        _save_meta(meta)
        _refresh_fleet_report_unlocked()
        return {"ok": True, "activeTrajectoryId": trajectory_id, "trajectory": by_id[trajectory_id]}


def rename_trajectory(trajectory_id: str, new_name: str) -> dict[str, Any]:
    clean = (new_name or "").strip()
    if not clean:
        return {"ok": False, "error": "Empty trajectory name"}
    with _FILE_LOCK:
        p = _traj_file(trajectory_id)
        if not p.exists():
            return {"ok": False, "error": "Trajectory not found"}
        obj = json.loads(p.read_text(encoding="utf-8"))
        obj["name"] = clean[:64]
        obj["updatedAt"] = _now_iso()
        p.write_text(json.dumps(obj, indent=2), encoding="utf-8")
        _refresh_fleet_report_unlocked()
        return {"ok": True, "trajectory": obj}


def discard_trajectory(trajectory_id: str) -> dict[str, Any]:
    """Quarantine/archive a hated trajectory so its votes never contaminate other learners or ensembles."""
    with _FILE_LOCK:
        ensure_data_dirs()
        p = _traj_file(trajectory_id)
        archived_to = None
        if p.exists():
            stamp = time.strftime("%Y%m%d_%H%M%S", time.gmtime())
            dest = ARCHIVE_DIR / f"discarded_{_safe_id(trajectory_id)}_{stamp}.json"
            shutil.move(str(p), str(dest))
            archived_to = _rel_path_str(dest)

        meta = _load_meta()
        # Strip discarded trajectory from all saved ensemble sets
        cleaned_ensembles = []
        for ens in meta.get("ensembles") or []:
            members = [tid for tid in (ens.get("trajectoryIds") or []) if tid != trajectory_id]
            ens["trajectoryIds"] = members
            cleaned_ensembles.append(ens)
        meta["ensembles"] = cleaned_ensembles
        if meta.get("activeTrajectoryId") == trajectory_id:
            meta["activeTrajectoryId"] = None
        _save_meta(meta)

        active_traj, trajs, meta = _ensure_active_trajectory_unlocked()
        _refresh_fleet_report_unlocked()
        return {
            "ok": True,
            "discardedId": trajectory_id,
            "archivedTo": archived_to,
            "activeTrajectoryId": active_traj["id"],
            "trajectories": trajs,
            "ensembles": meta["ensembles"],
        }


def append_vote_record(payload: dict[str, Any]) -> dict[str, Any]:
    ensure_data_dirs()
    with _FILE_LOCK:
        active_traj, trajs, _ = _ensure_active_trajectory_unlocked()
        target_id = payload.get("trajectoryId") or active_traj["id"]
        by_id = {t["id"]: t for t in trajs}
        traj = by_id.get(target_id, active_traj)

        record = {
            "serverTs": time.time(),
            "isoTime": _now_iso(),
            "trajectoryId": traj["id"],
            **payload,
        }
        votes = list(traj.get("votes") or [])
        votes.append(record)
        traj["votes"] = votes
        traj["updatedAt"] = record["isoTime"]
        if payload.get("learnerSummary"):
            traj["summary"] = payload["learnerSummary"]
        _traj_file(traj["id"]).write_text(json.dumps(traj, indent=2), encoding="utf-8")

        # Append to jsonl audit stream as well
        with VOTES_PATH.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, separators=(",", ":")) + "\n")

        fleet = _refresh_fleet_report_unlocked()
        traj_summary = summarize_votes(votes, traj.get("summary"))
        return {
            "ok": True,
            "trajectoryId": traj["id"],
            "totalVotes": traj_summary["totalVotes"],
            "voteCounts": traj_summary["voteCounts"],
            "fleetTrajectoryCount": fleet["trajectoryCount"],
        }


def undo_last_vote(trajectory_id: str | None = None) -> dict[str, Any]:
    with _FILE_LOCK:
        active_traj, trajs, _ = _ensure_active_trajectory_unlocked()
        target_id = trajectory_id or active_traj["id"]
        by_id = {t["id"]: t for t in trajs}
        traj = by_id.get(target_id, active_traj)
        votes = list(traj.get("votes") or [])
        removed = votes.pop() if votes else None
        traj["votes"] = votes
        traj["updatedAt"] = _now_iso()
        _traj_file(traj["id"]).write_text(json.dumps(traj, indent=2), encoding="utf-8")
        _refresh_fleet_report_unlocked()
        return {"ok": True, "trajectoryId": traj["id"], "remainingVotes": len(votes), "undone": removed is not None}


def save_ensemble_set(payload: dict[str, Any]) -> dict[str, Any]:
    with _FILE_LOCK:
        _, trajs, meta = _ensure_active_trajectory_unlocked()
        valid_ids = {t["id"] for t in trajs}
        member_ids = [tid for tid in (payload.get("trajectoryIds") or []) if tid in valid_ids]
        if not member_ids:
            return {"ok": False, "error": "Select at least one valid trajectory for the ensemble"}

        ens_id = _safe_id(payload.get("id") or f"ens_{int(time.time())}_{uuid.uuid4().hex[:4]}")
        name = (payload.get("name") or "").strip() or f"Ensemble ({len(member_ids)} trajs)"
        strategy = payload.get("strategy") if payload.get("strategy") in ("specialist", "consensus", "committee") else "specialist"
        freeze = bool(payload.get("freezeWeights", True))

        ensembles = list(meta.get("ensembles") or [])
        entry = {
            "id": ens_id,
            "name": name[:64],
            "trajectoryIds": member_ids,
            "strategy": strategy,
            "freezeWeights": freeze,
            "updatedAt": _now_iso(),
        }
        replaced = False
        for idx, existing in enumerate(ensembles):
            if existing.get("id") == ens_id:
                ensembles[idx] = entry
                replaced = True
                break
        if not replaced:
            ensembles.append(entry)

        meta["ensembles"] = ensembles
        meta["activeEnsembleId"] = ens_id
        _save_meta(meta)
        _refresh_fleet_report_unlocked()
        return {"ok": True, "ensemble": entry, "ensembles": ensembles}


def delete_ensemble_set(ensemble_id: str) -> dict[str, Any]:
    with _FILE_LOCK:
        meta = _load_meta()
        ensembles = [e for e in (meta.get("ensembles") or []) if e.get("id") != ensemble_id]
        meta["ensembles"] = ensembles
        if meta.get("activeEnsembleId") == ensemble_id:
            meta["activeEnsembleId"] = None
        _save_meta(meta)
        _refresh_fleet_report_unlocked()
        return {"ok": True, "ensembles": ensembles}


def save_learner_report(payload: dict[str, Any]) -> dict[str, Any]:
    ensure_data_dirs()
    with _FILE_LOCK:
        if TRAJ_DIR.exists() and any(TRAJ_DIR.glob("*.json")):
            active_traj, trajs, _ = _ensure_active_trajectory_unlocked()
            target_id = payload.get("trajectoryId") or active_traj["id"]
            by_id = {t["id"]: t for t in trajs}
            traj = by_id.get(target_id, active_traj)
            traj["summary"] = payload
            traj["updatedAt"] = _now_iso()
            _traj_file(traj["id"]).write_text(json.dumps(traj, indent=2), encoding="utf-8")
            fleet = _refresh_fleet_report_unlocked()
            return {"ok": True, "totalVotes": fleet["totalVotes"], "reportPath": _rel_path_str(REPORT_PATH)}
        votes = load_votes()
        report = summarize_votes(votes, payload)
        REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return {"ok": True, "totalVotes": report["totalVotes"], "reportPath": _rel_path_str(REPORT_PATH)}


def archive_and_reset_votes(trajectory_id: str | None = None) -> dict[str, Any]:
    ensure_data_dirs()
    if trajectory_id:
        return discard_trajectory(trajectory_id)
    archived_to = None
    with _FILE_LOCK:
        if VOTES_PATH.exists() and VOTES_PATH.stat().st_size > 0:
            stamp = time.strftime("%Y%m%d_%H%M%S", time.gmtime())
            dest = ARCHIVE_DIR / f"rlxf_drone_votes_{stamp}.jsonl"
            shutil.copy2(VOTES_PATH, dest)
            archived_to = _rel_path_str(dest)
            VOTES_PATH.write_text("", encoding="utf-8")
        if TRAJ_DIR.exists():
            for p in TRAJ_DIR.glob("*.json"):
                stamp = time.strftime("%Y%m%d_%H%M%S", time.gmtime())
                dest = ARCHIVE_DIR / f"{p.stem}_{stamp}.json"
                shutil.move(str(p), str(dest))
                archived_to = _rel_path_str(dest)
        empty_report = summarize_votes([], None)
        REPORT_PATH.write_text(json.dumps(empty_report, indent=2), encoding="utf-8")
    return {"ok": True, "archivedTo": archived_to}


class SpirographRLXFHandler(SimpleHTTPRequestHandler):
    """Static file handler + JSON REST endpoints under /api/rlxf/*."""

    def __init__(self, *args: Any, directory: str | None = None, **kwargs: Any) -> None:
        super().__init__(*args, directory=directory or str(ROOT_DIR), **kwargs)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def _send_json(self, data: dict[str, Any], status: int = HTTPStatus.OK) -> None:
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any] | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0 or length > 4_000_000:
            return {}
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else None
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/rlxf/state":
            self._send_json(get_full_state())
            return

        if parsed.path == "/api/rlxf/status":
            state = get_full_state()
            report = load_report()
            active_id = state["activeTrajectoryId"]
            active_votes = next((len(t.get("votes") or []) for t in state["trajectories"] if t["id"] == active_id), 0)
            self._send_json({"ok": True, "totalVotes": active_votes, "state": state, "report": report})
            return

        if parsed.path == "/api/rlxf/history":
            state = get_full_state()
            active_id = state["activeTrajectoryId"]
            active_votes = next((t.get("votes") or [] for t in state["trajectories"] if t["id"] == active_id), [])
            self._send_json({"ok": True, "activeTrajectoryId": active_id, "votes": active_votes, "report": load_report()})
            return

        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/rlxf/"):
            self._send_json({"ok": False, "error": "Unknown endpoint"}, HTTPStatus.NOT_FOUND)
            return

        payload = self._read_json_body()
        if payload is None:
            self._send_json({"ok": False, "error": "Invalid JSON body"}, HTTPStatus.BAD_REQUEST)
            return

        route = parsed.path
        if route == "/api/rlxf/vote":
            self._send_json(append_vote_record(payload))
        elif route == "/api/rlxf/vote/undo":
            self._send_json(undo_last_vote(payload.get("trajectoryId")))
        elif route == "/api/rlxf/trajectory/create":
            self._send_json(create_trajectory(payload))
        elif route == "/api/rlxf/trajectory/select":
            self._send_json(select_trajectory(str(payload.get("trajectoryId", ""))))
        elif route == "/api/rlxf/trajectory/rename":
            self._send_json(rename_trajectory(str(payload.get("trajectoryId", "")), str(payload.get("name", ""))))
        elif route == "/api/rlxf/trajectory/discard":
            self._send_json(discard_trajectory(str(payload.get("trajectoryId", ""))))
        elif route == "/api/rlxf/ensemble/save":
            self._send_json(save_ensemble_set(payload))
        elif route == "/api/rlxf/ensemble/delete":
            self._send_json(delete_ensemble_set(str(payload.get("ensembleId", ""))))
        elif route == "/api/rlxf/vibe/save":
            self._send_json(save_vibe_snapshot(payload))
        elif route == "/api/rlxf/vibe/delete":
            self._send_json(delete_vibe_snapshot(str(payload.get("vibeId", ""))))
        elif route == "/api/rlxf/report":
            self._send_json(save_learner_report(payload))
        elif route == "/api/rlxf/reset":
            self._send_json(archive_and_reset_votes(payload.get("trajectoryId")))
        else:
            self._send_json({"ok": False, "error": f"Unknown RLXF route: {route}"}, HTTPStatus.NOT_FOUND)


def create_server(host: str = "0.0.0.0", port: int = 8000) -> ThreadingHTTPServer:
    ensure_data_dirs()
    ThreadingHTTPServer.allow_reuse_address = True
    return ThreadingHTTPServer((host, port), SpirographRLXFHandler)


def main() -> None:
    parser = argparse.ArgumentParser(description="Spirograph + Multi-Trajectory RLXF Server")
    parser.add_argument("--host", default="0.0.0.0", help="Bind host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=8000, help="Bind port (default: 8000)")
    args = parser.parse_args()

    srv = create_server(args.host, args.port)
    print(f"Serving Spirograph + RLXF Multi-Trajectory API on http://localhost:{args.port}/ (data -> {DATA_DIR})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
