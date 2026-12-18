# Atelier — Agent Instructions

## What Atelier is

Atelier is a component preview workbench. Every component in `components/` must have a corresponding frame file (`*.frame.tsx`) in `.atelier/frames/`. The registry is assembled automatically — no manual registration is needed.

**For detailed patterns, load the `atelier` skill** (`.agents/skills/atelier/SKILL.md`).

> **Skip workflows:** If the user's message includes `--no-workflow`, skip all automatic skill loading and documentation steps for that request.

---

## Registry mechanism

Frame files are discovered with `import.meta.glob`; nothing is registered by hand. The workbench **shell never imports frame modules**: a hidden manifest document loads them and sends their metadata (names, states, axes, route, viewport) over a typed `postMessage` bridge. Each live frame state and each scene node renders in its own iframe document (`.atelier/runtime/`), which installs network, navigation, storage and error guards before any project code runs. A frame module that fails to load is listed in the sidebar instead of breaking the workbench. See README "How a frame runs" and `docs/frame-runtime.md`.

The type contract lives in `.atelier/registry/types.ts` (published as `@iaragerardi/atelier/types`). The essentials:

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
}
interface NetworkMock { url: string | RegExp; method?: string | string[]; status?: number; json?: unknown; body?: string
  headers?: Record<string, string>; delayMs?: number; pending?: boolean; error?: 'network' | 'abort'; once?: boolean
  events?: { afterMs?: number; data: unknown }[]; label?: string }
interface Outcome { id: string; frame: string; state: StateKey; to?: string /* node id */; trigger: string | 'auto'; description: string
  href?: string; default?: boolean; set?: PartialVariants }
