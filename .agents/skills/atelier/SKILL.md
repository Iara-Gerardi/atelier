---
name: atelier
description: "Use when: creating, modifying, or previewing components with Atelier. Covers frame files, network and module mocks, component folder structure, nesting rules, scenes and variants."
---

# Atelier

Atelier is a component preview workbench. Frames (`*.frame.tsx`) live in `atelier/frames/` (`src/atelier/` in a `src/` project); `atelier init` generates `atelier/frames/auto/`, and `atelier gen-frame <file>` generates one frame. A component with behaviour worth previewing gets a frame. Nothing is registered by hand.

## Registry mechanism

Frame files are discovered automatically. Each exports a `meta` named export (name, category, tags, optional variants, network, route, viewport) and a default export of states. Each state renders in its own iframe document with network, navigation and storage guards; declare HTTP responses with `network` mocks (README "Network mocks"). Tools such as MCP `list_frames` read frames statically, so keep `meta.name`, state keys and descriptions literal.

## Reference files

Load these for detailed patterns before writing any code:

| Topic | File |
|-------|------|
| Frame file creation, states, dependency interception | [mock-creation.md](./references/mock-creation.md) |
| Folder structure, nesting rules, component anatomy | [app-architecture.md](./references/app-architecture.md) |
| Scenes, outcomes, gate/fallback, `useSceneOutcome` and the global variant registry | [scenes-and-variants.md](./references/scenes-and-variants.md) |

## Checklist for any new component

- [ ] Component created in `components/` — follow folder/nesting rules in [app-architecture.md](./references/app-architecture.md)
- [ ] Frame file created at `atelier/frames/<ComponentName>.frame.tsx` with `meta` export + default states
- [ ] HTTP requests are answered by `network` mocks on the state or frame
- [ ] If component uses a server action: mock created in `atelier/mocks/actions/` — exports `meta.states` const array, `MockState` type derived from it, setter takes `MockState` as only arg, fixture data lives inside the mock file
- [ ] If component uses a hook that needs mocking: same pattern in `atelier/mocks/hooks/` (the preview syncs `atelier/tsconfig.json` paths)
- [ ] Mock only covers actions/hooks used by a component that has a frame — not every export in the codebase
- [ ] Mock imports types from `.types.ts` only — never from the real implementation file
- [ ] Mock's exported function name and signature match the real action/hook, so the swap is transparent
- [ ] States describe reachable, meaningfully different renders or interactions. Use render-branch evidence to find gaps; branches and state keys are not one-to-one. Run `atelier coverage` for execution evidence, and add `scenario` checks or coverage-plan assertions for expected visible results.
- [ ] A hand-written frame file contains only `meta` and `states` — no helper functions, no constants, no additional exports (generated frames also export `scenarios`)
- [ ] Render functions are logic-less: only setter calls + JSX return; any logic variation that changes the UI is a separate state
- [ ] If the component reacts to a global variant axis (e.g. `auth`), declare it in `meta.variants` and consume `({ variants })` in `render`
- [ ] If the component participates in a multi-screen user flow, a scene under `atelier/scenes/` references its frame — see [scenes-and-variants.md](./references/scenes-and-variants.md)
- [ ] If a scene node should be inaccessible under certain variant values, declare a `gate` paired with a `fallback` node id — see [scenes-and-variants.md](./references/scenes-and-variants.md)
- [ ] The frame's outcome badge shows no problem (`ready`, `empty` or `waiting`)
