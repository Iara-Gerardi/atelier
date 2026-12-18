# Current state

Snapshot of what exists today. Update when a pillar materially changes.

## Built and working

- **Core engine** — registry auto-discovery (`.atelier/registry/`), frames, scenes, variants, mocked `Button`, Vite aliases (`vite.atelier.config.ts`), registry API at `/api/registry`.
- **Visualization** — `.atelier/PreviewShell.tsx` with frame / scene / canvas modes, `StateBar`, `VariantBar`, `SceneCanvas`, `ComponentCanvas`, `CanvasGrid`. The canvas lays every frame out as a Figma-style component set (states as columns, variant-axis values as rows, sections per category; geometry in `canvasLayout.ts`). The workbench ships its own compiled styles (`.atelier/workbench.css`). Every live frame and scene node runs in its own iframe document behind a typed bridge, with network, navigation, storage and error guards and one outcome classification (`.atelier/runtime/`, see [frame-runtime.md](./frame-runtime.md)).
- **AI frame generator** — `ai/tools/frame-generator/` + CLI (`npm run gen-frame`) + MCP tool, with deterministic fallback when the LLM is unavailable.
- **Cheap state manifests** — deterministic JSX/TSX AST extraction plus one Jev validation request (`npm run gen-states` / `generate_states`); see [state-manifests.md](./state-manifests.md).
- **Project graph** — directed source/Atelier references, derived feature usages, impact reports and optional cached Jev review (`atelier:scan`, `atelier:watch`, `atelier:catalog`).
- **Scan on change** — the preview dev server reruns the scan on every relevant change, shows findings in the workbench. CI runs `atelier:scan -- --ci` (`.github/workflows/atelier.yml`).
- **Render evidence** — preview branch instrumentation and isolated Playwright executions with explicit assertions (`atelier:coverage`); see [project-graph.md](./project-graph.md).
- **MCP server** — `scripts/atelier-mcp/` exposes frame listing/navigation (`list_frames` works without the preview) plus state, frame, and scene generation tools.
- **Skills** — `atelier`, `feature-analyst` under `.agents/skills/`.
- **Agents** — `frame-creator`, `scene-creator`, `feature-builder` under `.github/agents/`.

## Coverage

- **Frames**: most components have one. Variants: `auth` only.
- **Scenes**: `AddStudent` demo flow.
- **Feature docs**: framework defined in `features/README.md`; individual feature folders authored as part of full showcase coverage.

## Gaps being closed (MVP)

- **Scene generator** — AI pipeline analogous to the frame generator (`ai/tools/scene-generator/`).
- **Provider-agnostic AI layer** — `.atelier/ai.config.json` + `npm run atelier:setup` so any provider/model works (see [portability.md](./portability.md)).
- **Creator agents** — `frame-creator`, `scene-creator`, `feature-builder` (thin wrappers over MCP tools).
- **Showcase coverage** — frames for every component, real scenes for multi-screen flows, compact feature contracts and derived usage paths.
- **Tooling** — root, `.atelier` and Vite-config strict `typecheck`, Vite preview build, CI (`.github/workflows/atelier.yml`).
