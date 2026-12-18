# Generated previews

`atelier init` turns the project graph into frames under `atelier/frames/auto/`. This page describes how each frame and state is decided, the scenario format the frames export, and the records `atelier/generated/init.json` keeps for everything that was not generated.

## Pipeline

1. **Analysis** (`ai/tools/project-init/analysis.ts`). During the graph scan, each source file is read with the type checker. Atelier records the top-level declarations and what they reach (project declarations, external modules, network calls, contexts read and provided). It records component props for each union member, which props end up in `src`, `poster` or `href`, early-return guards, click-driven local state and fetch-on-mount patterns. It also records static JSX usages of every project component, and `createContext` declarations. No application code is evaluated.
2. **Render-tree dependencies** (`runtime-deps.ts`). For each component, Atelier walks the closure of declarations it references. A project mock under `atelier/mocks/` stops the walk. The result lists server-only modules, async components rendered as JSX, network sites, server actions, and contexts that are read but not provided inside the tree. For each context, Atelier walks `app/**/layout.tsx` on the routes that render the component to find where the app provides it.
3. **Scenario planning** (`scenarios.ts`). The component is classified. A visual component gets a list of scenarios.
4. **Adapters** (`adapters.ts`). Each unmet context gets a test adapter.
5. **Emission and type check** (`emit.ts`, `previews.ts`). Frames are printed and type-checked in memory against the project. A failing state is dropped with its diagnostic. Then the write plan is checked and applied.

## Classification

| Outcome | When | Recorded as |
|---|---|---|
| Frame | An exported synchronous component that renders its own elements | `previews.frames[<file>]` |
| `async-component` | The component itself is async (a server component) | `previews.skipped[]` |
| `server-only` | Its render tree reaches `next/headers`, `next/cache`, `next/server`, `next-intl/server`, `server-only`, a Node built-in, a database client, or renders an async component | `previews.skipped[]` with `chain` |
| `non-visual` | It renders only a context provider around `children`, only `children`, or nothing | `previews.nonVisual[]` with the contexts it provides and its network sites |
| `needs-fixture` / `fixture-truncated` | A required prop has no static value: `any`, `unknown`, an unresolved import, or a recursive or too-large type | `previews.skipped[]` |
| `type-error` | The generated props do not type-check | `previews.skipped[]`, per state, with the diagnostic |
| `no-exported-component`, `use-server` | The candidate file exports no component, or is a `'use server'` module | `previews.skipped[]` |
| `missing-step-frame`, `same-frame-consecutive`, `redirect-only-route`, `dynamic-target-unmatched`, `scene-exists`, `scene-cap` | A transition or flow could not become a scene | `previews.skipped[]` (`kind: 'scene'`) |

Components whose tree reaches the network are still generated. They list `requires: ['network']` and the call sites.

## States

- **`default`**: required props only, so the component's own defaults render. A default that crashes exposes a bug in the app; it is not patched.
- **Union members**: one state per member of a discriminated props union, keyed by the discriminant, with only that member's props.
- **Enum and boolean props**: one state per value that differs from the default. A boolean used only after an early-return guard (`if (!showVideo) return …`) is combined with the guard's passing value.
- **`usage`**: the best static consumer. A complete usage ranks first, then `*.dev.tsx`, stories and fixtures, then the most frequent attribute set. Children are copied when every tag can be imported. A component that renders only an icon in its consumers keeps that icon and `aria-label` in every state.
- **`demo` / `empty`**: a component that forwards `children` and has no consumer gets a labelled synthetic composition (`data-atelier-synthetic`) and an edge state without children.
- **Local state**: `useState` with a literal union or boolean that a click handler sets. The scenario carries the click step.
- **Fetch on mount**: an effect that requests data and sets loading, error and data state yields `loading` (pending), `error` (network error), `empty` (200 with `[]`), `ready` (200 with a typed synthetic list), and `selected` (ready, plus a click on the first item). Other states of the same frame answer with the `ready` response.
- **Contexts**: states derived from the context's value type, for example `loading`, `anonymous` and `authenticated` for a `{ user: User | null; loading: boolean }` value.

Identical states merge. Merged keys remain as `aliases`. Static candidates and model proposals that none of these mechanisms reach are kept on the state definition as `unrealized: [{ key, origin, reason, evidence }]`. A model proposal whose key or `prop=value` evidence matches a planned state gives that state its description.

## Values and provenance

Every prop records where its value came from:

- `usage`, with `file:line` of the attribute, or of the module constant it names;
- `public`, with the file in `public/` that matches the URL pattern the component builds (for example `${basePath}-desktop.jpg`);
- `component-default` or `context-default`;
- `synthetic`, with a short reason.

Media props never receive `#` or placeholder words. Without a usage or a `public/` match, Atelier copies a bundled placeholder into `atelier/placeholders/`. Atelier owns that folder and rewrites it on every run. Links fall back to a known app route. Lists of a discriminated union get one item per member.

