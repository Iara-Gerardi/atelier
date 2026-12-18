/**
 * Public entry of `@iaragerardi/atelier/config`.
 *
 * Self-contained on purpose: it is compiled to `dist/config.{js,d.ts}` and
 * loaded by the host's `atelier.config.ts`, so it must not import Node APIs,
 * zod or any other Atelier module.
 */

/** User-authored config. Every field is optional. */
export interface AtelierUserConfig {
  /**
   * Import-alias prefixes mapped to a path relative to the project root.
   * These mirror the host `tsconfig.json` `paths` so mocks and source resolve
   * identically in the preview. Default: the wildcard `paths` of the
   * project's tsconfig.json (or `{ '@': '<sourceDir>' }` when it has none).
   * Entries here add to or override them.
   */
  alias?: Record<string, string>
  /**
   * Directory (relative to project root) that holds mock files. Any file here
   * that is **not** a `*.frame.tsx` / `*.scene.tsx` mirrors the source module
   * at the same relative path: `<mocksDir>/lib/api.ts` intercepts
   * `@/lib/api`. Default: `atelier/mocks` (`src/atelier/mocks` in a `src/`
   * project).
   */
  mocksDir?: string
  /**
   * Directory (relative to project root) that holds frame files
   * (`*.frame.tsx`). Frames are previews, not mocks, so they live apart from
   * the mirrored mocks. Default: `atelier/frames` (`src/atelier/frames` in a
   * `src/` project).
   */
  framesDir?: string
  /**
   * Re-run the project scan (graph, impact report, contract checks) whenever a
   * relevant file changes while the preview runs. Can also be disabled with
   * `ATELIER_SCAN=0`. Default: `true`.
   */
  scanOnChange?: boolean
  /**
   * Global stylesheet imported once before any frame renders, relative to the
   * project root. Set to `false` to disable. Default: `app/globals.css`
   * (`src/app/globals.css` in a `src/` project), when it exists.
   */
  globalCss?: string | false
  /** Dev server port. Default: `5173`. */
  port?: number
  /**
   * Enable the built-in Next.js module shims (`next/navigation`, `next/link`,
   * `next/image`, `next/headers`) so client components that import them render
   * in the Vite preview. Default: `true`.
   */
  nextShims?: boolean
  /**
   * Environment-variable prefixes exposed to the preview via `process.env.*`
   * (read from `.env` / `.env.local`). Default: `['NEXT_PUBLIC_']`.
   */
  envPrefixes?: string[]
  /**
   * The app's Next.js `basePath`. Scene outcomes match navigations with it
   * stripped. Default: the string literal `basePath` of `next.config.*`.
   */
  basePath?: string
  /**
   * Locale prefixes (`['en', 'es']`). Scene outcomes match `/en/login` and
   * `/login` alike. Default: the `i18n.locales` literal of `next.config.*`,
   * plus the values of a `locale` variant axis.
   */
  locales?: string[]
}

/**
 * Identity helper that gives editors autocomplete and type-checking for the
 * root `atelier.config.ts`. Returns the config untouched; Atelier validates it
 * when it loads the file.
 */
export function defineAtelierConfig(config: AtelierUserConfig = {}): AtelierUserConfig {
  return config
}
