# Conventions

Dev preferences and the rules agents must follow in this repo.

## Documentation: strict, short, scannable

Docs exist so devs actually read them and agents spend few tokens. Hard size budgets:

| File | Budget | Shape |
|------|--------|-------|
| `docs/*.md` | ≤ 60 lines | Orientation notes, tables over prose. |
| `features/<slug>/index.md` | Usually ≤ 20 lines | Feature contract + optional brief scope paragraph. |

Prefer bullets and tables. Never restate code in prose. Feature boundaries follow distinct goals, not document length. Keep only intent and entry points in the catalog; derive frame usage and dependencies from the graph.

## Frames & scenes

- Project files live in `atelier/` (`src/atelier/` in a `src/` app): frames in `atelier/frames/*.frame.tsx` (`atelier init` owns `frames/auto/`), module mocks that mirror real import paths in `atelier/mocks/`, scenes in `atelier/scenes/`. `.atelier/` is Atelier's own workbench, never project files.
- One word per concept: **frame** (a component preview with states), **mock** (a module replaced in the preview), **scene** (a flow of frames). Never "story".
- A scene `outcome.frame` must differ from the node's own `frame` (outcomes are frame transitions). Intra-frame states use the StateBar; omit `scenes` from a single-screen feature contract when no scene is needed.
- Scene outcomes fire from navigation that matches their `href`, or from `useSceneOutcome()`; the example app's Button mock uses the latter.
- Variants are only cross-cutting global axes (declared in `atelier/variants.ts`). Page-local state is a frame `state`, never a variant.
- State or variant? It is a **variant** only if all three hold; otherwise it is a frame **state**:
  1. The value comes from outside the component tree (session, env/config, device, feature flag).
  2. It persists when the user navigates to another screen.
  3. It is orthogonal: any state of the frame can combine with any value.
  Examples: auth role, locale, theme → variant. Form status, empty vs. full list, modal open, fetch error → state.
- A scene's VariantBar shows every axis its frames declare, its gates read, or its outcomes `set`; frames do not need to opt into an axis just to make a gate controllable.

## Mocks

- Mock only the actions/hooks used by components that have frames.
- Mocks import types from the real `*.types.ts`; exported name + signature match the real function.
- Keep mocks logic-less: a setter installs the impl, the export delegates to it.

## Code

- TypeScript strict; no `any` at boundaries.
- Don't add comments/docstrings to code you didn't change.
- Reversible local actions freely; confirm before destructive or shared-system actions.

## Workflow routing

- New feature / changed flow → `feature-analyst` skill; maintain `features/<slug>/index.md` and run `atelier scan` (`npm run atelier -- scan` in this repo).
- Initial catalog discovery runs once via `atelier catalog`; subsequent features are documented incrementally. Review unresolved entries and stale coverage instead of relabeling unrelated features.
- Append `--no-workflow` to a request to skip automatic skill/doc steps.
