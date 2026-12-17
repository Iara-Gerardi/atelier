import { build } from 'vite'

// Ship a native ESM config so the consumer's Vite never needs to transpile
// TypeScript from node_modules. Resolve runtime dependencies at the install site.
await build({
  configFile: false,
  logLevel: 'error',
  build: {
    ssr: 'vite.atelier.config.ts',
    outDir: 'dist/preview',
    target: 'node20',
    minify: false,
    rollupOptions: {
      external: id => !id.startsWith('.') && !id.startsWith('/'),
      output: { format: 'es', entryFileNames: 'config.mjs', codeSplitting: false },
    },
  },
})
