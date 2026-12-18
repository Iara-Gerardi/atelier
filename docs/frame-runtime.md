# Frame runtime

How the workbench runs project code. User-facing summary: README, "How a frame runs" and "Network mocks".

## Documents

| Document | URL (`/.atelier/index.html?…`) | Runs project code | Code |
|---|---|---|---|
| Shell | none of the below | no (registry metadata, scene files and Atelier UI only) | `shell.tsx`, `PreviewShell.tsx` |
| Manifest | `atelier-manifest&session=&parentOrigin=` | every frame module, then posts a `Manifest` | `runtime/manifest-document.ts` |
| Live frame | `atelier-frame=<RenderRequest JSON>` | one frame module, one state | `runtime/frame-document.tsx` |
| Capture (canvas thumbnail) | `atelier-frame=<RenderRequest JSON with capture>` | one frame module, one state | `runtime/frame-document.tsx`, `runtime/snapshot.ts`; queued by `SnapshotRenderer.tsx` |

`main.tsx` imports nothing statically. Project documents go through `runtime/document.ts`, whose static import of `runtime/entry.ts` installs, in order: storage, network, navigation, error capture, then (frame documents) the route and storage seeds from the request. Only then are project modules, providers, `atelier/network.ts` and the host stylesheet imported. The shell never imports `atelier:styles`; thumbnails render in shadow roots that adopt the stylesheets captured from their capture document (`host/FrozenThumb.tsx`).

## Bridge

`runtime/protocol.ts` defines every message. Frame to shell: `boot`, `manifest`, `rendered`, `diagnosis`, `network`, `navigate`, `dispatch`, `blocked`, `error`, `pong`, `reset-request`, `snapshot` (capture documents). Shell to frame: `ping`, `close-overlays`. Every message carries `channel` and the document's `session`. Both sides check `event.source` and `event.origin`. The shell never reads a frame document's DOM or globals, so frame documents can live on another origin.

`host/FrameHost.tsx` owns one session per render key (frame file, state, values of the frame's axes, viewport, scene node and outcomes, reset count). It keeps the outcome badge, the log, a heartbeat watchdog (`host/watchdog.ts`: ping every 1 s, *unresponsive* after 3 s without a pong), a 20 s boot timeout and a `load` counter that restores a document that navigated away (backstop for browsers without the Navigation API).

## Outcome classification

`runtime/diagnose.ts` exports `classifyOutcome(signals)` (pure) and `collectDomSignals(document)`. Every surface that reports an outcome must use them. Order: redirect and not-found, async component, server-only, render errors, request storm, network blocked, uncaught late errors, failed scenario check, navigation blocked, app error (`[role=alert]`, unless the state's scenario expects the alert), broken media, waiting, empty, ready. The live frame posts a new diagnosis whenever it changes.

`settled` (`runtime/collector.ts`) means: React rendered; the DOM was quiet for 150 ms; no mocked request is in flight; no Suspense fallback shows; no short timer scheduled by project code is pending (`runtime/timers.ts`: `setTimeout` up to 2 s; intervals and longer timers do not count); images are decoded (lazy images outside the viewport excepted); fonts are loaded; the state's `ready` selector or predicate holds; and its scenario steps have run. Requests held by a `pending: true` mock are an intentional wait: the frame is *waiting* and settled. Atelier's own runtime uses the native timers captured before the patch.

## Scenarios

`runtime/scenario.ts` runs `state.scenario`: after the first settle, each step (`click` on a role/name or text locator, waiting up to 3 s for the target), waiting for quiet between steps; then the checks (`mounts`, `visible`, `text`, `role`, `enabled`; `differs` is recorded, not checked). The result is the `scenario` signal of the classification. Network responses come from the state's `network` mocks; `atelier init` writes the scenario's expectations there (`ai/tools/project-init/network-mocks.ts`).

## Capture (canvas thumbnails)

`SnapshotRenderer.tsx` keeps a session-wide queue. Each task gets a fresh capture document (an invisible iframe in the viewport, so its animation frames are not throttled) built from the same `renderRequest()` as the live frame plus `capture: { budgetMs }`. The document forces eager image loading, waits for `settled` or the budget (4 s, then 7 s and 10 s on retries), waits for two animation frames with the same output box, snapshots (`runtime/snapshot.ts`) and posts `snapshot` with its diagnosis. Only settled results are cached; others are retried with backoff and then offer Retry. Keys: frame module and data version, state, the frame's axis values, capture viewport. The dev server's `atelier-frame-versions` plugin (`.atelier/config/frame-versions.ts`) walks the module graph on each change and sends `atelier:frames-changed` with the affected frame modules (or `all` when the change reaches the workbench runtime: providers, network mocks, variants, global CSS). Concurrency: 1, 2 with more than 4 cores, 3 with more than 8. Tests read start counts from `window.__atelierCaptures()`. The shell mirrors the result on the iframe as `data-atelier-outcome` and `data-atelier-settled`. Inside the document it is `window.__atelier.diagnosis()`.

## Reusing the runtime (overview, coverage)

- A new kind of document adds a mode in `runtime/entry.ts` and keeps the rule: guards first, project imports after.
- Thumbnails (capture documents) and receipts (`ai/tools/project-graph/capture.ts`) classify with `classifyOutcome` and read network and navigation facts from the same runtime (`window.__atelier`), not from heuristics of their own.
- Playwright can address a live frame as `page.frameLocator('iframe[data-atelier-frame-host]')`, scoped to the whole frame `body` so portals are included.
- Outside the browser, wait for `iframe[data-atelier-frame-host][data-atelier-settled]` and read `data-atelier-outcome` (MCP `navigate_to_frame`, the e2e harness) instead of sleeping.

## Process isolation (trade-off)

Same-origin iframes share the shell's event loop. A synchronous hang in a frame freezes the tab, and the watchdog can only notice afterwards. `VITE_ATELIER_FRAME_ORIGIN` makes the shell load frame and manifest documents from another site (for example shell on `localhost`, frames on `127.0.0.1`). Chromium then runs them in their own process: the shell stays responsive and the watchdog reports *unresponsive* during the hang (`test/e2e/process.e2e.mts`). Storage is also partitioned natively. The cost: the dev server must listen on both host names. Capture documents use the same frame origin.

## Not covered

- Images, media, fonts and CSS requests are not intercepted (only `fetch`, XHR, WebSocket, EventSource and `sendBeacon`).
- Storage seeds apply before project code. State and frame network mocks apply after the frame module is imported. Module-level requests during import see only the project mocks.
- Code that reaches the shell explicitly through `window.parent` or `window.top` (same-origin mode) is not prevented.
- No Content-Security-Policy backstop yet.
