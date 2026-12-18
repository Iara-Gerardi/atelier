# Atelier docs

Start with the root [README](../README.md): installation, key concepts, configuration, CLI and known limitations are all there. The files below go deeper; keep each under ~60 lines.

| File | Read it when you want to know… |
|------|--------------------------------|
| [vision.md](./vision.md) | Why Atelier exists and the pillars that define "done". |
| [state.md](./state.md) | What is built today and what is still open. |
| [conventions.md](./conventions.md) | Repo conventions, the state-vs-variant test and doc size budgets. |
| [frame-runtime.md](./frame-runtime.md) | How frames run in isolated documents: guards, bridge, outcome classification, process isolation. |
| [project-graph.md](./project-graph.md) | How the scan, impact reports and render coverage work. |
| [generated-previews.md](./generated-previews.md) | How `atelier init` decides frames and states, the scenario format, provenance and skip reasons. |
| [state-manifests.md](./state-manifests.md) | How `gen-states` extracts candidate states from source. |
| [portability.md](./portability.md) | What each AI host loads, the AI-provider setup and the npm packaging plan. |
| [complex-app-readiness.md](./complex-app-readiness.md) | Gaps found when applying Atelier to a large, stateful front end. |

Agent-facing material: `AGENTS.md`, skills in `.agents/skills/`, agents in `.github/agents/`. Feature contracts: `features/<slug>/index.md` (see [features/README.md](../features/README.md)).
