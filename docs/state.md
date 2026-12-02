# Current state

Snapshot of what exists today. Update when a pillar materially changes.

## Built and working

- **Core engine** — registry auto-discovery (`.atelier/registry/`), frames, scenes, variants, mocked `Button`, Vite aliases (`vite.atelier.config.ts`), registry API at `/api/registry`.
- **Visualization** — `.atelier/PreviewShell.tsx` with frame / scene / canvas modes, `StateBar`, `VariantBar`, `SceneCanvas`, `ComponentCanvas`, `CanvasGrid`. **Lab Mode** (`LabFrame`, `LabPanel`, `ai/tools/lab/`, feature-flagged off by default via `lab: false` / `ATELIER_LAB=1`) interprets component code + live DOM to rank editable style, prop, copy, layout, and constant controls, saves throwaway UI experiments, previews/commits codebase diffs, and dismantles throwaway labs.
- **AI frame generator** — `ai/tools/frame-generator/` + CLI (`npm run gen-frame`) + MCP tool, with deterministic fallback when the LLM is unavailable.
- **Cheap state manifests** — deterministic JSX/TSX AST extraction plus one Jev validation request (`npm run gen-states` / `generate_states`); see [state-manifests.md](./state-manifests.md).
- **Project graph** — directed source/Atelier references, derived feature usages, impact reports and optional cached Jev review (`atelier:scan`, `atelier:watch`, `atelier:catalog`).
- **Render evidence** — preview branch instrumentation and isolated Playwright executions with explicit assertions (`atelier:coverage`); see [project-graph.md](./project-graph.md).
- **MCP server** — `scripts/atelier-mcp/` exposes registry navigation plus state, frame, and scene generation tools.
- **Skills** — `atelier`, `bugfix`, `feature-analyst`, `scene-coverage` under `.github/skills/`.
- **Agents** — `frame-creator`, `scene-creator`, `feature-builder` under `.github/agents/`.
- **QA lifecycle** — `qa/{pending,verified,archived,suites}/`.

## Coverage

- **Frames**: most components have one. Variants: `auth` only.
- **Scenes**: `AddStudent` demo flow.
- **Feature docs**: framework defined in `features/README.md`; individual feature folders authored as part of full showcase coverage.

## Gaps being closed (MVP)

- **Scene generator** — AI pipeline analogous to the frame generator (`ai/tools/scene-generator/`).
- **Provider-agnostic AI layer** — `.atelier/ai.config.json` + `npm run atelier:setup` so any provider/model works (see [portability.md](./portability.md)).
- **Creator agents** — `frame-creator`, `scene-creator`, `feature-builder` (thin wrappers over MCP tools).
- **Showcase coverage** — frames for every component, real scenes for multi-screen flows, compact feature contracts and derived usage paths.
- **Tooling & Lab Mode** — root & `.atelier` strict `typecheck`, Vite preview build, and low-cost **Lab Mode** workflow (`atelier:lab`, MCP `lab_*`, live UI store/commit/dismantle).
