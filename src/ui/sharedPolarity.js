/**
 * Shared DC-coupled X-Y rig polarity & axis-swap persistence across all 4 tabs.
 * Calibrating Invert X / Invert Y / Swap X/Y on any tab persists to all tabs.
 */

const POLARITY_STORAGE_KEY = 'xy_rig_polarity_v1';

/**
 * @returns {{ invertX: boolean, invertY: boolean, swapXY: boolean }}
 */
export function loadRigPolarity() {
  try {
    const raw = localStorage.getItem(POLARITY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        invertX: Boolean(parsed.invertX),
        invertY: Boolean(parsed.invertY),
        swapXY: Boolean(parsed.swapXY),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { invertX: false, invertY: false, swapXY: false };
}

/**
 * @param {{ invertX: boolean, invertY: boolean, swapXY: boolean }} polarity
 */
export function saveRigPolarity(polarity) {
  try {
    localStorage.setItem(
      POLARITY_STORAGE_KEY,
      JSON.stringify({
        invertX: Boolean(polarity.invertX),
        invertY: Boolean(polarity.invertY),
        swapXY: Boolean(polarity.swapXY),
      })
    );
  } catch {
    // ignore storage errors
  }
}
