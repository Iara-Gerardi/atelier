// Runtime entry for `@iaragerardi/atelier/config`. Node refuses to run
// TypeScript from node_modules, and Vite loads `atelier.config.ts` with its
// dependencies external, so this import must resolve to plain JavaScript.
// Types come from ./index.ts through the "types" export condition.

/** @param {import('./index').AtelierUserConfig} [config] */
export function defineAtelierConfig(config = {}) {
  return config
}
