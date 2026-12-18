# Complex application readiness

Needs of a large, stateful front end (authenticated routes, localized UI, asynchronous data, persistent preferences, a spatial editor, live collaboration), and how far Atelier covers each today. Generic cases, not one app.

| Priority | Need | Today | Open |
|---|---|---|---|
| P0 | States that come from derived values, hooks and data shapes, not only literal unions | `init` derives states from prop unions, enum/boolean props, click-driven local state, fetch-on-mount (loading, error, empty, ready, selected) and context value types; unreached candidates stay in `init.json` as `unrealized` with a reason ([generated-previews.md](./generated-previews.md)) | Debounced and multi-hook conditions; a trace from every proposed state to its condition |
| P0 | Combinations of identity, entitlement and request status | Per-frame variant axes and context states; coverage enumerates variant assignments, capped at 8 per frame with the omissions listed | Constrained combinations, pairwise sampling, explicit high-risk sets |
| P0 | A typed fixture lifecycle | Per state: network mocks, `storage`, `cookies`, `route`; per frame: `meta.network`, `meta.route`, `meta.viewport`; project providers and `atelier/network.ts`. Every render is a fresh document, so module-level state resets | Fake clock; store seeds |
| P0 | Actions keep the real control | Navigation that matches an outcome's `href` dispatches it while the component keeps its controls and handlers; `useSceneOutcome()` for anything else. Atelier ships no Button mock | Binding outcomes to named actions or selectors without a mock |
| P1 | Framework adapters | Shims for `next/navigation`, `next/link`, `next/image`, `next/font/google`, `next/headers`, `next/cache`, `next-intl/server`, `server-only`; server-only trees are detected and skipped with the chain; route params and `[locale]` | Pluggable adapters for other routers and i18n libraries |
| P1 | Rich input | Viewport presets and `meta.viewport`; scenario `click` steps; coverage `click`, `fill`, `wait` and two assertions | Drag, wheel, keyboard, focus and touch steps; geometry and accessibility checks |
| P1 | Asynchronous order | Mocks with `delayMs`, `pending`, `once`, scripted WebSocket/EventSource `events`; one settle signal (timers, requests, images, fonts, `ready`) for live frames, thumbnails, coverage and MCP | Controllable promises and fake time; a timeline of state changes |
| P1 | Several users at once | — | Named actors with separate contexts and a shared event source |
| P1 | Visual and accessibility evidence | Every surface reports the same outcome classification; MCP `navigate_to_frame` returns a screenshot | Screenshots and accessibility snapshots on coverage receipts |
| P2 | Large catalogs | A live frame imports only its own module; the hidden manifest document imports each frame module once to read its metadata, and a failing module is listed instead of breaking the workbench; providers and controllers are kept out of the catalog (`nonVisual`); thumbnails capture visible cells first | Capture cost: one document per thumbnail (about 1 s each on 2 cores) |

## Self-healing boundary

Atelier refreshes generated previews, indexes and reports, and marks stale receipts and previews (`init.stale`). It does not repair authored fixtures, scenes or assertions. A future healing loop should propose a minimal patch from changed source and failed evidence, rerun the affected cases and keep a reviewable diff. It must never turn a failing check green by deleting it or by accepting a new visual baseline without an explicit decision.
