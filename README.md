# Atelier

A dev-only workbench for Next.js apps. Preview components in isolation, switch between their states, and walk whole user flows without running the backend. Frames, scenes and variants are plain TypeScript files, so AI agents can read them as a spec of how the UI should look and behave.

> **Status: MVP.** Feedback, issues and rough edges are welcome. See [Known limitations](#known-limitations).

- [Try it in 2 minutes](#try-it-in-2-minutes)
- [Install in your app](#install-in-your-app)
- [Key concepts](#key-concepts)
- [Mocking server actions and hooks](#mocking-server-actions-and-hooks)
- [Configuration](#configuration) · [CLI](#cli) · [AI agents and MCP](#ai-agents-and-mcp)
- [Known limitations](#known-limitations) · [Developing Atelier](#developing-atelier)

## Try it in 2 minutes

This repo contains Atelier plus a small example app (`app/`, `components/`, `actions/`, `hooks/`) with frames and one scene already written.

```bash
git clone https://github.com/Iara-Gerardi/atelier.git
cd atelier
npm install
npm run preview        # opens http://localhost:5173/.atelier/index.html
```

Things to try: pick a frame in the sidebar and switch states in the bar above the canvas; open the **AddStudent** scene, change **Auth** to `guest` (the gate redirects to a 404) and back to `professor`, then use the **Go to success** button; press the grid icon for the canvas: every frame laid out like a Figma component set, with all its states as columns and one row per value of the variant axes it uses.

## Install in your app

Requirements: Node `^20.19` or `>=22.12`, React 19, Next.js 15 (App Router). The workbench runs in its own Vite server, independent of `next dev`.

**1. Install**

```bash
npm install -D @iaragerardi/atelier
npx atelier init
npx atelier preview
```

**2. Optional: add scripts** to your `package.json`:

```json
{
  "scripts": {
    "atelier": "atelier preview",
    "atelier:scan": "atelier scan"
  }
}
```

**3. Optional: add a custom frame** at `atelier/frames/Greeting.frame.tsx`:

```tsx
import { Greeting } from '@/components/Greeting'
import type { ComponentState, FrameMeta, StateKey } from '@iaragerardi/atelier/types'

export const meta: FrameMeta = { name: 'Greeting', category: 'Demo' }

const states: Record<StateKey, ComponentState> = {
  default: { description: 'Signed-in greeting', render: () => <Greeting name="Ada" /> },
  loading: { description: 'Name still loading', render: () => <Greeting name="" loading /> },
}

export default states
```

**4. Run it:** `npm run atelier`. Frames are discovered automatically; there is nothing to register.

**5. Ignore generated output** in `.gitignore`:

```
/atelier/generated/
/atelier/coverage/
```

**6. Optional: type-check frames.** TypeScript skips dot-folders, so `atelier/` is not checked by your root `tsconfig.json`. Add `atelier/tsconfig.json`; the preview fills in `paths` for every mock each time it starts, so types resolve exactly like the preview:

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": { "baseUrl": "..", "jsx": "react-jsx", "paths": {} },
  "include": ["./**/*.ts", "./**/*.tsx", "../components/**/*.tsx"]
}
```

Then `npx tsc --noEmit -p atelier/tsconfig.json`.

**7. Optional: configure** with `atelier.config.ts` at the project root (see [Configuration](#configuration)).

### Project providers

To supply app context in every frame, export a default React wrapper from `atelier/providers.tsx` (or `src/atelier/providers.tsx`). It receives `children`, `frameName` and `stateKey`. Mirror server actions under `atelier/mocks/` to keep server-only modules out of the preview.

### Discover an existing app

`atelier init` writes `atelier/generated/graph.json` first. It then discovers three sets of definitions in parallel and saves them in `atelier/generated/init.json`:

- **Scenes** group routes connected by observed navigation and identify matching preview frames, where present. Each transition includes the source file and line.
- **Global variants** list declared axes and propose shared axes with enumerated values and a default.
- **Frame states** list declared states, code-derived candidates and proposed states with evidence. A project without frames also gets candidate components and screens.

Init creates previews directly in `atelier/frames/auto/` and `atelier/scenes/auto/`, plus a variant registry when needed. Projects with `src/app` or `src/components` use `src/atelier/`. Earlier `.atelier/` frames and scenes are still loaded. Run `npx atelier preview` to explore them. Reruns refresh generated files and preserve edited previews.

Atelier derives sample props from TypeScript, including nested data, collection items and callback results. The development server also fills missing fixtures in unedited legacy frames in memory. It checks the generator checksum before applying this compatibility step. Sample data cannot infer business constraints such as valid relationships between IDs in separate props.

The overview captures frames in a reusable, separate browser document. Fixed elements stay inside their cells and the live frame surface. The staging iframe runs trusted project code with same-origin access. It does not prevent API calls or isolate storage. Mock side effects before previewing a project. A snapshot is a DOM copy, so canvas pixels, video playback and interactive behavior may differ from the live frame. “No visible output” can mean an intentionally closed state, a provider without UI or missing input data.

Automatic frames use exported synchronous components, sample props and enum or boolean controls. Global axes bind to matching enum props. State changes that require live data, context providers or custom interactions may need mocks. The report lists skipped screens and flows. Navigation discovery currently uses Next.js file routes, literal React Router paths, and internal links or navigation calls with statically known destinations.

With a configured API key, each analysis with evidence makes one bounded request with no automatic retries. The gateway model defaults to `openai/gpt-5-mini`. Pass `--model <id>` or set `ATELIER_INIT_MODEL` to choose a different discovery model within the provider selected by `atelier setup`. Models receive a sample of graph-derived project evidence, including route paths, symbol names and render conditions. `--static` runs locally without making model requests. Missing credentials or a failed analysis leave the local evidence available. The report shows which workflows used a model and how much evidence they reviewed.

For optional inline decision scoring, use `--decisions jev` with `TYPESAFE_API_KEY` or `--decisions gemini` with `GEMINI_API_KEY`. Each active workflow sends its validated proposals and supporting evidence to the selected service in one batch. Proposals below 0.7 are dropped. Observed transitions and local prop cases remain available. Scoring defaults to off and requires a configured generator. Use `--static` to keep everything local.

Run `npx atelier init --refresh` to redo discovery for an unchanged graph, or add `--json` to send the report to stdout.

## Key concepts

| Concept | What it is | Lives in |
|---------|-----------|----------|
| **Frame** | One component previewed in isolation, with a named set of states. | `atelier/frames/<Name>.frame.tsx` |
| **State** | One meaningful render of a frame: `loading`, `error`, `empty`, `success`… Each is a `render()` function. | the frame's default export |
| **Mock** | A browser-safe replacement for a module the component imports (server actions, data hooks). Same path, same exports. | `atelier/mocks/<same path as the import>` |
| **Variant** | A global axis the whole app reacts to, such as auth role or locale. Layered on top of frames and scenes. | `atelier/variants.ts` |
| **Scene** | A user flow: nodes that point at `(frame, state)`, connected by outcomes. | `atelier/scenes/<Name>.scene.tsx` |
| **Feature contract** | A short note naming a feature's goal and entry points; the scan derives which frames it uses. | `atelier/features/<slug>/index.md` or `features/<slug>/index.md` |

### Frames and states

A frame file exports `meta` (name, category, optional tags and variants) and a default object of states. Render functions stay logic-less: call mock setters, return JSX. Anything that changes what the user sees deserves its own state. The **StateBar** above the canvas switches between them.

### Mocks

Atelier aliases every file under `atelier/mocks/` over the real module at the same path: `atelier/mocks/actions/user.ts` replaces `@/actions/user` everywhere in the preview. Components keep their real imports, so what you preview is what ships. Next.js modules (`next/navigation`, `next/link`, `next/image`, `next/headers`) get built-in shims.

### Variants, and how they differ from states

A value is a **variant** only if all three hold; otherwise it is a frame **state**:

1. It comes from outside the component tree (session, config, device, feature flag).
2. It persists when the user navigates to another screen.
3. It is orthogonal: any state of the frame can combine with any value.

Auth role, locale and theme are variants. Form status, empty versus full list, an open modal or a fetch error are states. A frame opts into the axes it reacts to with `meta.variants: ['auth'] as const` and reads them in `render({ variants })`. The **VariantBar** shows the axes the current frame or scene depends on.

### Scenes, outcomes and gates

```tsx
const scene: SceneDef = {
  initial: 'form',
  nodes: {
    form: {
      frame: 'SignupForm', state: 'idle',
      gate: ({ variants }) => variants.auth !== 'guest',   // access control
      fallback: 'denied',                                 // node shown when the gate fails
      outcomes: [
        { id: 'success', frame: 'Confirmation', state: 'success', trigger: 'Click Submit', description: 'Account created', default: true },
        { id: 'error', frame: 'Confirmation', state: 'error', trigger: 'Click Submit', description: 'Email already used' },
      ],
    },
    denied: { frame: 'NotFound', state: 'default' },
  },
}
```

- An **outcome** is a transition to a *different* frame. Changing state within the same frame is the StateBar's job.
- The primary action of a component becomes a split button listing the node's outcomes, as long as the component uses `@/components/ui/Button` instead of a raw `<button>` (see [Known limitations](#known-limitations) for installed projects).
- A **gate** runs on every render; when it returns `false` the scene shows the `fallback` node, and flipping the variant back restores the flow.

### Project scan

`atelier scan` builds a graph of your source and the Atelier files without executing them. It reports broken scene references, mocks whose exports no longer match the real module, unknown variants, and which frames each feature uses. While the preview runs, the same scan reruns on every change; results show in the terminal and in the indicator at the bottom left of the workbench. If a frame throws, the workbench shows an error card for that frame and keeps working.

## Mocking server actions and hooks

Mock only what a framed component imports, keep the real function's name and signature, and import types from a `*.types.ts` file rather than from the real module:

```ts
// atelier/mocks/actions/product.ts  →  replaces @/actions/product
import type { Product } from '@/actions/product.types'

export const meta = { states: ['success', 'empty', 'error'] as const }
export type MockState = (typeof meta.states)[number]

const fixtures: Record<MockState, () => Promise<Product[]>> = {
  success: async () => [{ id: '1', name: 'Lamp', price: 30 }],
  empty: async () => [],
  error: async () => { throw new Error('Service unavailable') },
}

let current: MockState = 'success'
export function setGetProducts(state: MockState) { current = state }
export async function getProducts(): Promise<Product[]> { return fixtures[current]() }
```

In the frame: `render: () => { setGetProducts('empty'); return <ProductList key="empty" /> }`. The `key` makes React remount the component so it fetches again. Full patterns, including hooks: [`.agents/skills/atelier/references/mock-creation.md`](.agents/skills/atelier/references/mock-creation.md).

## Configuration

`atelier.config.ts` is optional; every field has a default. Unknown keys or wrong types stop the preview with a clear error.

```ts
import { defineAtelierConfig } from '@iaragerardi/atelier/config'

export default defineAtelierConfig({
  alias: { '@': 'src' },
})
```

| Option | Default | Purpose |
|--------|---------|---------|
| `alias` | `{ '@': '.' }` | Import aliases; mirror your `tsconfig` `paths`. |
| `framesDir` | `atelier/frames` | Where frames live. |
| `mocksDir` | `atelier/mocks` | Where mocks live. |
| `globalCss` | `app/globals.css` | Your global stylesheet, loaded into every frame. `false` to skip. |
| `port` | `5173` | Preview port. |
| `nextShims` | `true` | Shims for `next/navigation`, `next/link`, `next/image`, `next/headers`. |
| `envPrefixes` | `['NEXT_PUBLIC_']` | Env vars exposed to the preview as `process.env.*`. |
| `scanOnChange` | `true` | Rerun the scan on every change while the preview runs (`ATELIER_SCAN=0` also disables it). |

## CLI

| Command | What it does |
|---------|--------------|
| `atelier init` | Build the project graph and discover flows, global variants and frame states. |
| `atelier preview` | Start the workbench. |
| `atelier scan` | Build the project graph and report problems. `--ci`: read-only, fails only on errors. `--check`: also fails on drift from your last local scan. `--watch`: rescan on change. |
| `atelier coverage` | Render frames in a headless browser and record which render branches ran (needs the preview running with `ATELIER_COVERAGE=1`). See [docs/project-graph.md](docs/project-graph.md). |
| `atelier gen-frame` · `gen-scene` | Generate a frame or scene with an LLM; falls back to a template without an API key. |
| `atelier gen-states` | List a component's candidate states from its source code. See [docs/state-manifests.md](docs/state-manifests.md). |
| `atelier catalog` | Propose initial feature contracts for an app with none. |
| `atelier setup` | Choose the AI provider and model for the generators (writes `atelier/ai.config.json`). |
| `atelier mcp` | Start the MCP server for coding agents. |

## AI agents and MCP

- **Instructions:** `AGENTS.md` (read by Copilot, Cursor, Codex and Claude Code; `CLAUDE.md` imports it).
- **Skills:** `.agents/skills/` (with `.claude/skills` symlinked to it). `atelier` covers frames, mocks, scenes and variants; `feature-analyst` maintains feature contracts.
- **Custom agents:** `frame-creator`, `scene-creator` and `feature-builder` in `.github/agents/` (Copilot format).
- **MCP server:** preconfigured in `.vscode/mcp.json`, `.cursor/mcp.json` and `.mcp.json`. Tools: `list_frames`, `get_frame_info`, `navigate_to_frame`, `generate_frame`, `generate_scene`, `generate_states`, `scan_project`, `trace_frame`, `capture_frame_coverage`. Listing frames and scanning work without the preview running.
- **AI provider:** `atelier setup` picks one (Vercel AI Gateway by default; OpenAI, Anthropic and Google also supported). Generators work without a key using templates.

These files ship in this repo; when you install Atelier in another project you currently copy the ones you want. Host-by-host details: [docs/portability.md](docs/portability.md).

## Known limitations

- **Async Server Components cannot render in a frame.** The preview runs in the browser. Frame the presentational component and pass it the data the server component would fetch; the error card says this when it happens.
- **Custom interactions** can require project-specific mocks. Automatic scenes support matching internal navigation.
- **Tailwind CSS v4 is assumed** for your global stylesheet: the preview runs `@tailwindcss/postcss` on CSS. Other setups are untested.
- **Some AI features use an external service.** `gen-states` review, `catalog` and `scan --review` call TypeSafe's Jev model and need `TYPESAFE_API_KEY`; everything else works without it.
- **Windows:** clone with `git config core.symlinks true` so `.claude/skills` resolves.

## Developing Atelier

| Path | Contents |
|------|----------|
| `.atelier/` | Workbench UI, registry, config, Next shims, plus the example app's frames, mocks and scene |
| `ai/tools/` | Scanner, coverage, generators |
| `scripts/` · `bin/` | CLI entry points and the MCP server |
| `app/` · `components/` · `actions/` · `hooks/` | Example app used as the showcase |

```bash
npm run typecheck              # workbench, tools and Vite config
npm test                       # unit tests
npm run atelier:scan -- --ci   # the check CI runs
```

CI runs all three on every pull request (`.github/workflows/atelier.yml`). Deeper notes on design and internals live in [`docs/`](docs/README.md).
