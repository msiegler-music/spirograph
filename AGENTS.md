# Project Rules: Hypotrochoid X-Y Audio/Visual Synthesizer

## Core Purpose
This is a real-time stereo X-Y oscilloscope synthesizer and visualizer. The Left audio channel drives the X-axis and the Right audio channel drives the Y-axis so the output can be both heard and sent directly to an X-Y oscilloscope or DC-coupled audio interface.

## Technical Conventions
- **Stack**: Vite + TypeScript (strict mode) + HTML5 Canvas + Web Audio API.
- **Audio DSP**: Use `AudioWorkletNode` for real-time synthesis. Do NOT use deprecated `ScriptProcessorNode` in refactored code.
- **Zero-Allocation DSP**: Never allocate objects, arrays, or strings inside `AudioWorkletProcessor.process()` or the `requestAnimationFrame` inner point-drawing loop.
- **Math Fidelity**: Preserve exact hypotrochoid equations and stereo X-Y phase coherence between Left (X) and Right (Y) channels.
- **Formatting & Checks**: Run `npm run typecheck`, `npm run test`, and `npm run build` before reporting completion.

## Negative Constraints
- Do NOT delete or modify `legacy/index.html` (keep it as the reference baseline).
- Do NOT add heavy external UI frameworks or audio libraries (e.g., Tone.js, Three.js) unless explicitly requested; keep DSP and canvas rendering native Web Audio + 2D Canvas.
- Do NOT break DC-coupled stereo X-Y symmetry (avoid stereo-widening effects or phase-skewing filters between L and R).
