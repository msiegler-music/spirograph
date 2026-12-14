/**
 * Floating RLXF Active Learning HUD Controller for Tanpura / Shruti X-Y Laser Drone.
 *
 * Capabilities:
 *  - Multi-Objective SOUND + IMAGE + GALVO SAFETY active learning:
 *      * Joint votes:  👎 Both Meh [1/↓], 👍 AV Cool [2/↑], 🔥 AV Peak [3/↵]
 *      * Split votes:  👁️ Img👍 Snd👎 [I], 🎵 Snd👍 Img👎 [M] (preserves winning modality, fixes losing one!)
 *      * Vetoes:       ⚡ Slew Trip [S/Spc] (<36ms rescue), 📐 Jaggy [J], 🌀 Disjoint [D], 🙉 Harsh Snd [H]
 *      * AV Focus:     1-click Pareto balance cycle (⚖️ 50/50 AV ↔ 👁️ Image 85% ↔ 🎵 Sound 85%)
 *  - 100% Isolated Trajectories across sessions:
 *      * Switch, + New (clean aesthetic slate), ⑂ Fork, ↶ Undo [Z], or 🗑 Drop hated trajectories
 *  - Multi-Session Ensemble Sets:
 *      * Combine selected isolated specialists across sessions and deal via Specialist Cycle,
 *        Consensus Pareto Intersection, or Query-by-Committee (with optional 🔒 Freeze Weights)
 *  - Zero-allocation 60fps Oscilloscope Micro-Canvas (`PREV ──●──▶ NEXT` morph + Live Slew/Limit bar)
 */

import { DroneTrajectoryEnsemble, clonePatch } from '../rlxf/droneActiveLearner.js';

const AV_MODES = [
  { balance: 0.50, label: '⚖️ AV 50/50' },
  { balance: 0.85, label: '👁️ Image 85%' },
  { balance: 0.15, label: '🎵 Sound 85%' },
];