## Scenario format

Each frame exports `scenarios`, keyed like its states, and each state references its entry:

```ts
type Scenario = {
  key: string
  description: string
  origin: 'static' | 'usage' | 'context' | 'model'
  props: Record<string, { value: unknown; source: string; ref?: string; detail?: string }>
  context?: Record<string /* file#Context */, { value: unknown; source: string; adapter: string }>
  network: { match: { method: string; url: string /* '*' marks dynamic parts */ }
             respond: { status: number; json?: unknown } | 'pending' | 'network-error'
             evidence: string }[]
  steps: { action: 'click'; target: { role: string; name?: string } | { text: string } }[]
  assert: ({ assert: 'mounts' } | { assert: 'visible' } | { assert: 'text'; text: string }
         | { assert: 'role'; role: string; name?: string } | { assert: 'enabled'; target: Locator }
         | { assert: 'differs'; from: string })[]
  evidence: string[]
  aliases?: string[]
}
```

Values are JSON. JSX values appear as `{ $jsx: tag }`, imports as `{ $import }`, and callbacks as `{ $callback }`. The `render` function holds the printable form: a typed props object (`satisfies React.ComponentProps<typeof Preview>`) wrapped in the context adapters. `scenario.network` is printed as the state's `network` mocks (the one mechanism the runtime uses); the runtime runs `steps` and `assert`.

## Context adapters

When a component reads a context that nothing in its tree provides:

- If the context object is exported, the frame renders `<Context.Provider value={…}>`.
- If only hooks and providers are exported, Atelier writes a mock mirror at `atelier/mocks/<same path>.tsx`. Its hooks read the current scenario value and fall back to the `createContext` default. Its providers pass `children` through. The mirror imports the real module's types only, so the scan's mock-contract check applies, and no session code, environment variable or credential is loaded.
- An existing project mock at that path is never replaced. The frame then records the context as unmet (`context-unmet` in `previews.findings`).

A generated mirror replaces the module in every preview, including hand-written frames. Edit it, and it becomes yours.

## Global axes

Axis candidates (`variants.candidates` in `init.json`) come from typed sources only: a `[locale]` segment, `locales` arrays and `messages/<locale>.json` files; project hooks returning a string union; axis-named props with the same union in two or more files; and auth contexts (reported, kept as context states). Each candidate lists its `sources`, `consumers`, `routes`, `adapters` and `status`. `promoted` axes go to `variants.ts`; a `proposed` one carries a reason (`no-adapter`, `too-few-consumers`, `context-scenarios`, `model-rejected`) and also appears in `previews.skipped` as `kind: 'axis'`.

A frame subscribes to an axis when a prop binds to it (`"locale": variants["locale"]`), when its render tree calls the axis hook, or when it is a page under `[locale]` (`meta.route`). For hook axes init writes `atelier/axes.tsx` (current values), `atelier/providers.tsx` (wraps every frame with them, plus `NextIntlClientProvider` when the project uses `next-intl` and has message files) and a mirror of the hook module under `atelier/mocks/` that returns the VariantBar value. A `providers.tsx` you wrote is never replaced; hook axes then stay `proposed`.

## Scenes

Flows are maximal paths over the observed transitions (at most 6 routes), from routes nothing links to, then `/`, then any transition left; at most 32 are written (`scene-cap` for the rest). Shared navigation (a component that 3 or more routes render) and routes whose page cannot be previewed are not flow steps. A flow is split where a step has no frame. Each outcome has `href` (the literal the app navigates to, or the route pattern when it is dynamic), `trigger` (link or button text and handler kind) and `set: { locale }` when the link carries a locale prefix. `previews.scenes` maps each scene file to its steps and transitions with evidence.

## Reruns

Generated frames are named after their frame (`frames/auto/Badge.frame.tsx`, `frames/auto/ui/Button.frame.tsx`) and record the component on their second line (`// Preview of components/Badge.tsx#Badge`), so a rerun keeps each file and name; scenes are named after their routes (`scenes/auto/home-login-canvas.scene.tsx`). Init also writes `atelier/.gitignore` (`generated/`, `coverage/`) when there is none. Generated files start with `// Generated by atelier init <hash>`. A file whose body no longer matches the hash is user-owned and is never overwritten; init rewrites its first line to `// Owned by you (was generated by atelier init)`. If a planned target is user-owned, init stops before writing anything. Stale generated frames, scenes, mirrors and axis adapters are removed after the new files are in place. Frame names are kept across runs; a new name collision is resolved by path (`ui/Button`). `init.json` holds `generator` (version and source hash), `inputFiles` and `previews.adapters`; a different generator reruns discovery, and `atelier scan` reports `init.stale`.

`atelier gen-frame <file>` runs the same pipeline for one file and writes `atelier/frames/<Name>.frame.tsx`, which is yours from then on.
