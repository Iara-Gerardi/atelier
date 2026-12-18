# Atelier — Agent Instructions

## What Atelier is

Atelier is a dev-only workbench that previews a React/Next.js app's components ("frames") in their meaningful states, walks flows ("scenes") and global axes ("variants") without the backend. Project files live in `atelier/` (`src/atelier/` when the app lives under `src/`): `frames/`, `mocks/`, `scenes/`, `variants.ts`, `providers.tsx`, `network.ts`. `atelier init` generates `atelier/frames/auto/` and `atelier/scenes/auto/`; frames you write go directly in `atelier/frames/`. Nothing is registered by hand. The user-facing reference is `README.md`.

**For detailed patterns, load the `atelier` skill** (`.agents/skills/atelier/SKILL.md`).

> **Skip workflows:** If the user's message includes `--no-workflow`, skip all automatic skill loading and documentation steps for that request.

Commands: `npx atelier <command>` in a project that installed Atelier; `npm run atelier -- <command>` in this repo.

---

## How frames run

The workbench shell never imports frame modules: a hidden manifest document loads them and sends their metadata over a typed `postMessage` bridge. Each live frame state and each scene node renders in its own iframe document, which installs network, navigation, storage and error guards before any project code runs. A frame module that fails to load is listed in the sidebar instead of breaking the workbench. Details: README "How a frame runs", `docs/frame-runtime.md`.

The type contract is published as `@iaragerardi/atelier/types` (source `.atelier/registry/types.ts`). The essentials:

```ts
interface FrameMeta<TKeys extends VariantKey = never> {
  name: string; category: string; tags?: string[]
  variants?: readonly TKeys[]
  network?: NetworkMock[]          // responses for every state of the frame
  route?: FrameRoute               // app route reported by next/navigation and window.location
  viewport?: FrameViewport         // 'auto' | 'mobile' | 'tablet' | 'desktop' | { width, height }
  layout?: 'centered' | 'fullscreen'
}
interface ComponentState<TKeys extends VariantKey = never> {
  render: (ctx: { variants: Pick<VariantValues, TKeys> }) => ReactNode
  description?: string
  network?: NetworkMock[]          // checked before frame and project (atelier/network.ts) mocks
  storage?: { local?: Record<string, string>; session?: Record<string, string> }
  cookies?: Record<string, string>
  route?: Partial<FrameRoute>
  scenario?: { steps?: ScenarioStep[]; assert?: ScenarioAssertion[] }
  ready?: string | ((document: Document) => boolean)
}
interface Outcome { id: string; frame: string; state: StateKey; to?: string /* node id */; trigger: string | 'auto'
  description: string; href?: string; default?: boolean; set?: PartialVariants }
interface SceneNode { frame: string; state: StateKey; outcomes?: Outcome[]; gate?: (ctx) => boolean; fallback?: string }
interface SceneDef { initial: string; nodes: Record<string, SceneNode> }
interface ProviderProps { frame: string; state: StateKey; variants: VariantValues; children: ReactNode }
```

Axis names and values come from the project: `atelier/atelier-env.d.ts` augments `interface Register { variants: typeof variantAxes }` (init writes it). Without it every axis is a `string`.

Rules that follow from the runtime:
- Requests a frame makes are blocked unless a `network` mock answers them; never rely on a backend. Prefer `network` mocks for HTTP data and module mocks (`atelier/mocks/<same path>`) for server actions and hooks.
- Navigation is never followed. In scenes, give outcomes the `href` the component navigates to (locale prefix, basePath, query and `[id]` segments are normalized) and `to: '<node id>'` so the scene advances; the scene log lists ignored and no-op transitions.
- Components dispatch outcomes with `useSceneOutcome()` from `@iaragerardi/atelier/scene` (`null` outside a scene).
- A failed `scenario` step or check is the `scenario-failed` outcome in the live frame, the canvas and coverage.
- Do not import app components from `*.scene.tsx`: scene files run in the workbench document.
- After changing a frame, check the outcome badge (or `data-atelier-outcome` on `iframe[data-atelier-frame-host]`, or MCP `navigate_to_frame`): `ready`/`empty`/`waiting` are fine, anything else needs fixing.

