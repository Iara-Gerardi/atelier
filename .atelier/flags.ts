/**
 * Build-time / environment feature flags for the Atelier preview UI.
 *
 * `lab` defaults to `false` so Lab Mode stays off the UI unless opted into via
 * `atelier.config.ts` (`lab: true`) or `ATELIER_LAB=1` / `NEXT_PUBLIC_ATELIER_LAB=1`.
 */
export const LAB_ENABLED: boolean =
  process.env.ATELIER_LAB === '1' ||
  process.env.ATELIER_LAB === 'true' ||
  process.env.NEXT_PUBLIC_ATELIER_LAB === '1' ||
  process.env.NEXT_PUBLIC_ATELIER_LAB === 'true'
