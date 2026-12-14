/**
 * Zero-allocation Live Performance Quadrature Indian Tanpura / Shruti / Meend AudioWorkletProcessor.
 *
 * Features:
 * - 4 Just-Intonation quadrature strings (L = cos, R = sin)
 * - Live Mode (smooth portamento / parameter glide across tuning & pitch changes)
 * - Jawari (curved-bridge overtone bloom)
 * - Sub-Om (0.5x Sa deep sub-octave anchor)
 * - Taraf (sympathetic upper-harmonic shimmer)
 * - Meend (gliding raga lead voice — manual or auto-wandering)
 * - Critically-damped 2nd-order Galvo LPF
 */

// Low-LCM (<= 5) Just-Intonation drone voicings so every Raga locks into crisp X-Y mandalas
const TUNINGS = [
  [1.5, 2.0, 2.0, 1.0],          // 0: Pa-Sa-Sa-Sa (LCM 2)
  [4 / 3, 2.0, 2.0, 1.0],        // 1: Ma-Sa-Sa-Sa (LCM 3)
  [5 / 3, 2.0, 2.0, 1.0],        // 2: Dha-Sa-Sa-Sa (LCM 3)
  [1.0, 5 / 4, 3 / 2, 2.0],      // 3: Bhairav Drone (LCM 4)
  [1.0, 1.5, 2.0, 3.0],          // 4: Shruti Fifths (LCM 2)
  [1.0, 7 / 5, 2.0, 2.0],        // 5: Raga Yaman / Tivra Ma (LCM 5)
  [1.0, 6 / 5, 8 / 5, 2.0],      // 6: Raga Malkauns (LCM 5)
  [1.0, 4 / 3, 5 / 3, 2.0],      // 7: Raga Marwa (LCM 3)
  [1.0, 6 / 5, 9 / 5, 2.0],      // 8: Raga Darbari (LCM 5)
  [1.0, 5 / 4, 3 / 2, 7 / 4],    // 9: Harmonic 7th 4:5:6:7 (LCM 4)
];

// Per-raga Just-Intonation scales for Auto-Meend
const RAGA_SCALES = [
  [1.0, 9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 15 / 8, 2.0],           // 0: Bilawal / Pa-Sa
  [1.0, 9 / 8, 5 / 4, 4 / 3, 5 / 3, 15 / 8, 2.0],                  // 1: Ma-Sa
  [1.0, 9 / 8, 5 / 4, 45 / 32, 3 / 2, 15 / 8, 2.0],                // 2: Ni-Sa
  [1.0, 16 / 15, 5 / 4, 4 / 3, 3 / 2, 8 / 5, 15 / 8, 2.0],         // 3: Bhairav
  [1.0, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2.0],                          // 4: Shruti Fifths (Bhupali)
  [1.0, 9 / 8, 5 / 4, 45 / 32, 3 / 2, 5 / 3, 15 / 8, 2.0],         // 5: Yaman (Tivra Ma)
  [1.0, 6 / 5, 4 / 3, 8 / 5, 9 / 5, 2.0],                          // 6: Malkauns
  [1.0, 16 / 15, 5 / 4, 45 / 32, 5 / 3, 15 / 8, 2.0],              // 7: Marwa
  [1.0, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 8 / 5, 9 / 5, 2.0],            // 8: Darbari Kanada
  [1.0, 5 / 4, 3 / 2, 7 / 4, 2.0],                                 // 9: Harmonic 7th (4:5:6:7)
];

class TanpuraDroneProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Target parameters
    this.targetTonicHz = 65.41;
    this.tuningIdx = 0;
    this.targetDetuneCents = 4.5;
    this.targetJawari = 0.0;
    this.targetSitarBite = 0.40;
    this.targetSubOm = 0.25;
    this.targetTaraf = 0.20;
    this.targetMeendMix = 0.0;
    this.targetMeendRatio = 1.5; // Pa
    this.autoMeend = false;
    this.pluckMode = false;
    this.cycleHz = 0.22;
    this.liveMode = true;
    this.glideSec = 2.5;
    this.targetCounterSpin = 1.0;   // -1 (starburst) .. +1 (cardioid)
    this.targetLissajous = 0.0;     // 0..1 orthogonal ribbon mix
    this.targetToroid = 0.0;        // 0..1 3D radial bloom
    this.targetPhaseOff0 = 0.0;     // radians
    this.targetPhaseOff1 = 0.0;
    this.targetPhaseOff2 = 0.0;
    this.targetXySkew = 0.0;        // radians (-PI/2 .. +PI/2)
    this.phaseTauSec = 3.0;         // Phase & geometry attack/decay time constant (seconds)
    this.gainTauSec = 2.5;          // Output gain fade-in / fade-out time constant (seconds)
    this.autoMorph = false;
    this.morphPhase = 0;
    this.gain = 0.85;
    this.galvoCutoff = 1200;
    this.invertX = 1;
    this.invertY = 1;
    this.swapXY = false;

    // Smoothed live state (for click-free, glissando transitions)
    this.curF0 = 65.41 * 1.5;
    this.curF1 = 65.41 * 2.0;
    this.curF2 = 65.41 * 2.0;
    this.curF3 = 65.41 * 1.0;
    this.curSubF = 65.41 * 0.5;
    this.curMeendF = 65.41 * 1.5;
    this.curJawari = 0.0;
    this.curSitarBite = 0.40;
    this.curSubOm = 0.25;
    this.curTaraf = 0.20;
    this.curMeendMix = 0.0;
    this.curCounterSpin = 1.0;
    this.curLissajous = 0.0;
    this.curToroid = 0.0;
    this.curPhaseOff0 = 0.0;
    this.curPhaseOff1 = 0.0;
    this.curPhaseOff2 = 0.0;
    this.curXySkew = 0.0;
    this.curPluckMix = 0.0;
    this.curGalvoCutoff = 1200;
    this.curGain = 0.0;             // Start at 0 so Start Audio smoothly fades in

    // Oscillator phases
    this.phase0 = 0;
    this.phase1 = 0;
    this.phase2 = 0;
    this.phase3 = 0;
    this.phaseSub = 0;
    this.phaseMeend = 0;
    this.phaseTaraf = 0;
    this.cyclePhase = 0;
    this.jawariLfo = 0;
    this.bridgeAngle = 0;
    this.autoMeendTimer = 0;
    this.autoMeendIdx = 4; // Pa

    // Galvo filter state
    this.curX = 0;
    this.curY = 0;
    this.velX = 0;
    this.velY = 0;
    this.emergencyFrames = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.tonicHz !== undefined) this.targetTonicHz = msg.tonicHz;
      if (msg.tuningIdx !== undefined) this.tuningIdx = msg.tuningIdx | 0;
      if (msg.detuneCents !== undefined) this.targetDetuneCents = msg.detuneCents;
      if (msg.jawari !== undefined) this.targetJawari = msg.jawari;
      if (msg.sitarBite !== undefined) this.targetSitarBite = msg.sitarBite;
      if (msg.subOm !== undefined) this.targetSubOm = msg.subOm;
      if (msg.taraf !== undefined) this.targetTaraf = msg.taraf;
      if (msg.meendMix !== undefined) this.targetMeendMix = msg.meendMix;
      if (msg.meendRatio !== undefined) this.targetMeendRatio = msg.meendRatio;
      if (msg.autoMeend !== undefined) this.autoMeend = Boolean(msg.autoMeend);
      if (msg.pluckMode !== undefined) this.pluckMode = Boolean(msg.pluckMode);
      if (msg.cycleHz !== undefined) this.cycleHz = msg.cycleHz;
      if (msg.liveMode !== undefined) this.liveMode = Boolean(msg.liveMode);
      if (msg.glideSec !== undefined) this.glideSec = Math.max(0.05, msg.glideSec);
      if (msg.counterSpin !== undefined) this.targetCounterSpin = msg.counterSpin;
      if (msg.lissajous !== undefined) this.targetLissajous = msg.lissajous;
      if (msg.toroid !== undefined) this.targetToroid = msg.toroid;
      if (msg.phaseOff0 !== undefined) {
        let d = (msg.phaseOff0 - this.curPhaseOff0) % 6.283185307179586;
        if (d > 3.141592653589793) d -= 6.283185307179586;
        else if (d < -3.141592653589793) d += 6.283185307179586;
        this.targetPhaseOff0 = this.curPhaseOff0 + d;
      }
      if (msg.phaseOff1 !== undefined) {
        let d = (msg.phaseOff1 - this.curPhaseOff1) % 6.283185307179586;
        if (d > 3.141592653589793) d -= 6.283185307179586;
        else if (d < -3.141592653589793) d += 6.283185307179586;
        this.targetPhaseOff1 = this.curPhaseOff1 + d;
      }
      if (msg.phaseOff2 !== undefined) {
        let d = (msg.phaseOff2 - this.curPhaseOff2) % 6.283185307179586;
        if (d > 3.141592653589793) d -= 6.283185307179586;
        else if (d < -3.141592653589793) d += 6.283185307179586;
        this.targetPhaseOff2 = this.curPhaseOff2 + d;
      }
      if (msg.xySkew !== undefined) this.targetXySkew = msg.xySkew;
      if (msg.phaseTauSec !== undefined) this.phaseTauSec = Math.max(0.05, msg.phaseTauSec);
      if (msg.gainTauSec !== undefined) this.gainTauSec = Math.max(0.05, msg.gainTauSec);
      if (msg.autoMorph !== undefined) this.autoMorph = Boolean(msg.autoMorph);
      if (msg.gain !== undefined) this.gain = msg.gain;
      if (msg.galvoCutoff !== undefined) this.galvoCutoff = msg.galvoCutoff;
      if (msg.invertX !== undefined) this.invertX = msg.invertX ? -1 : 1;
      if (msg.invertY !== undefined) this.invertY = msg.invertY ? -1 : 1;
      if (msg.swapXY !== undefined) this.swapXY = Boolean(msg.swapXY);
      if (msg.emergencySnap) this.emergencyFrames = (sampleRate * 0.045) | 0;
    };
  }

  /**
   * Zero-allocation per-block audio synthesis.
   * @param {Float32Array[][]} _inputs
   * @param {Float32Array[][]} outputs
   */
  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length < 2) return true;

    const outL = output[0];
    const outR = output[1];
    const frames = outL.length;
    const sr = sampleRate;
    const dt = 1 / sr;
    const twoPi = 6.283185307179586;

    // Live Mode portamento / parameter smoothing coefficient (or <36ms emergency galvo rescue snap)
    const isEmergency = this.emergencyFrames > 0;
    if (isEmergency) {
      this.emergencyFrames = this.emergencyFrames > frames ? this.emergencyFrames - frames : 0;
    }
    const emAlpha = 1 - Math.exp(-dt / 0.0085);
    const tau = this.liveMode ? this.glideSec * 0.35 : 0.012;
    const glideAlpha = isEmergency ? emAlpha : 1 - Math.exp(-dt / tau);
    const phaseAlpha = isEmergency ? emAlpha : 1 - Math.exp(-dt / Math.max(0.05, this.phaseTauSec));
    const gainAlpha = isEmergency ? emAlpha : 1 - Math.exp(-dt / Math.max(0.05, this.gainTauSec));
    const fastAlpha = 1 - Math.exp(-dt / 0.03);

    const ratios = TUNINGS[this.tuningIdx] || TUNINGS[0];
    const baseHz = this.targetTonicHz;
    const detuneRatio = Math.pow(2, this.targetDetuneCents / 1200);
    const invDetune = 1 / detuneRatio;

    const tgtF0 = baseHz * ratios[0] * invDetune;
    const tgtF1 = baseHz * ratios[1];
    const tgtF2 = baseHz * ratios[2] * detuneRatio;
    const tgtF3 = baseHz * ratios[3];
    const tgtSubF = baseHz * 0.5;

    // Auto-Meend wanders slowly through the active Raga's Just-Intonation scale every ~3.5 seconds
    if (this.autoMeend) {
      this.autoMeendTimer += frames * dt;
      if (this.autoMeendTimer >= 3.5) {
        this.autoMeendTimer = 0;
        const scale = RAGA_SCALES[this.tuningIdx] || RAGA_SCALES[0];
        this.autoMeendIdx = (this.autoMeendIdx + 3) % scale.length;
        this.targetMeendRatio = scale[this.autoMeendIdx];
      }
    }
    const tgtMeendF = baseHz * 2.0 * this.targetMeendRatio;

    const cycleStep = this.cycleHz * dt;
    const jawariStep = 0.17 * twoPi * dt;
    const bridgeStep = 0.11 * twoPi * dt; // Slow rotating contact normal (~9s period)
    const tgtPluckMix = this.pluckMode ? 1.0 : 0.0;
    const tgtGalvoCutoff = Math.max(80, Math.min(4000, this.galvoCutoff));
    const invX = this.invertX;
    const invY = this.invertY;
    const swapXY = this.swapXY;

    let curF0 = this.curF0, curF1 = this.curF1, curF2 = this.curF2, curF3 = this.curF3;
    let curSubF = this.curSubF, curMeendF = this.curMeendF;
    let curJawari = this.curJawari, curSitarBite = this.curSitarBite;
    let curSubOm = this.curSubOm, curTaraf = this.curTaraf;
    let curMeendMix = this.curMeendMix, curGain = this.curGain;
    let curPluckMix = this.curPluckMix, curGalvoCutoff = this.curGalvoCutoff;
    let curCounterSpin = this.curCounterSpin, curLissajous = this.curLissajous, curToroid = this.curToroid;
    let curPO0 = this.curPhaseOff0, curPO1 = this.curPhaseOff1, curPO2 = this.curPhaseOff2, curXySkew = this.curXySkew;
    let morphPhase = this.morphPhase;
    const autoMorph = this.autoMorph;
    const morphStep = 0.035 * twoPi * dt; // ~28-second meditative morph cycle

    const tgtCounterSpin = this.targetCounterSpin;
    const tgtLissajous = this.targetLissajous;
    const tgtToroid = this.targetToroid;
    const tgtPO0 = this.targetPhaseOff0;
    const tgtPO1 = this.targetPhaseOff1;
    const tgtPO2 = this.targetPhaseOff2;
    const tgtXySkew = this.targetXySkew;

    let p0 = this.phase0, p1 = this.phase1, p2 = this.phase2, p3 = this.phase3;
    let pSub = this.phaseSub, pMeend = this.phaseMeend, pTaraf = this.phaseTaraf;
    let cPhase = this.cyclePhase, jLfo = this.jawariLfo, bAngle = this.bridgeAngle;
    let curX = this.curX, curY = this.curY, velX = this.velX, velY = this.velY;

    // Complex rotor for the rotating bridge-contact normal (eliminates per-sample sin/cos)
    let bCos = Math.cos(bAngle);
    let bSin = Math.sin(bAngle);
    const dBCos = Math.cos(bridgeStep);
    const dBSin = Math.sin(bridgeStep);

    const tgtJawari = this.targetJawari;
    const tgtSitarBite = this.targetSitarBite;
    const tgtSubOm = this.targetSubOm;
    const tgtTaraf = this.targetTaraf;
    const tgtMeendMix = this.targetMeendMix;
    const tgtGain = this.gain;

    for (let i = 0; i < frames; i++) {
      // Smoothly glide frequencies & mix levels
      curF0 += glideAlpha * (tgtF0 - curF0);
      curF1 += glideAlpha * (tgtF1 - curF1);
      curF2 += glideAlpha * (tgtF2 - curF2);
      curF3 += glideAlpha * (tgtF3 - curF3);
      curSubF += glideAlpha * (tgtSubF - curSubF);
      curMeendF += glideAlpha * (tgtMeendF - curMeendF);

      curJawari += phaseAlpha * (tgtJawari - curJawari);
      curSitarBite += phaseAlpha * (tgtSitarBite - curSitarBite);
      curSubOm += phaseAlpha * (tgtSubOm - curSubOm);
      curTaraf += phaseAlpha * (tgtTaraf - curTaraf);
      curMeendMix += phaseAlpha * (tgtMeendMix - curMeendMix);
      curPluckMix += phaseAlpha * (tgtPluckMix - curPluckMix);
      curGalvoCutoff += phaseAlpha * (tgtGalvoCutoff - curGalvoCutoff);
      curGain += gainAlpha * (tgtGain - curGain);

      // Geometry subtlety parameters (smoothly slewed, with optional slow Auto-Morph)
      let goalCS = tgtCounterSpin;
      let goalLiss = tgtLissajous;
      let goalTor = tgtToroid;
      if (autoMorph) {
        morphPhase += morphStep;
        goalCS = Math.sin(morphPhase);
        goalLiss = 0.5 - 0.5 * Math.cos(morphPhase * 0.71);
        goalTor = 0.5 - 0.5 * Math.cos(morphPhase * 0.47 + 1.2);
      }
      curCounterSpin += phaseAlpha * (goalCS - curCounterSpin);
      curLissajous += phaseAlpha * (goalLiss - curLissajous);
      curToroid += phaseAlpha * (goalTor - curToroid);
      curPO0 += phaseAlpha * (tgtPO0 - curPO0);
      curPO1 += phaseAlpha * (tgtPO1 - curPO1);
      curPO2 += phaseAlpha * (tgtPO2 - curPO2);
      curXySkew += phaseAlpha * (tgtXySkew - curXySkew);

      p0 += curF0 * twoPi * dt;
      p1 += curF1 * twoPi * dt;
      p2 += curF2 * twoPi * dt;
      p3 += curF3 * twoPi * dt;
      pSub += curSubF * twoPi * dt;
      pMeend += curMeendF * twoPi * dt;
      pTaraf += (curF3 * 4.5) * twoPi * dt;

      cPhase += cycleStep;
      if (cPhase >= 1) cPhase -= 1;
      jLfo += jawariStep;

      // Advance bridge-contact normal rotor
      const nextBCos = bCos * dBCos - bSin * dBSin;
      bSin = bSin * dBCos + bCos * dBSin;
      bCos = nextBCos;

      // Per-string Tanpura envelope (smoothly crossfaded via curPluckMix so toggling Pluck never snaps!)
      let e0 = 0.25, e1 = 0.25, e2 = 0.25, e3 = 0.25;
      if (curPluckMix > 1e-4) {
        let t0 = cPhase;
        let t1 = cPhase - 0.25; if (t1 < 0) t1 += 1;
        let t2 = cPhase - 0.50; if (t2 < 0) t2 += 1;
        let t3 = cPhase - 0.75; if (t3 < 0) t3 += 1;

        const ep0 = (t0 < 0.06 ? t0 / 0.06 : Math.exp(-(t0 - 0.06) * 2.4)) * 0.30 + 0.08;
        const ep1 = (t1 < 0.06 ? t1 / 0.06 : Math.exp(-(t1 - 0.06) * 2.4)) * 0.30 + 0.08;
        const ep2 = (t2 < 0.06 ? t2 / 0.06 : Math.exp(-(t2 - 0.06) * 2.4)) * 0.30 + 0.08;
        const ep3 = (t3 < 0.06 ? t3 / 0.06 : Math.exp(-(t3 - 0.06) * 2.1)) * 0.36 + 0.10;

        e0 += curPluckMix * (ep0 - 0.25);
        e1 += curPluckMix * (ep1 - 0.25);
        e2 += curPluckMix * (ep2 - 0.25);
        e3 += curPluckMix * (ep3 - 0.25);
      }

      // 4-string quadrature components with 2D per-string asymmetric bridge-grazing & sitar wavefolding
      const q0 = p0 + curPO0;
      const q1 = p1 + curPO1;
      const q2 = p2 + curPO2;
      const q3 = p3;

      let c0 = Math.cos(q0), s0 = Math.sin(q0);
      let c1 = Math.cos(q1), s1 = Math.sin(q1);
      let c2 = Math.cos(q2), s2 = Math.sin(q2);
      let c3 = Math.cos(q3), s3 = Math.sin(q3);

      // Slow jiva-thread breathing modulation (subtle formant motion even in steady Shruti mode)
      const jThread = 0.84 + 0.16 * Math.sin(jLfo);

      if (curJawari > 1e-4) {
        const bite = curSitarBite;
        // String 0 (+0 deg bridge orientation)
        {
          const drive = curJawari * (e0 * 3.6) * jThread;
          const dClamped = drive > 1.0 ? 1.0 : drive;
          const T = 1.0 - 0.88 * dClamped;
          const u = c0 * bCos + s0 * bSin;
          const v = -c0 * bSin + s0 * bCos;
          let uOut = u;
          if (u > T) {
            const span = 1.0 - T + 1e-4;
            const dn = (u - T) / span;
            const dn2 = dn * dn;
            const gTanpura = dn / (1.0 + 2.4 * dn);
            const gSitar = dn * (1.0 - 4.2 * dn2 + 3.4 * dn2 * dn2);
            uOut = T + span * (gTanpura + bite * (gSitar - gTanpura));
          }
          // Analytical single-cycle DC bias compensation so laser stays centered
          const omT = 1.0 - T;
          uOut += 0.27 * omT * omT * (1.0 + 0.38 * bite);
          c0 = uOut * bCos - v * bSin;
          s0 = uOut * bSin + v * bCos;
        }
        // String 1 (orthogonal +90 deg bridge normal (-bSin, bCos) for rich 2D petal symmetry)
        {
          const drive = curJawari * (e1 * 3.6) * jThread;
          const dClamped = drive > 1.0 ? 1.0 : drive;
          const T = 1.0 - 0.88 * dClamped;
          const u = -c1 * bSin + s1 * bCos;
          const v = -c1 * bCos - s1 * bSin;
          let uOut = u;
          if (u > T) {
            const span = 1.0 - T + 1e-4;
            const dn = (u - T) / span;
            const dn2 = dn * dn;
            const gTanpura = dn / (1.0 + 2.4 * dn);
            const gSitar = dn * (1.0 - 4.2 * dn2 + 3.4 * dn2 * dn2);
            uOut = T + span * (gTanpura + bite * (gSitar - gTanpura));
          }
          const omT = 1.0 - T;
          uOut += 0.27 * omT * omT * (1.0 + 0.38 * bite);
          c1 = -uOut * bSin - v * bCos;
          s1 = uOut * bCos - v * bSin;
        }
        // String 2 (180 deg opposing bridge normal (-bCos, -bSin) — balances asymmetric excursions)
        {
          const drive = curJawari * (e2 * 3.6) * jThread;
          const dClamped = drive > 1.0 ? 1.0 : drive;
          const T = 1.0 - 0.88 * dClamped;
          const u = -c2 * bCos - s2 * bSin;
          const v = c2 * bSin - s2 * bCos;
          let uOut = u;
          if (u > T) {
            const span = 1.0 - T + 1e-4;
            const dn = (u - T) / span;
            const dn2 = dn * dn;
            const gTanpura = dn / (1.0 + 2.4 * dn);
            const gSitar = dn * (1.0 - 4.2 * dn2 + 3.4 * dn2 * dn2);
            uOut = T + span * (gTanpura + bite * (gSitar - gTanpura));
          }
          const omT = 1.0 - T;
          uOut += 0.27 * omT * omT * (1.0 + 0.38 * bite);
          c2 = -uOut * bCos + v * bSin;
          s2 = -uOut * bSin - v * bCos;
        }
        // String 3 (-90 deg bridge normal (bSin, -bCos))
        {
          const drive = curJawari * (e3 * 3.4) * jThread;
          const dClamped = drive > 1.0 ? 1.0 : drive;
          const T = 1.0 - 0.88 * dClamped;
          const u = c3 * bSin - s3 * bCos;
          const v = c3 * bCos + s3 * bSin;
          let uOut = u;
          if (u > T) {
            const span = 1.0 - T + 1e-4;
            const dn = (u - T) / span;
            const dn2 = dn * dn;
            const gTanpura = dn / (1.0 + 2.4 * dn);
            const gSitar = dn * (1.0 - 4.2 * dn2 + 3.4 * dn2 * dn2);
            uOut = T + span * (gTanpura + bite * (gSitar - gTanpura));
          }
          const omT = 1.0 - T;
          uOut += 0.27 * omT * omT * (1.0 + 0.38 * bite);
          c3 = uOut * bSin + v * bCos;
          s3 = -uOut * bCos + v * bSin;
        }
      }

      const x0 = e0 * c0, y0u = e0 * s0;
      const x1 = e1 * c1, y1u = e1 * s1;
      const x2 = e2 * c2, y2u = e2 * s2;
      const x3 = e3 * c3, y3u = e3 * s3;

      // Apply exact quadrature X-Y skew: sin(A + skew) = sin(A)*cos(skew) + cos(A)*sin(skew)
      let y0 = y0u, y1 = y1u, y2 = y2u, y3 = y3u;
      if (curXySkew > 1e-6 || curXySkew < -1e-6) {
        const skC = Math.cos(curXySkew);
        const skS = Math.sin(curXySkew);
        y0 = y0u * skC + x0 * skS;
        y1 = y1u * skC + x1 * skS;
        y2 = y2u * skC + x2 * skS;
        y3 = y3u * skC + x3 * skS;
      }

      // 1. Counter-Spin chirality (curCounterSpin: +1 = cardioid, -1 = starburst hypotrochoid)
      const qX = x0 + x1 + x2 + x3;
      const qY = y0 * curCounterSpin + y1 + y2 * curCounterSpin + y3;

      // 2. Lissajous cross-mapping (orthogonal pairing)
      const lissX = (x0 + x2) * 1.35 + x3 * 0.4;
      const lissY = (y1 + y3) * 1.35 + y0 * 0.4;

      let x = qX + curLissajous * (lissX - qX);
      let y = qY + curLissajous * (lissY - qY);

      // 3. 3D Toroid / Lotus radial bloom
      if (curToroid > 0.001) {
        const torMod = 1 + curToroid * 0.55 * Math.cos(p0 - p3);
        x *= torMod;
        y *= torMod;
      }

      // Sub-Om deep octave anchor (0.5x Sa)
      if (curSubOm > 0.001) {
        const subAmp = curSubOm * 0.42;
        x += subAmp * Math.cos(pSub);
        y += subAmp * Math.sin(pSub);
      }

      // Taraf sympathetic upper shimmer (breathing harmonic filigree)
      if (curTaraf > 0.001) {
        const tAmp = curTaraf * 0.18 * (0.5 + 0.5 * Math.cos(jLfo * 1.7));
        x += tAmp * Math.cos(pTaraf);
        y += tAmp * Math.sin(pTaraf);
      }

      // Meend gliding raga lead voice (passes through boosted sitar bridge-grazing for authentic baj-string bite!)
      if (curMeendMix > 0.001) {
        const mAmp = curMeendMix * 0.36;
        let mc = Math.cos(pMeend);
        let ms = Math.sin(pMeend);
        if (curJawari > 1e-4) {
          // 1.35x extra bridge intrusion + boosted sitar rebound fold on the melody string
          const mDrive = Math.min(1.0, curJawari * 1.35 * jThread);
          const mBite = Math.min(1.0, curSitarBite * 1.2 + 0.15);
          const T = 1.0 - 0.90 * mDrive;
          const u = mc * bCos + ms * bSin;
          const v = -mc * bSin + ms * bCos;
          let uOut = u;
          if (u > T) {
            const span = 1.0 - T + 1e-4;
            const dn = (u - T) / span;
            const dn2 = dn * dn;
            const gTanpura = dn / (1.0 + 2.4 * dn);
            const gSitar = dn * (1.0 - 4.2 * dn2 + 3.4 * dn2 * dn2);
            uOut = T + span * (gTanpura + mBite * (gSitar - gTanpura));
          }
          const omT = 1.0 - T;
          uOut += 0.27 * omT * omT * (1.0 + 0.38 * mBite);
          mc = uOut * bCos - v * bSin;
          ms = uOut * bSin + v * bCos;
        } else {
          // Subtle 2nd harmonic warmth when Jawari is completely off
          const mc2 = 2 * mc * mc - 1;
          const ms2 = 2 * ms * mc;
          mc += 0.22 * mc2;
          ms += 0.22 * ms2;
        }
        x += mAmp * mc;
        y += mAmp * ms;
      }

      // Soft normalize
      const norm = 1 + curJawari * 0.20 + curSubOm * 0.35 + curTaraf * 0.18 + curMeendMix * 0.34;
      let tx = (x / norm) * curGain * invX;
      let ty = (y / norm) * curGain * invY;
      if (swapXY) {
        const tmp = tx;
        tx = ty;
        ty = tmp;
      }
      if (tx > 1) tx = 1; else if (tx < -1) tx = -1;
      if (ty > 1) ty = 1; else if (ty < -1) ty = -1;

      // Critically-damped 2nd-order Galvo LPF (using smoothly slewed curGalvoCutoff)
      const omega = twoPi * curGalvoCutoff;
      const kSpring = omega * omega;
      const cDamp = 2 * omega;
      const accX = kSpring * (tx - curX) - cDamp * velX;
      const accY = kSpring * (ty - curY) - cDamp * velY;
      velX += accX * dt;
      velY += accY * dt;
      curX += velX * dt;
      curY += velY * dt;

      outL[i] = curX;
      outR[i] = curY;
    }

    this.curF0 = curF0; this.curF1 = curF1; this.curF2 = curF2; this.curF3 = curF3;
    this.curSubF = curSubF; this.curMeendF = curMeendF;
    this.curJawari = curJawari; this.curSitarBite = curSitarBite;
    this.curSubOm = curSubOm; this.curTaraf = curTaraf;
    this.curMeendMix = curMeendMix; this.curGain = curGain;
    this.curPluckMix = curPluckMix; this.curGalvoCutoff = curGalvoCutoff;
    this.curCounterSpin = curCounterSpin; this.curLissajous = curLissajous; this.curToroid = curToroid;
    this.curPhaseOff0 = ((curPO0 % twoPi) + twoPi) % twoPi;
    this.curPhaseOff1 = ((curPO1 % twoPi) + twoPi) % twoPi;
    this.curPhaseOff2 = ((curPO2 % twoPi) + twoPi) % twoPi;
    this.curXySkew = curXySkew;
    this.morphPhase = morphPhase % (twoPi * 100);

    this.phase0 = p0 % twoPi;
    this.phase1 = p1 % twoPi;
    this.phase2 = p2 % twoPi;
    this.phase3 = p3 % twoPi;
    this.phaseSub = pSub % twoPi;
    this.phaseMeend = pMeend % twoPi;
    this.phaseTaraf = pTaraf % twoPi;
    this.cyclePhase = cPhase;
    this.jawariLfo = jLfo % twoPi;
    this.bridgeAngle = (bAngle + bridgeStep * frames) % twoPi;
    this.curX = curX;
    this.curY = curY;
    this.velX = velX;
    this.velY = velY;

    return true;
  }
}

registerProcessor('tanpura-drone-processor', TanpuraDroneProcessor);