---

## Scenes & Variants

- **Variants** are cross-cutting global axes (auth role, locale, theme) declared once in `atelier/variants.ts`, each value with a label and description. Use the state-vs-variant test in `docs/conventions.md` before adding one; page-local state is a frame `state`. Frames opt in with `meta.variants: ['auth'] as const` and read `render({ variants })`. Axes exported as `variants` from `atelier/providers.tsx` apply to every frame.
- **Scenes** (`atelier/scenes/*.scene.tsx`) declare `initial` + `nodes`; each node points at an existing `(frame, state)` and may declare `outcomes` and `gate` + `fallback` (access control only).
- **Outcomes are frame transitions only**: `outcome.frame` must differ from the node's frame. Same-frame state changes belong on the StateBar.
- A dispatched outcome moves the scene to its target node (`to`, else inferred from the outcome id or its frame/state).
- Outcomes are dispatched by navigation that matches their `href`, or by components through `useSceneOutcome()`. The example app's `@/components/ui/Button` mock (`atelier/mocks/components/ui/Button.tsx`) wraps the real Button and turns a node's outcomes into a split button; a project wanting the same writes its own mock (README "Scenes, outcomes and gates").

When a frame reacts to a variant axis: (1) declare it in `meta.variants`, (2) destructure `({ variants })` in `render`, (3) include the axis value in the React `key` if module-mock setters depend on it.

---

## Feature documentation

When a feature is built or its goal, entry points or user flow change, **load the `feature-analyst` skill** (`.agents/skills/feature-analyst/SKILL.md`) before writing its contract: one `features/<slug>/index.md` (or `atelier/features/<slug>/index.md`) with `slug`, `name`, `goal` and `entries`; optional `exclude` and `scenes`. Frames and dependencies are derived from the graph, not listed by hand.

While `atelier preview` runs, the dev server rescans on every relevant change and shows findings in the workbench (bottom left) and terminal. Otherwise run `atelier scan` after functional changes; `atelier scan --ci` is the read-only check CI runs.

**Do not load this skill for:** bugfixes that do not alter user-facing behavior, style or refactor changes, or adding frame states for behavior that already existed.

---

## Creator agents & AI provider

Three agents in `.github/agents/` (Copilot format) automate frames, scenes and feature contracts over the MCP tools (`generate_frame`, `generate_scene`, `list_frames`, …):

| Agent | Use when | Produces |
|-------|----------|----------|
| `frame-creator` | one component needs a frame | `atelier/frames/<Component>.frame.tsx` |
| `scene-creator` | existing frames need wiring into a multi-screen flow | `atelier/scenes/<Name>.scene.tsx` |
| `feature-builder` | a whole feature was added or changed | frames → scene → feature contract, by delegation |

`atelier gen-frame <file>` (MCP `generate_frame`) needs no model: it runs the `init` pipeline for one file. Models are opt-in: nothing calls one until `atelier setup --provider <name>` wrote `atelier/ai.config.json`, or `--ai`/`--model` is passed. `atelier gen-scene` needs a model and fails with a reason without one. Never hardcode a provider or model in agent files. Other hosts: `docs/portability.md`.

---

## Checklist for any new component

- [ ] Component created in `components/`, following the skill's `app-architecture.md`
- [ ] Frame at `atelier/frames/<ComponentName>.frame.tsx` (or `atelier gen-frame <file>`), with `meta` and default states
- [ ] HTTP data declared as `network` mocks; server actions and hooks mocked at `atelier/mocks/<same path>` with `meta.states`, a `MockState` type and a setter (see `mock-creation.md`)
- [ ] Mocks cover only what framed components import; they import types from `.types.ts` and keep the real name and signature
- [ ] States cover loading, error, success and every meaningfully different render
- [ ] Global axes declared in `meta.variants` and consumed via `({ variants })`
- [ ] Multi-screen flows have a scene under `atelier/scenes/`, listed in the feature contract's `scenes`
- [ ] Access-controlled scene nodes declare `gate` + `fallback`
- [ ] The outcome badge shows no problem, and `atelier scan` shows no errors for the touched frames and scenes
