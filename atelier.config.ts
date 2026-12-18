import { defineAtelierConfig } from './.atelier/config'

/**
 * Atelier preview configuration for the example app. Every field is optional;
 * the comments show the defaults. In an installed project, import
 * `defineAtelierConfig` from '@iaragerardi/atelier/config'.
 */
export default defineAtelierConfig({
  // Import-alias prefixes → path relative to the project root, added to (or
  // overriding) the tsconfig `paths`. Default: the tsconfig `paths`.
  // alias: { '~': 'src' },

  // Mirrored mocks: a file at `<mocksDir>/lib/api.ts` replaces every
  // `@/lib/api` import. Default: 'atelier/mocks' ('src/atelier/mocks' in a src/ app).
  // mocksDir: 'atelier/mocks',

  // Frame files (*.frame.tsx). Default: 'atelier/frames'.
  // framesDir: 'atelier/frames',

  // Re-run the project scan on every relevant file change while the preview
  // runs (also disable with ATELIER_SCAN=0). Default: true.
  // scanOnChange: true,

  // Global stylesheet loaded into every frame document. Default 'app/globals.css'.
  // globalCss: 'app/globals.css',

  // Dev server port. Default 5173.
  // port: 5173,

  // Built-in Next.js shims (next/navigation, next/link, next/image, next/font,
  // next/headers, next/cache, next-intl/server, server-only). Default true.
  // nextShims: true,

  // Env prefixes inlined into the preview as process.env.*. Default ['NEXT_PUBLIC_'].
  // envPrefixes: ['NEXT_PUBLIC_'],

  // Next.js basePath and locales for scene href matching. Default: the literals in next.config.*.
  // basePath: '/docs',
  // locales: ['en', 'es'],
})
