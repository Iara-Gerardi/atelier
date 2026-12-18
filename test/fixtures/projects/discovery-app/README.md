# discovery-app

Synthetic Next.js app used by `ai/tools/project-init/generate.test.ts`. Each file reproduces a
generation case from the discovery audit (B2–B11, B19): async and server-only render trees,
fetch-on-mount dialogs, consumer compositions, `public/` media, discriminated unions, providers,
auth context read through a hook, component defaults and a `page.dev.tsx` data set.
Tests copy it to a temporary directory before running `atelier init --static`.

Discovery cases (B8, B12–B14): `messages/{en,es}.json` plus the `[locale]` segment give a locale axis,
`lib/theme.ts` (`useTheme(): 'light' | 'dark'`, read in two files) gives a theme axis, `/settings` only
redirects, `/en/login` and `/canvas/1` exercise locale and dynamic-segment matching, and `/docs/${slug}`
matches no route.