interface SceneNode { frame: string; state: StateKey; outcomes?: Outcome[]; gate?: (ctx) => boolean; fallback?: string }
interface SceneDef { initial: string; nodes: Record<string, SceneNode> }
interface ProviderProps { frame: string; state: StateKey; variants: VariantValues; children: ReactNode }
```

Axis names and values come from the project: `atelier/atelier-env.d.ts` augments `interface Register { variants: typeof variantAxes }`. Without it every axis is a `string`.

Rules that follow from the runtime:
- Requests a frame makes are blocked unless a `network` mock answers them; never rely on a backend. Prefer `network` mocks for HTTP data and module mocks for server actions.
- Unmocked navigation is logged, never followed. In scenes, give outcomes the `href` the component navigates to (locale prefix, basePath, query and `[id]` segments are normalized) and `to: '<node id>'` so the scene advances; the scene log lists ignored and no-op transitions.
- Components dispatch outcomes with `useSceneOutcome()` from `@iaragerardi/atelier/scene` (`null` outside a scene).
- States may declare `scenario: { steps, assert }` and `ready`; a failed step or check is the `scenario-failed` outcome in the live frame, canvas and coverage.
- Do not import app components from `*.scene.tsx`: scene files run in the workbench document.
- Check the outcome badge (or `data-atelier-outcome` on `iframe[data-atelier-frame-host]`) after changing a frame: `ready`/`empty`/`waiting` are fine, anything else needs fixing.

---

## Scenes & Variants

Atelier has two extra concepts that build on top of frames:

- **Variants** — a central, typed registry of **cross-cutting global axes** (e.g. `auth: 'guest' | 'student' | 'professor' | 'admin'`) declared once in `atelier/variants.ts`. Axes exported as `variants` from `atelier/providers.tsx` apply to every frame (the provider receives all values). Each axis carries a label + description, and each value carries label + description metadata so agents and the variant-bar tooltip can pick values intelligently. Page-local state (cart contents, form status, modal open, pagination, …) is **not** a variant — it belongs as a frame `state`. Frames opt into the axes they care about via `meta.variants: ['auth'] as const`, and their `render({ variants })` receives the typed values. The variant bar is scoped: in frame mode it shows the axes the frame opts into; in scene mode it also shows axes read by node gates or flipped by outcome `set`. Use the state-vs-variant test in `docs/conventions.md` before adding an axis.

- **Scenes** — flows that live in `.atelier/scenes/*.scene.tsx`. A scene declares `initial` + `nodes`, where each node points at an existing `(frame, state)` and may declare `outcomes` (declarative "what could the user do here?") and `gate` + `fallback` (access control). Scenes are auto-discovered — do not register them manually.

- **Outcomes are *frame transitions only*.** An outcome is `{ id, frame, state, trigger, description, default?, set? }` where `frame` **must point at a different frame than the node's own** — same-frame state navigation belongs on the **StateBar** that sits above the canvas, not on the dropdown. The mocked `@/components/ui/Button` (see below) reads the node's outcomes and renders a split button whose primary face keeps the component's real label and fires the outcome with `default: true`; the caret menu lists every outcome as "Go to <outcome.id>". After dispatch, the user is "downstream": the rendered frame and state are determined by the outcome (and may then be re-navigated via the StateBar without going back through the dropdown).

- **StateBar vs. outcome dropdown.** The StateBar previews any of the *current rendered frame's* declared states. The outcome dropdown lists only the states that are *reachable as outcomes* from the entry node — typically a strict subset of the target frame's states. If a frame has a state that the real feature never reaches from this node, leave it out of `outcomes`; users can still preview it via the StateBar.

- **Node changes**: a dispatched outcome moves the scene to its target node (`to`, else inferred from the outcome id or its frame/state). **Gate + fallback** handles access control. `gate({ variants })` runs every render of the node; when it returns false, `SceneCanvas` renders the `fallback` node's frame inline (the URL keeps the user's intended `node` so flipping a variant immediately swings the render back). Use gates for access control only.

- **Mocked Button** — `.atelier/mocks/components/ui/Button.tsx` is Vite-aliased over `@/components/ui/Button` (the same trick used for action/hook mocks). In standalone frame mode it re-exports the real Button; in scene mode it becomes the scene-aware split dropdown. **This means a component participates in scenes purely by importing `@/components/ui/Button`** — no per-frame wrapping. Use the Button primitive instead of inline `<button>` for primary actions and form submits.

When adding a frame that should react to a variant axis: (1) declare it in `meta.variants`, (2) destructure `({ variants })` in `render`, (3) include the axis value in the React `key` so the frame remounts when it changes (mocks like `setGetProducts` only run on render).

---

## Feature documentation

When a new feature is built or an existing feature's goal, entry points, or user flow changes, **load the `feature-analyst` skill** (`.agents/skills/feature-analyst/SKILL.md`) before writing its contract. Maintain one `features/<slug>/index.md` with `slug`, `name`, `goal`, and `entries`; optional `exclude` and `scenes` express boundaries and authored flows. Frames and dependencies are derived from the directed graph, not listed manually. A frame can be used by several features.

While `npm run preview` runs, the dev server rescans on every relevant change and shows errors/warnings in the workbench (bottom-left) and terminal. Without the preview, run `npm run atelier:scan` after functional changes and review affected artifacts and findings. `npm run atelier:scan -- --ci` is the read-only, baseline-free check CI runs. Initial AI catalog discovery (`npm run atelier:catalog`) runs once for an uninitialized app; subsequent changes update the existing catalog incrementally. Unclassified entries require a documented decision, not an arbitrary feature label.

**Do not load this skill for:** bugfixes that do not alter user-facing behavior, style or refactor changes, or adding Atelier frame states for behavior that already existed.

---

## Creator agents & AI provider

Three agents automate frames, scenes and feature contracts for a newly prompted feature. They are thin instructions over the MCP server's tools (`generate_frame`, `generate_scene`, `list_frames`, …), so they behave identically on any host assistant:

| Agent | Use when | Produces |
|-------|----------|----------|
| `frame-creator` (`.github/agents/frame-creator.agent.md`) | one component needs a frame | `.atelier/frames/<Component>.frame.tsx` |
| `scene-creator` (`.github/agents/scene-creator.agent.md`) | existing frames need wiring into a multi-screen flow | `.atelier/scenes/<Name>.scene.tsx` |
| `feature-builder` (`.github/agents/feature-builder.agent.md`) | a whole feature was added/changed | frames → scene → feature contract, by delegation |

**AI provider is configurable and not assumed.** Run `npm run atelier:setup` once to pick a provider/model/key (written to `.atelier/ai.config.json`); the Vercel AI Gateway is the universal default. Nothing calls a model until it exists (or `init --ai` is passed). `atelier gen-frame <file>` needs no model: it runs the `init` pipeline for one file. `atelier gen-scene` asks the configured model and fails with a reason when there is none; flows observed in routes come from `atelier init`. Never hardcode a provider or model in agent files.

**Host portability.** The agent files in `.github/agents/` use Copilot's format. Every other host follows the same workflows through this file, the skills in `.agents/skills/` and the MCP server; see `docs/portability.md`.

---

## Checklist for any new component

- [ ] Component created in `components/` — follow folder/nesting rules in the skill's `app-architecture.md`
- [ ] Frame file created at `.atelier/frames/<ComponentName>.frame.tsx` with `meta` export + default states
- [ ] If component uses a server action: mock created in `.atelier/mocks/actions/` with `meta.states` const array, `MockState` type derived from it, fixture data inside the mock file, and setter that takes `MockState` as its only arg
- [ ] If component uses a hook: same mock pattern in `.atelier/mocks/hooks/` + path added to `.atelier/tsconfig.json`
- [ ] Mock only covers actions/hooks used by components that have frames — not every export in the codebase
- [ ] Mock imports types from `.types.ts` only; exported name and signature match the real function
- [ ] States cover: loading, error, success, and any meaningful interaction variants
- [ ] If the frame's behavior depends on a global variant axis (auth, locale, theme, …), declare `meta.variants: [...] as const` and consume them via `({ variants }) => …`
- [ ] Primary actions and form submits use `@/components/ui/Button` (not inline `<button>`) so they participate in the scene's outcome dropdown automatically
- [ ] If the component participates in a multi-screen user flow, a scene under `.atelier/scenes/` references its frame and the relevant feature contract lists it in `scenes`
- [ ] If a scene node should be inaccessible under certain variant values, it declares a `gate` paired with a `fallback` node id
- [ ] After functional changes, the scan (preview status or `npm run atelier:scan`) shows no errors for the touched frames and scenes
