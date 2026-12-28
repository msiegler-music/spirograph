/**
 * Curated MilkDrop / Oscilloscope-Music Preset Bank + 3-State Song Choreographer.
 *
 * Each preset bundles scene geometry, petals, 3D tilt, snare fold, FM texture,
 * spin rules, and routing so the Live rig can morph whole visual "worlds" on
 * 4-bar / 8-bar / Drop boundaries.
 */

export const LIVE_PRESETS = [
  {
    id: 'beat-orbits',
    name: 'Celestial Beat Orbits',
    mode: 12,
    petals: 5,
    reactivity: 0.95,
    tilt3d: 0.25,
    snareFold: 0.22,
    fmInject: 0.10,
    spinBase: 0.00,
    routePunch: 'beat',
    routeMorph: 'snare',
    routeSpin: 'off',
    routeTwist: 'harm',
    palette: 'amber',
  },
  {
    id: 'kepler-ellipses',
    name: 'Kepler Armillary Ellipses',
    mode: 13,
    petals: 5,
    reactivity: 1.00,
    tilt3d: 0.00,
    snareFold: 0.20,
    fmInject: 0.12,
    spinBase: 0.00,
    routePunch: 'beat',
    routeMorph: 'snare',
    routeSpin: 'off',
    routeTwist: 'harm',
    palette: 'cyber',
  },
  {
    id: 'acid-tesseract',
    name: 'Acid Tesseract',
    mode: 8,
    petals: 5,
    reactivity: 1.05,
    tilt3d: 0.45,
    snareFold: 0.40,
    fmInject: 0.20,
    spinBase: 0.15,
    routePunch: 'beat',
    routeMorph: 'snare',
    routeSpin: 'drop',
    routeTwist: 'harm',
    palette: 'cyber',
  },
  {
    id: 'polar-spectrum',
    name: 'Polar FFT Halo',
    mode: 11,
    petals: 6,
    reactivity: 1.15,
    tilt3d: 0.50,
    snareFold: 0.25,
    fmInject: 0.12,
    spinBase: 0.00,
    routePunch: 'kick',
    routeMorph: 'snare',
    routeSpin: 'off',
    routeTwist: 'harm',
    palette: 'emerald',
  },
  {
    id: 'beam-split-orbit',
    name: 'Beam-Split Orbit',
    mode: 10,
    petals: 5,
    reactivity: 1.00,
    tilt3d: 0.55,
    snareFold: 0.35,
    fmInject: 0.22,
    spinBase: 0.25,
    routePunch: 'beat',
    routeMorph: 'snare',
    routeSpin: 'bar',
    routeTwist: 'chord',
    palette: 'rgb',
  },
  {
    id: 'cyber-tunnel',
    name: 'Cyber Wormhole',
    mode: 6,
    petals: 7,
    reactivity: 1.10,
    tilt3d: 0.40,
    snareFold: 0.45,
    fmInject: 0.28,
    spinBase: 0.35,
    routePunch: 'kick',
    routeMorph: 'perc',
    routeSpin: 'beat',
    routeTwist: 'harm',
    palette: 'cyber',
  },
  {
    id: 'sacred-octahedron',
    name: 'Sacred Octahedron',
    mode: 9,
    petals: 4,
    reactivity: 0.95,
    tilt3d: 0.35,
    snareFold: 0.30,
    fmInject: 0.15,
    spinBase: 0.10,
    routePunch: 'beat',
    routeMorph: 'snare',
    routeSpin: 'drop',
    routeTwist: 'harm',
    palette: 'amber',
  },
  {
    id: 'liquid-mandala',
    name: 'Liquid Mandala',
    mode: 1,
    petals: 7,
    reactivity: 0.95,
    tilt3d: 0.60,
    snareFold: 0.50,
    fmInject: 0.24,
    spinBase: 0.05,
    routePunch: 'groove',
    routeMorph: 'snare',
    routeSpin: 'bar',
    routeTwist: 'harm',
    palette: 'rgb',
  },
  {
    id: 'laser-cathedral',
    name: '3D Torus Cathedral',
    mode: 4,
    petals: 5,
    reactivity: 1.00,
    tilt3d: 0.30,
    snareFold: 0.35,
    fmInject: 0.16,
    spinBase: 0.00,
    routePunch: 'beat',
    routeMorph: 'chord',
    routeSpin: 'off',
    routeTwist: 'harm',
    palette: 'emerald',
  },
  {
    id: 'neon-helix',
    name: 'Neon DNA Helix',
    mode: 7,
    petals: 5,
    reactivity: 1.00,
    tilt3d: 0.35,
    snareFold: 0.30,
    fmInject: 0.18,
    spinBase: 0.10,
    routePunch: 'beat',
    routeMorph: 'snare',
    routeSpin: 'off',
    routeTwist: 'harm',
    palette: 'cyber',
  },
];

/**
 * 3-State Song-Structure Choreographer: CHILL -> BUILDUP -> DROP.
 * Tracks slow vs. fast energy trends to perform musical phrasing automatically.
 */
export class SongChoreographer {
  constructor() {
    this.phase = 'CHILL'; // 'CHILL' | 'BUILDUP' | 'DROP'
    this.slowEnergy = 0.05;
    this.fastEnergy = 0.05;
    this.dropHoldSec = 0;
    this.buildupScore = 0;
  }

  update(shortEnergy, percussive, dropSignal, dt) {
    this.slowEnergy += (1 - Math.exp(-dt / 4.5)) * (shortEnergy - this.slowEnergy);
    this.fastEnergy += (1 - Math.exp(-dt / 0.35)) * (shortEnergy - this.fastEnergy);

    if (dropSignal > 0.72) {
      this.phase = 'DROP';
      this.dropHoldSec = 4.5;
      this.buildupScore = 0;
    } else if (this.dropHoldSec > 0) {
      this.dropHoldSec = Math.max(0, this.dropHoldSec - dt);
      if (this.dropHoldSec === 0) this.phase = 'CHILL';
    } else {
      const ratio = this.fastEnergy / Math.max(0.02, this.slowEnergy);
      if (ratio > 1.28 && percussive > 0.28) {
        this.buildupScore = Math.min(1, this.buildupScore + dt * 0.65);
      } else {
        this.buildupScore = Math.max(0, this.buildupScore - dt * 0.45);
      }
      this.phase = this.buildupScore > 0.45 ? 'BUILDUP' : 'CHILL';
    }

    if (this.phase === 'DROP') {
      return {
        phase: 'DROP',
        reactMult: 1.25,
        tiltBoost: 0.22,
        foldBoost: 0.28,
        fmBoost: 0.18,
        spinBoost: 0.35,
      };
    }
    if (this.phase === 'BUILDUP') {
      return {
        phase: 'BUILDUP',
        reactMult: 1.08,
        tiltBoost: 0.12 * this.buildupScore,
        foldBoost: 0.14 * this.buildupScore,
        fmBoost: 0.10 * this.buildupScore,
        spinBoost: 0.45 * this.buildupScore,
      };
    }
    return {
      phase: 'CHILL',
      reactMult: 0.90,
      tiltBoost: 0.0,
      foldBoost: 0.0,
      fmBoost: 0.0,
      spinBoost: 0.0,
    };
  }
}