export function initDroneRlxfUI({
  captureFullState,
  applyFullState,
  telemetryMonitor,
  seedPatches = [],
  patchManager,
  ensureAudioStarted,
  isAudioPlaying,
}) {
  const initialPatch = captureFullState();
  const fleet = new DroneTrajectoryEnsemble({ initialPatch, seedPatches });

  let avModeIdx = 0;
  let savedEnsembles = [];
  let ensembleModeActive = false;
  let ensembleMemberIds = new Set();
  let ensembleStrategy = 'specialist';
  let freezeEnsembleWeights = true;
  let lastDealtSourceId = null;
  let lastDealtLabel = '';

  // Build Dock DOM
  const dock = document.createElement('section');
  dock.id = 'rlxf-dock';
  dock.innerHTML = `
    <!-- Drawer 1: 39-Variable Pin & Dual Image/Sound Driver Matrix -->
    <div id="rlxf-vars-drawer" class="rlxf-drawer">
      <div class="rlxf-drawer-head">
        <span><b>39-Var Active Path: 👁️Img / 🎵Snd Drivers</b> (Gain &le; <span id="rlxf-ceil-lbl">${fleet.gainCeiling.toFixed(2)}</span>)</span>
        <div style="display:flex;gap:5px;">
          <button type="button" class="rlxf-foot-btn" id="rlxf-unpin-rig-btn" title="Toggle InvX / InvY / SwapXY pins">Toggle Rig Pins</button>
          <button type="button" class="rlxf-foot-btn" id="rlxf-close-vars-btn">Close</button>
        </div>
      </div>
      <div class="rlxf-vars-grid" id="rlxf-vars-grid"></div>
    </div>

    <!-- Drawer 2: Multi-Session Isolated Trajectories & Ensemble Set Builder -->
    <div id="rlxf-ens-drawer" class="rlxf-drawer">
      <div class="rlxf-drawer-head">
        <span><b>Multi-Session Ensemble Sets</b> (Isolated Trajectory Specialists)</span>
        <button type="button" class="rlxf-foot-btn" id="rlxf-close-ens-btn">Close</button>
      </div>
      <div class="rlxf-ens-list" id="rlxf-ens-list"></div>
      <div class="rlxf-ens-controls">
        <label style="font-size:10px;color:var(--text-muted);">Strategy:</label>
        <select id="rlxf-ens-strategy">
          <option value="specialist" selected>Specialist Deal (Cycle Pure Bangers)</option>
          <option value="consensus">Consensus Pareto (Joint Intersection)</option>
          <option value="committee">Query-by-Committee (Max Disagreement)</option>
        </select>
        <label style="font-size:10px;display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:#bceeff;">
          <input type="checkbox" id="rlxf-ens-freeze" checked />
          <span>🔒 Freeze Weights</span>
        </label>
        <button type="button" class="rlxf-foot-btn" id="rlxf-ens-toggle-btn">Engage Ensemble</button>
      </div>
      <div class="rlxf-ens-controls" style="margin-top:6px;">
        <input type="text" id="rlxf-ens-name" placeholder="Ensemble Set name…" style="flex:1;min-width:120px;" />
        <button type="button" class="rlxf-foot-btn" id="rlxf-ens-save-btn">Save Set</button>
        <select id="rlxf-ens-saved-list" style="min-width:130px;"></select>
        <button type="button" class="rlxf-foot-btn" id="rlxf-ens-load-btn">Load Set</button>
        <button type="button" class="rlxf-foot-btn" id="rlxf-ens-del-btn">Del</button>
      </div>
    </div>

    <!-- Main Dock Header -->
    <div class="rlxf-header">
      <div class="rlxf-title-wrap">
        <span class="rlxf-title">RLXF Active</span>
        <span class="rlxf-phase-badge" id="rlxf-phase-badge">SEEDING ANCHOR</span>
        <span class="rlxf-sync-pill" id="rlxf-sync-pill">● Connecting…</span>
      </div>
      <div class="rlxf-head-actions">
        <button type="button" class="rlxf-foot-btn" id="rlxf-av-mode-btn" title="Cycle Pareto objective balance between Image and Sound">⚖️ AV 50/50</button>
        <button type="button" class="rlxf-foot-btn" id="rlxf-deal-btn" title="Deal next candidate [N]">Deal [N]</button>
        <button type="button" class="rlxf-foot-btn" id="rlxf-collapse-btn" title="Minimize dock">▾</button>
      </div>
    </div>

    <div class="rlxf-body">
      <!-- Isolated Trajectory Switcher / Rename / New / Fork / Undo / Drop Bar -->
      <div class="rlxf-traj-bar">
        <span style="font-size:10px;color:var(--text-muted);">TRAJ:</span>
        <select id="rlxf-traj-select" title="Switch between isolated learning trajectories"></select>
        <button type="button" class="rlxf-mini-btn" id="rlxf-traj-rename-btn" title="Rename active trajectory">✎</button>
        <button type="button" class="rlxf-mini-btn" id="rlxf-traj-new-btn" title="Start a clean isolated trajectory (carries over galvo slew safety limit)">+ New</button>
        <button type="button" class="rlxf-mini-btn" id="rlxf-traj-fork-btn" title="Fork current trajectory into a new isolated branch">⑂ Fork</button>
        <button type="button" class="rlxf-mini-btn" id="rlxf-traj-undo-btn" title="Undo last vote in this trajectory [Z]">↶ Undo [Z]</button>
        <button type="button" class="rlxf-mini-btn danger" id="rlxf-traj-drop-btn" title="Quarantine & discard this trajectory if you hate what it learned">🗑 Drop</button>
      </div>

      <!-- 60fps Zero-Allocation Morph & Slew Micro-Canvas -->
      <canvas id="rlxf-meter-canvas" width="580" height="42"></canvas>

      <!-- Convergence Gauge -->
      <div class="rlxf-conv-row">
        <span style="font-size:10px;color:var(--text-muted);width:76px;flex-shrink:0;">CONVERGENCE</span>
        <div class="rlxf-conv-track" title="76% threshold line (requires >=12 votes & >=70% pre-vote Oracle accuracy)">
          <div class="rlxf-conv-threshold"></div>
          <div class="rlxf-conv-fill" id="rlxf-conv-fill"></div>
        </div>
        <span class="rlxf-conv-pct" id="rlxf-conv-pct">0% · 0v</span>
      </div>

      <div class="rlxf-pillars">
        <span id="rlxf-pil-oracle">Oracle: warming</span>
        <span id="rlxf-pil-uncert">Collapse: 0%</span>
        <span id="rlxf-pil-cov">36-Var Path: 0%</span>
        <span id="rlxf-pil-slew">Slew Limit: 2.65 kFS/s</span>
      </div>

      <div class="rlxf-diffs" id="rlxf-diffs">
        <span class="rlxf-diff-chip">Vote on current anchor or press <b>Deal [N]</b> to walk 39D AV space</span>
      </div>

      <!-- Row 1: Joint & Split Sound/Image Votes -->
      <div class="rlxf-vote-grid">
        <button type="button" class="rlxf-btn" data-vote="meh" title="Both Image & Sound are meh [1 or ↓]">
          <span>👎 Both Meh</span><span class="kbd">[1 / ↓]</span>
        </button>
        <button type="button" class="rlxf-btn pos" data-vote="cool" title="Cool Laser Image AND Cool Sound [2 or ↑]">
          <span>👍 AV Cool</span><span class="kbd">[2 / ↑]</span>
        </button>
        <button type="button" class="rlxf-btn peak" data-vote="peak" title="Pareto Peak: Incredible Sound & Image! [3 or Enter]">
          <span>🔥 AV Peak</span><span class="kbd">[3 / ↵]</span>
        </button>
        <button type="button" class="rlxf-btn split" data-vote="img_only" title="Love the Laser Image, dislike the Sound — keeps geometry & mutates sound [I]">
          <span>👁️Img👍 Snd👎</span><span class="kbd">[I]</span>
        </button>
        <button type="button" class="rlxf-btn split" data-vote="snd_only" title="Love the Sound, dislike the Laser Image — keeps tuning/timbre & mutates geometry [M]">
          <span>🎵Snd👍 Img👎</span><span class="kbd">[M]</span>
        </button>
      </div>

      <!-- Row 2: Hardware & Modality Vetoes + A/B -->
      <div class="rlxf-vote-grid">
        <button type="button" class="rlxf-btn slew" data-vote="slew_trip" title="Instant <36ms emergency galvo retreat + lower slew limit [S or Space]">
          <span>⚡ Slew Trip</span><span class="kbd">[S / Spc]</span>
        </button>
        <button type="button" class="rlxf-btn warn" data-vote="jaggy" title="Laser shape is too sharp/jaggy [J]">
          <span>📐 Jaggy Img</span><span class="kbd">[J]</span>
        </button>
        <button type="button" class="rlxf-btn warn" data-vote="disjoint" title="Laser shape is disjoint/non-closing [D]">
          <span>🌀 Disjoint</span><span class="kbd">[D]</span>
        </button>
        <button type="button" class="rlxf-btn warn" data-vote="harsh_snd" title="Sound is harsh, grating, or fatiguing [H]">
          <span>🙉 Harsh Snd</span><span class="kbd">[H]</span>
        </button>
        <button type="button" class="rlxf-btn" id="rlxf-ab-btn" title="Flip back & forth between PREV and NEXT [A]">
          <span>⇄ A/B Prev</span><span class="kbd">[A]</span>
        </button>
      </div>

      <!-- Footer: Auto-Cruise, Ensembles, Save Banger, 39-Var Weights -->
      <div class="rlxf-footer">
        <div style="display:flex;gap:5px;align-items:center;">
          <button type="button" class="rlxf-foot-btn cruise-btn" id="rlxf-cruise-btn" title="Endlessly glide through converged Pareto bangers (or active Ensemble)">
            ✦ Auto-Cruise
          </button>
          <button type="button" class="rlxf-foot-btn" id="rlxf-ens-btn" title="Build & deal from Multi-Session Ensemble Sets">
            🎛 Ensembles
          </button>
          <button type="button" class="rlxf-foot-btn" id="rlxf-save-banger-btn" title="Save current patch into Drone Patches dropdown">
            💾 Save Patch
          </button>
        </div>
        <div style="display:flex;gap:5px;align-items:center;">
          <button type="button" class="rlxf-foot-btn" id="rlxf-vars-btn" title="Inspect & pin/unpin all 39 variables + separate Image/Sound weights">
            🔒 39 Vars (👁️/🎵)
          </button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(dock);

  const meterCanvas = /** @type {HTMLCanvasElement} */ (document.getElementById('rlxf-meter-canvas'));
  const mCtx = meterCanvas.getContext('2d');
  const phaseBadgeEl = document.getElementById('rlxf-phase-badge');
  const syncPillEl = document.getElementById('rlxf-sync-pill');
  const convFillEl = document.getElementById('rlxf-conv-fill');
  const convPctEl = document.getElementById('rlxf-conv-pct');
  const pilOracleEl = document.getElementById('rlxf-pil-oracle');
  const pilUncertEl = document.getElementById('rlxf-pil-uncert');
  const pilCovEl = document.getElementById('rlxf-pil-cov');
  const pilSlewEl = document.getElementById('rlxf-pil-slew');
  const diffsEl = document.getElementById('rlxf-diffs');
  const abBtn = document.getElementById('rlxf-ab-btn');
  const cruiseBtn = document.getElementById('rlxf-cruise-btn');
  const ensBtn = document.getElementById('rlxf-ens-btn');
  const avModeBtn = document.getElementById('rlxf-av-mode-btn');
  const trajSelect = /** @type {HTMLSelectElement} */ (document.getElementById('rlxf-traj-select'));

  const varsDrawer = document.getElementById('rlxf-vars-drawer');
  const varsGrid = document.getElementById('rlxf-vars-grid');
  const ceilLbl = document.getElementById('rlxf-ceil-lbl');

  const ensDrawer = document.getElementById('rlxf-ens-drawer');
  const ensListEl = document.getElementById('rlxf-ens-list');
  const ensStrategySel = /** @type {HTMLSelectElement} */ (document.getElementById('rlxf-ens-strategy'));
  const ensFreezeCb = /** @type {HTMLInputElement} */ (document.getElementById('rlxf-ens-freeze'));
  const ensToggleBtn = document.getElementById('rlxf-ens-toggle-btn');
  const ensNameInp = /** @type {HTMLInputElement} */ (document.getElementById('rlxf-ens-name'));
  const ensSavedSel = /** @type {HTMLSelectElement} */ (document.getElementById('rlxf-ens-saved-list'));

  let transitionStartMs = performance.now();
  let morphTauPitch = 0.85;
  let morphTauPhase = 2.5;
  let settledWindowReset = true;
  let isComparingPrev = false;
  let isAutoCruising = false;
  let lastCruiseStepMs = 0;
  const CRUISE_INTERVAL_MS = 8500;
  let rescueTimerId = 0;
  let serverOnline = false;
  let lastConvPct = 0;

  function activeLearner() {
    return fleet.activeLearner;
  }

  function beginMorphTracking(targetPatch, isEmergency = false) {
    transitionStartMs = performance.now();
    if (isEmergency) {
      morphTauPitch = 0.012;
      morphTauPhase = 0.012;
    } else {
      const live = targetPatch.liveMode !== false;
      morphTauPitch = live ? Math.max(0.08, (targetPatch.glideSec ?? 2.5) * 0.35) : 0.02;
      morphTauPhase = Math.max(0.08, (targetPatch.phaseTauSec ?? 3.0) * 0.55);
    }
    settledWindowReset = false;
    isComparingPrev = false;
    abBtn.classList.remove('ab-active');
  }

  function renderTrajectorySelector() {
    trajSelect.innerHTML = '';
    for (const l of fleet.learners.values()) {
      const c = l.getConvergenceMetrics();
      const opt = document.createElement('option');
      opt.value = l.trajectoryId;
      const star = c.isConverged ? ' ✦' : '';
      opt.textContent = `${l.trajectoryName} (${c.votes}v · ${c.pct}%${star})`;
      if (l.trajectoryId === fleet.activeTrajectoryId) opt.selected = true;
      trajSelect.appendChild(opt);
    }
  }

  function renderDiffChips(customBanner = '') {
    const learner = activeLearner();
    diffsEl.innerHTML = '';

    if (ensembleModeActive && lastDealtLabel && !customBanner) {
      const srcChip = document.createElement('span');
      srcChip.className = 'rlxf-diff-chip';
      srcChip.style.borderColor = '#72d6ff';
      srcChip.style.color = '#ccf2ff';
      srcChip.textContent = `🎛 ${lastDealtLabel}`;
      diffsEl.appendChild(srcChip);
    }

    if (customBanner) {
      const chip = document.createElement('span');
      chip.className = 'rlxf-diff-chip';
      chip.style.borderColor = '#ff8a96';
      chip.style.color = '#ffd6db';
      chip.textContent = customBanner;
      diffsEl.appendChild(chip);
    } else {
      const diffs = learner.getTransitionDiffs(ensembleModeActive ? 3 : 4);
      if (diffs.length === 0) {
        const chip = document.createElement('span');
        chip.className = 'rlxf-diff-chip';
        chip.textContent = 'Anchor ready — cast Sound/Image vote or Deal [N]';
        diffsEl.appendChild(chip);
      } else {
        for (const d of diffs) {
          const modIcon = d.modality === 'sound' ? '🎵' : d.modality === 'image' ? '👁️' : '';
          const chip = document.createElement('span');
          chip.className = 'rlxf-diff-chip';
          chip.textContent = `${modIcon}${d.label}: ${d.from}→${d.to}`;
          diffsEl.appendChild(chip);
        }
      }
    }

    if (learner.lastOracleFeedback) {
      const fb = learner.lastOracleFeedback;
      const toast = document.createElement('span');
      toast.className = `rlxf-oracle-toast${fb.hit ? ' hit' : ''}`;
      toast.textContent = fb.hit
        ? `Oracle 👁️${fb.imgProbPct}% 🎵${fb.sndProbPct}% · HIT ✦`
        : `Oracle 👁️${fb.imgProbPct}% 🎵${fb.sndProbPct}% · LEARN`;
      diffsEl.appendChild(toast);
    }
  }

  function updateConvergenceUI() {
    const learner = activeLearner();
    const c = learner.getConvergenceMetrics();
    const delta = c.pct - lastConvPct;
    lastConvPct = c.pct;

    if (ensembleModeActive) {
      phaseBadgeEl.textContent = `ENSEMBLE (${ensembleMemberIds.size})${freezeEnsembleWeights ? ' 🔒' : ''}`;
    } else {
      phaseBadgeEl.textContent = c.phase;
    }

    convFillEl.style.width = `${c.pct}%`;
    const deltaStr = delta > 0 && c.votes > 0 ? ` (+${delta}%)` : '';
    convPctEl.textContent = `${c.pct}% · ${c.votes}v${deltaStr}`;

    pilOracleEl.textContent = c.votes >= 2 ? `Oracle: ${c.oracleAccuracyPct}%` : 'Oracle: warming';
    pilUncertEl.textContent = `Collapse: ${c.uncertaintyCollapsePct}%`;
    pilCovEl.textContent = `${c.unpinnedCount}-Var Path: ${c.variableCoveragePct}%`;
    pilSlewEl.textContent = `Slew Limit: ${c.learnedSlewLimitKfs.toFixed(2)} kFS/s`;

    dock.classList.toggle('converged', c.isConverged && !ensembleModeActive);
    dock.classList.toggle('ensemble-active', ensembleModeActive);
    ensBtn.classList.toggle('ens-on', ensembleModeActive);

    renderTrajectorySelector();
    if (varsDrawer.classList.contains('open')) renderVarsDrawer();
    if (ensDrawer.classList.contains('open')) renderEnsembleDrawer();
  }

  function renderVarsDrawer() {
    const learner = activeLearner();
    ceilLbl.textContent = fleet.gainCeiling.toFixed(2);
    const drivers = learner.getVariableDrivers();
    varsGrid.innerHTML = '';
    for (const d of drivers) {
      const row = document.createElement('div');
      row.className = `rlxf-var-item${d.pinned ? ' pinned' : ''}`;

      const lbl = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = d.pinned;
      cb.title = 'Check to PIN variable; uncheck so Active Learner explores it';
      cb.addEventListener('change', () => {
        fleet.setPinnedAll(d.key, cb.checked);
        updateConvergenceUI();
      });
      const txt = document.createElement('span');
      txt.textContent = `${d.pinned ? '🔒 ' : ''}${d.label}`;
      lbl.appendChild(cb);
      lbl.appendChild(txt);

      const wSpan = document.createElement('span');
      wSpan.className = 'rlxf-var-w';
      const iw = d.imageWeight;
      const sw = d.soundWeight;
      const iCls = iw > 0.08 ? 'pos' : iw < -0.08 ? 'neg' : '';
      const sCls = sw > 0.08 ? 'pos' : sw < -0.08 ? 'neg' : '';
      wSpan.innerHTML = `<span class="${iCls}">👁${iw >= 0 ? '+' : ''}${iw.toFixed(1)}</span> <span class="${sCls}">🎵${sw >= 0 ? '+' : ''}${sw.toFixed(1)}</span>`;
      wSpan.title = `Image weight: ${iw.toFixed(3)} | Sound weight: ${sw.toFixed(3)} | Safety: ${d.safetyWeight.toFixed(3)} | Coverage: ${d.coveragePct}%`;

      row.appendChild(lbl);
      row.appendChild(wSpan);
      varsGrid.appendChild(row);
    }
  }

  function renderEnsembleDrawer() {
    ensListEl.innerHTML = '';
    for (const l of fleet.learners.values()) {
      const c = l.getConvergenceMetrics();
      if (ensembleMemberIds.size === 0 && l.trajectoryId === fleet.activeTrajectoryId) {
        ensembleMemberIds.add(l.trajectoryId);
      }
      const item = document.createElement('div');
      item.className = 'rlxf-ens-member';

      const left = document.createElement('label');
      left.style.cssText = 'display:inline-flex;align-items:center;gap:6px;cursor:pointer;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = ensembleMemberIds.has(l.trajectoryId);
      cb.addEventListener('change', () => {
        if (cb.checked) ensembleMemberIds.add(l.trajectoryId);
        else ensembleMemberIds.delete(l.trajectoryId);
        updateConvergenceUI();
      });
      const title = document.createElement('span');
      title.textContent = `${l.trajectoryName} — ${c.votes} votes · ${c.pct}% ${c.isConverged ? '✦ CONVERGED' : c.phase}`;
      left.appendChild(cb);
      left.appendChild(title);

      const right = document.createElement('span');
      right.style.cssText = 'font-size:10px;color:var(--text-muted);';
      right.textContent = `Slew ≤ ${c.learnedSlewLimitKfs.toFixed(2)}`;

      item.appendChild(left);
      item.appendChild(right);
      ensListEl.appendChild(item);
    }

    ensStrategySel.value = ensembleStrategy;
    ensFreezeCb.checked = freezeEnsembleWeights;
    ensToggleBtn.textContent = ensembleModeActive ? 'Disable Ensemble' : 'Engage Ensemble';
    ensToggleBtn.classList.toggle('ens-on', ensembleModeActive);

    // Populate saved multi-session Ensemble Sets
    ensSavedSel.innerHTML = '';
    if (savedEnsembles.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- No saved sets --';
      ensSavedSel.appendChild(opt);
    } else {
      for (const ens of savedEnsembles) {
        const opt = document.createElement('option');
        opt.value = ens.id;
        opt.textContent = `${ens.name} (${(ens.trajectoryIds || []).length})`;
        ensSavedSel.appendChild(opt);
      }
    }
  }

  async function apiPost(route, payload) {
    try {
      const res = await fetch(route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        serverOnline = true;
        syncPillEl.classList.add('online');
        return await res.json();
      }
    } catch {
      serverOnline = false;
      syncPillEl.textContent = '○ Local Mode';
      syncPillEl.classList.remove('online');
    }
    return null;
  }

  async function dealNextCandidate(mode = 'active') {
    if (!isAudioPlaying()) {
      await ensureAudioStarted();
    }
    let nextPatch;
    if (ensembleModeActive && ensembleMemberIds.size > 0) {
      const dealt = fleet.dealFromEnsemble({
        memberIds: Array.from(ensembleMemberIds),
        strategy: /** @type {any} */ (ensembleStrategy),
        mode: isAutoCruising ? 'exploit' : mode,
      });
      nextPatch = dealt.patch;
      lastDealtSourceId = dealt.sourceTrajectoryId;
      lastDealtLabel = dealt.sourceTrajectoryName;
    } else {
      nextPatch = activeLearner().proposePatch({ mode, commit: true });
      lastDealtSourceId = activeLearner().trajectoryId;
      lastDealtLabel = '';
    }
    applyFullState(nextPatch, { emergencySnap: false });
    beginMorphTracking(nextPatch, false);
    renderDiffChips();
    updateConvergenceUI();
  }

  async function handleVote(voteKey) {
    if (rescueTimerId) {
      clearTimeout(rescueTimerId);
      rescueTimerId = 0;
    }

    // Determine which isolated trajectory receives this vote (or skip weight mutation if Ensemble Freeze is ON!)
    const targetLearner = (ensembleModeActive && lastDealtSourceId && fleet.learners.has(lastDealtSourceId))
      ? fleet.learners.get(lastDealtSourceId)
      : activeLearner();

    const votedPatch = clonePatch(activeLearner().currentPatch);
    const telemSnap = telemetryMonitor.snapshotForVote();

    // Hardware slew trips ALWAYS update safety ceiling even when frozen so galvos stay protected!
    const shouldUpdateModel = !ensembleModeActive || !freezeEnsembleWeights || voteKey === 'slew_trip';

    if (shouldUpdateModel && targetLearner) {
      const voteRecord = targetLearner.recordVote(voteKey, votedPatch, telemSnap);
      updateConvergenceUI();
      const res = await apiPost('/api/rlxf/vote', {
        trajectoryId: targetLearner.trajectoryId,
        ...voteRecord,
        learnerSummary: targetLearner.buildSummaryReport(),
      });
      if (res && res.ok) {
        syncPillEl.textContent = `● Synced (${fleet.learners.size}T)`;
      }
    } else {
      renderDiffChips(`🔒 Frozen Ensemble audition (${voteKey}) — dealing next…`);
    }

    if (voteKey === 'slew_trip') {
      const safeRescue = (targetLearner || activeLearner()).getEmergencySafePatch();
      applyFullState(safeRescue, { emergencySnap: true });
      beginMorphTracking(safeRescue, true);
      dock.classList.add('slew-alert');
      renderDiffChips(`⚡ SLEW RESCUE (<36ms) → Limit ${(targetLearner || activeLearner()).learnedSlewLimitKfs.toFixed(2)} kFS/s`);

      rescueTimerId = window.setTimeout(() => {
        dock.classList.remove('slew-alert');
        rescueTimerId = 0;
        dealNextCandidate(isAutoCruising ? 'exploit' : 'active');
      }, 1050);
      return;
    }

    await dealNextCandidate(isAutoCruising ? 'exploit' : 'active');
  }

  // --- Bind Vote Buttons ---
  dock.querySelectorAll('[data-vote]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.getAttribute('data-vote');
      if (v) handleVote(v);
    });
  });

  // --- Pareto AV Focus Mode Cycle (50/50 AV <-> 85% Image <-> 85% Sound) ---
  avModeBtn.addEventListener('click', () => {
    avModeIdx = (avModeIdx + 1) % AV_MODES.length;
    const mode = AV_MODES[avModeIdx];
    avModeBtn.textContent = mode.label;
    fleet.setAvBalanceAll(mode.balance);
    updateConvergenceUI();
    renderDiffChips(`Objective focus → ${mode.label}`);
  });

  // --- Isolated Trajectory Controls (Select / + New / Fork / Undo / Drop) ---
  trajSelect.addEventListener('change', async () => {
    const id = trajSelect.value;
    fleet.selectTrajectory(id);
    ensembleModeActive = false;
    lastConvPct = activeLearner().getConvergenceMetrics().pct;
    updateConvergenceUI();
    renderDiffChips(`Switched to isolated "${activeLearner().trajectoryName}"`);
    await apiPost('/api/rlxf/trajectory/select', { trajectoryId: id });
  });

  document.getElementById('rlxf-traj-rename-btn').addEventListener('click', async () => {
    const cur = activeLearner();
    const entered = window.prompt('Rename isolated trajectory:', cur.trajectoryName);
    if (entered === null) return;
    const clean = entered.trim();
    if (!clean) return;
    cur.trajectoryName = clean;
    await apiPost('/api/rlxf/trajectory/rename', { trajectoryId: cur.trajectoryId, name: clean });
    updateConvergenceUI();
    renderDiffChips(`✎ Renamed trajectory to "${clean}"`);
  });

  document.getElementById('rlxf-traj-new-btn').addEventListener('click', async () => {
    const curSlew = activeLearner().learnedSlewLimitKfs;
    const anchor = captureFullState();
    const nextNum = fleet.learners.size + 1;
    const suggested = `Trajectory #${nextNum}`;
    const entered = window.prompt('Name for new isolated trajectory (starts with 0 votes):', suggested);
    if (entered === null) return;
    const chosenName = entered.trim() || suggested;
    const res = await apiPost('/api/rlxf/trajectory/create', {
      name: chosenName,
      inheritSlewLimitKfs: curSlew,
      anchorPatch: anchor,
      activate: true,
    });
    const trajObj = res && res.trajectory
      ? res.trajectory
      : { id: `traj_${Date.now().toString(36)}`, name: chosenName, inheritedSlewLimitKfs: curSlew, anchorPatch: anchor, votes: [] };
    fleet.upsertTrajectory(trajObj);
    fleet.selectTrajectory(trajObj.id);
    ensembleModeActive = false;
    lastConvPct = 0;
    updateConvergenceUI();
    renderDiffChips(`✨ Started clean isolated "${trajObj.name}" (0 votes · Slew limit ${curSlew.toFixed(2)} kept)`);
  });

  document.getElementById('rlxf-traj-fork-btn').addEventListener('click', async () => {
    const src = activeLearner();
    const nextNum = fleet.learners.size + 1;
    const baseLabel = src.trajectoryName.replace(/\s*\(Fork.*$/i, '');
    const suggested = `Trajectory #${nextNum} (from ${baseLabel})`;
    const entered = window.prompt('Name for forked isolated trajectory:', suggested);
    if (entered === null) return;
    const chosenName = entered.trim() || suggested;
    const res = await apiPost('/api/rlxf/trajectory/create', {
      name: chosenName,
      forkFromId: src.trajectoryId,
      inheritSlewLimitKfs: src.learnedSlewLimitKfs,
      anchorPatch: clonePatch(src.currentPatch),
      activate: true,
    });
    const trajObj = res && res.trajectory
      ? res.trajectory
      : {
          id: `traj_fork_${Date.now().toString(36)}`,
          name: chosenName,
          inheritedSlewLimitKfs: src.learnedSlewLimitKfs,
          anchorPatch: clonePatch(src.currentPatch),
          votes: src.votes.map((v) => ({ vote: v.vote, patch: clonePatch(v.patch), telemetry: v.telemetry })),
        };
    fleet.upsertTrajectory(trajObj);
    fleet.selectTrajectory(trajObj.id);
    ensembleModeActive = false;
    updateConvergenceUI();
    renderDiffChips(`⑂ Forked into isolated "${trajObj.name}" (${trajObj.votes.length} votes copied)`);
  });

  async function handleUndo() {
    const l = activeLearner();
    if (!l.undoLastVote()) {
      renderDiffChips('No votes to undo in this trajectory');
      return;
    }
    await apiPost('/api/rlxf/vote/undo', { trajectoryId: l.trajectoryId });
    applyFullState(l.currentPatch, { emergencySnap: false });
    beginMorphTracking(l.currentPatch, false);
    updateConvergenceUI();
    renderDiffChips(`↶ Undid last vote (${l.votes.length} votes remaining)`);
  }
  document.getElementById('rlxf-traj-undo-btn').addEventListener('click', handleUndo);

  document.getElementById('rlxf-traj-drop-btn').addEventListener('click', async () => {
    const hated = activeLearner();
    const hatedName = hated.trajectoryName;
    const hatedId = hated.trajectoryId;
    ensembleMemberIds.delete(hatedId);

    const res = await apiPost('/api/rlxf/trajectory/discard', { trajectoryId: hatedId });
    if (res && res.ok && Array.isArray(res.trajectories)) {
      savedEnsembles = res.ensembles || savedEnsembles;
      fleet.hydrateFleet({ trajectories: res.trajectories, activeTrajectoryId: res.activeTrajectoryId });
    } else {
      fleet.discardTrajectory(hatedId);
    }
    fleet.setAvBalanceAll(AV_MODES[avModeIdx].balance);
    applyFullState(activeLearner().currentPatch, { emergencySnap: false });
    beginMorphTracking(activeLearner().currentPatch, false);
    lastConvPct = activeLearner().getConvergenceMetrics().pct;
    updateConvergenceUI();
    renderDiffChips(`🗑 Quarantined "${hatedName}" — zero weights kept! Active: "${activeLearner().trajectoryName}"`);
  });

  // --- Ensemble Drawer Controls ---
  ensBtn.addEventListener('click', () => {
    varsDrawer.classList.remove('open');
    const open = ensDrawer.classList.toggle('open');
    if (open) renderEnsembleDrawer();
  });
  document.getElementById('rlxf-close-ens-btn').addEventListener('click', () => {
    ensDrawer.classList.remove('open');
  });
  ensStrategySel.addEventListener('change', () => {
    ensembleStrategy = ensStrategySel.value;
  });
  ensFreezeCb.addEventListener('change', () => {
    freezeEnsembleWeights = ensFreezeCb.checked;
    updateConvergenceUI();
  });
  ensToggleBtn.addEventListener('click', async () => {
    if (!ensembleModeActive && ensembleMemberIds.size === 0) {
      ensembleMemberIds.add(fleet.activeTrajectoryId);
    }
    ensembleModeActive = !ensembleModeActive;
    updateConvergenceUI();
    if (ensembleModeActive) {
      await dealNextCandidate('exploit');
    } else {
      renderDiffChips(`Returned to single trajectory "${activeLearner().trajectoryName}"`);
    }
  });

  document.getElementById('rlxf-ens-save-btn').addEventListener('click', async () => {
    const ids = Array.from(ensembleMemberIds);
    if (ids.length === 0) {
      renderDiffChips('Check at least 1 trajectory to save an Ensemble Set');
      return;
    }
    const name = ensNameInp.value.trim() || `Ensemble (${ids.length} specialists)`;
    const res = await apiPost('/api/rlxf/ensemble/save', {
      name,
      trajectoryIds: ids,
      strategy: ensembleStrategy,
      freezeWeights: freezeEnsembleWeights,
    });
    if (res && res.ok) {
      savedEnsembles = res.ensembles || [];
    } else {
      savedEnsembles.push({
        id: `ens_local_${Date.now()}`,
        name,
        trajectoryIds: ids,
        strategy: ensembleStrategy,
        freezeWeights: freezeEnsembleWeights,
      });
    }
    ensembleModeActive = true;
    renderEnsembleDrawer();
    updateConvergenceUI();
    renderDiffChips(`🎛 Saved multi-session Ensemble Set "${name}"`);
  });

  document.getElementById('rlxf-ens-load-btn').addEventListener('click', async () => {
    const id = ensSavedSel.value;
    const found = savedEnsembles.find((e) => e.id === id);
    if (!found) return;
    ensembleMemberIds = new Set((found.trajectoryIds || []).filter((tid) => fleet.learners.has(tid)));
    ensembleStrategy = found.strategy || 'specialist';
    freezeEnsembleWeights = found.freezeWeights !== false;
    ensembleModeActive = ensembleMemberIds.size > 0;
    ensNameInp.value = found.name || '';
    renderEnsembleDrawer();
    updateConvergenceUI();
    if (ensembleModeActive) {
      await dealNextCandidate('exploit');
    }
  });

  document.getElementById('rlxf-ens-del-btn').addEventListener('click', async () => {
    const id = ensSavedSel.value;
    if (!id) return;
    const res = await apiPost('/api/rlxf/ensemble/delete', { ensembleId: id });
    if (res && res.ok) {
      savedEnsembles = res.ensembles || [];
    } else {
      savedEnsembles = savedEnsembles.filter((e) => e.id !== id);
    }
    renderEnsembleDrawer();
  });

  // --- A/B, Deal, Minimize, Auto-Cruise, Save Patch, 39-Var Drawer ---
  function toggleAB() {
    const l = activeLearner();
    isComparingPrev = !isComparingPrev;
    abBtn.classList.toggle('ab-active', isComparingPrev);
    const target = isComparingPrev ? l.prevPatch : l.currentPatch;
    applyFullState(target, { emergencySnap: false });
    transitionStartMs = performance.now();
  }
  abBtn.addEventListener('click', toggleAB);

  document.getElementById('rlxf-deal-btn').addEventListener('click', () => {
    dealNextCandidate(isAutoCruising || ensembleModeActive ? 'exploit' : 'active');
  });

  const collapseBtn = document.getElementById('rlxf-collapse-btn');
  collapseBtn.addEventListener('click', () => {
    const collapsed = dock.classList.toggle('collapsed');
    collapseBtn.textContent = collapsed ? '▴' : '▾';
    if (collapsed) {
      varsDrawer.classList.remove('open');
      ensDrawer.classList.remove('open');
    }
  });

  cruiseBtn.addEventListener('click', async () => {
    isAutoCruising = !isAutoCruising;
    cruiseBtn.classList.toggle('cruise-on', isAutoCruising);
    cruiseBtn.textContent = isAutoCruising ? '✦ Cruising…' : '✦ Auto-Cruise';
    if (isAutoCruising) {
      lastCruiseStepMs = performance.now();
      await dealNextCandidate('exploit');
    }
  });

  document.getElementById('rlxf-save-banger-btn').addEventListener('click', async () => {
    const l = activeLearner();
    const c = l.getConvergenceMetrics();
    const patchToSave = clonePatch(l.currentPatch);
    const stamp = new Date().toTimeString().slice(0, 5).replace(':', '');
    const prefix = ensembleModeActive ? 'RLXF Ens' : l.trajectoryName.slice(0, 12);
    const patchName = `${prefix} #${c.votes || 1} (${stamp})`;
    if (patchManager && typeof patchManager.saveNamedPatch === 'function') {
      patchManager.saveNamedPatch(patchName, patchToSave);
    }
    renderDiffChips(`💾 Saved "${patchName}" to Drone Patches`);
    await apiPost('/api/rlxf/report', l.buildSummaryReport());
  });

  document.getElementById('rlxf-vars-btn').addEventListener('click', () => {
    ensDrawer.classList.remove('open');
    const open = varsDrawer.classList.toggle('open');
    if (open) renderVarsDrawer();
  });
  document.getElementById('rlxf-close-vars-btn').addEventListener('click', () => {
    varsDrawer.classList.remove('open');
  });
  document.getElementById('rlxf-unpin-rig-btn').addEventListener('click', () => {
    const nextPin = !activeLearner().pinned.invertX;
    fleet.setPinnedAll('invertX', nextPin);
    fleet.setPinnedAll('invertY', nextPin);
    fleet.setPinnedAll('swapXY', nextPin);
    renderVarsDrawer();
    updateConvergenceUI();
  });

  // --- Dark-Room Keyboard Shortcuts ---
  window.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    if (
      active &&
      ((active.tagName === 'INPUT' && /** @type {HTMLInputElement} */ (active).type === 'text') ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT')
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '1' || e.key === 'ArrowDown') {
      e.preventDefault();
      handleVote('meh');
    } else if (e.key === '2' || e.key === 'ArrowUp') {
      e.preventDefault();
      handleVote('cool');
    } else if (e.key === '3' || e.key === 'Enter') {
      e.preventDefault();
      handleVote('peak');
    } else if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      handleVote('img_only');
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      handleVote('snd_only');
    } else if (e.key === 's' || e.key === 'S' || e.key === ' ') {
      e.preventDefault();
      handleVote('slew_trip');
    } else if (e.key === 'j' || e.key === 'J') {
      e.preventDefault();
      handleVote('jaggy');
    } else if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      handleVote('disjoint');
    } else if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      handleVote('harsh_snd');
    } else if (e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      toggleAB();
    } else if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      dealNextCandidate(isAutoCruising || ensembleModeActive ? 'exploit' : 'active');
    } else if (e.key === 'z' || e.key === 'Z') {
      e.preventDefault();
      handleUndo();
    }
  });

  // --- Hydrate Multi-Session Isolated Trajectories & Ensembles from Python Server ---
  (async () => {
    try {
      const res = await fetch('/api/rlxf/state');
      if (res.ok) {
        const data = await res.json();
        serverOnline = true;
        if (Array.isArray(data.trajectories) && data.trajectories.length > 0) {
          fleet.hydrateFleet({
            trajectories: data.trajectories,
            activeTrajectoryId: data.activeTrajectoryId,
          });
          ensembleMemberIds = new Set([fleet.activeTrajectoryId]);
        }
        savedEnsembles = Array.isArray(data.ensembles) ? data.ensembles : [];
        syncPillEl.textContent = `● Synced (${fleet.learners.size}T)`;
        syncPillEl.classList.add('online');
        const restored = activeLearner();
        if (restored.votes.length > 0) {
          applyFullState(restored.lastSafePatch, { emergencySnap: false });
          renderDiffChips(`Restored ${restored.votes.length} votes from "${restored.trajectoryName}" — click Start Audio or Deal [N]`);
        }
        lastConvPct = restored.getConvergenceMetrics().pct;
        updateConvergenceUI();
      }
    } catch {
      serverOnline = false;
      syncPillEl.textContent = '○ Local Mode';
    }
  })();

  /**
   * Zero-allocation 60fps render hook called from drone.html's `requestAnimationFrame` loop.
   */
  function tickFrame(now, playing) {
    if (isAutoCruising && playing && now - lastCruiseStepMs >= CRUISE_INTERVAL_MS) {
      lastCruiseStepMs = now;
      dealNextCandidate('exploit');
    }

    if (dock.classList.contains('collapsed') || !mCtx) return;

    const elapsedSec = Math.max(0, (now - transitionStartMs) * 0.001);
    const pPitch = 1 - Math.exp(-elapsedSec / morphTauPitch);
    const pPhase = 1 - Math.exp(-elapsedSec / morphTauPhase);
    const rawMorph = 0.5 * pPitch + 0.5 * pPhase;
    const morphFrac = rawMorph > 0.995 ? 1 : rawMorph;

    if (!settledWindowReset && morphFrac >= 0.80) {
      settledWindowReset = true;
      telemetryMonitor.resetWindow();
    }

    const W = meterCanvas.width;
    const H = meterCanvas.height;
    mCtx.fillStyle = '#060a08';
    mCtx.fillRect(0, 0, W, H);

    // Row 1: PREV ──[═══●───]──▶ NEXT Morph & Settling Beam
    const trackX0 = 46;
    const trackX1 = W - 84;
    const trackLen = trackX1 - trackX0;
    const yTop = 12;

    mCtx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    mCtx.textBaseline = 'middle';
    mCtx.textAlign = 'left';
    mCtx.fillStyle = isComparingPrev ? '#ffe066' : '#7f998a';
    mCtx.fillText('PREV', 8, yTop);

    mCtx.fillStyle = '#132019';
    mCtx.fillRect(trackX0, yTop - 2, trackLen, 4);

    const beamPos = isComparingPrev ? 1 - morphFrac : morphFrac;
    const beadX = trackX0 + trackLen * beamPos;
    const settled = morphFrac >= 0.82 && !isComparingPrev;

    mCtx.fillStyle = isComparingPrev ? '#ffb84d' : ensembleModeActive ? '#72d6ff' : settled ? '#38ff7a' : '#2ee6a8';
    mCtx.fillRect(trackX0, yTop - 2, Math.max(2, beadX - trackX0), 4);

    mCtx.beginPath();
    mCtx.arc(beadX, yTop, 5, 0, 6.2831853);
    mCtx.fillStyle = settled ? (ensembleModeActive ? '#72d6ff' : '#38ff7a') : '#ffe066';
    mCtx.fill();

    mCtx.textAlign = 'right';
    if (isComparingPrev) {
      mCtx.fillStyle = '#ffb84d';
      mCtx.fillText('A/B: PREV', W - 8, yTop);
    } else if (settled) {
      mCtx.fillStyle = ensembleModeActive ? '#72d6ff' : '#38ff7a';
      mCtx.fillText('VOTE READY', W - 8, yTop);
    } else {
      mCtx.fillStyle = '#ffe066';
      mCtx.fillText('MORPHING…', W - 8, yTop);
    }

    // Row 2: Live Galvo Slew Bar + Learned Slew Ceiling Hairline
    const yBot = 31;
    mCtx.textAlign = 'left';
    mCtx.fillStyle = '#7f998a';
    mCtx.fillText('SLEW', 8, yBot);

    mCtx.fillStyle = '#132019';
    mCtx.fillRect(trackX0, yBot - 4, trackLen, 8);

    const limitKfs = activeLearner().learnedSlewLimitKfs;
    const scaleMax = Math.max(3.2, limitKfs * 1.42);
    const instFrac = Math.min(1, telemetryMonitor.live.instSlew / scaleMax);
    const peakFrac = Math.min(1, telemetryMonitor.live.peakSlew / scaleMax);
    const limitFrac = Math.min(1, limitKfs / scaleMax);

    const ratioToLimit = telemetryMonitor.live.instSlew / Math.max(0.2, limitKfs);
    mCtx.fillStyle = ratioToLimit >= 0.96 ? '#ff4d5e' : ratioToLimit >= 0.74 ? '#ffb84d' : '#25c96a';
    mCtx.fillRect(trackX0, yBot - 4, trackLen * instFrac, 8);

    const peakX = trackX0 + trackLen * peakFrac;
    mCtx.fillStyle = '#d4fff0';
    mCtx.fillRect(peakX - 1, yBot - 5, 2, 10);

    const limitX = trackX0 + trackLen * limitFrac;
    mCtx.fillStyle = '#ff4d5e';
    mCtx.fillRect(limitX - 1, yBot - 6, 2, 12);

    mCtx.textAlign = 'right';
    mCtx.fillStyle = telemetryMonitor.live.peakSlew >= limitKfs * 0.96 ? '#ff4d5e' : '#9eb3a8';
    mCtx.fillText(
      telemetryMonitor.live.peakSlew >= limitKfs * 0.96 ? 'SLEW HOT!' : 'GALVO OK',
      W - 8,
      yBot
    );
  }

  updateConvergenceUI();

  return {
    fleet,
    tickFrame,
    onManualGainChange(newGain) {
      fleet.setGainCeilingAll(newGain);
      if (varsDrawer.classList.contains('open')) {
        ceilLbl.textContent = fleet.gainCeiling.toFixed(2);
      }
    },
  };
}
