# Atelier

A dev-only workbench for Next.js apps. Preview components in isolation, switch between their states, and walk whole user flows without running the backend. Frames, scenes and variants are plain TypeScript files, so AI agents can read them as a spec of how the UI should look and behave.

> **Status: MVP.** Feedback, issues and rough edges are welcome. See [Known limitations](#known-limitations).

- [Try it in 2 minutes](#try-it-in-2-minutes)
- [Install in your app](#install-in-your-app)
- [How a frame runs](#how-a-frame-runs) · [Network mocks](#network-mocks)
- [Key concepts](#key-concepts)
- [Mocking server actions and hooks](#mocking-server-actions-and-hooks)
- [Configuration](#configuration) · [CLI](#cli) · [AI agents and MCP](#ai-agents-and-mcp)
- [Known limitations](#known-limitations) · [Developing Atelier](#developing-atelier)

## Try it in 2 minutes

This repo contains Atelier plus a small example app (`app/`, `components/`, `actions/`, `hooks/`) whose frames, mocks and one scene live in `atelier/`, exactly where an installed project keeps them.

```bash
git clone https://github.com/Iara-Gerardi/atelier.git
cd atelier
npm install
npm run preview        # http://localhost:5173/.atelier/index.html
```

Things to try: pick a frame in the sidebar and switch states in the bar above the canvas; open the **AddStudent** scene, change **Auth** to `guest` (the gate redirects to a 404) and back to `professor`, then press **Get early access** (it fires the default outcome; the caret next to it lists the others); press the grid icon for the canvas: every frame laid out like a Figma component set, with all its states as columns and one row per value of the variant axes it uses.

## Install in your app

Requirements: Node `^20.19` or `>=22.12`, React 19, Next.js 15 or 16 (App Router). The workbench runs in its own Vite server, independent of `next dev`. Atelier works with npm and pnpm, with a flat layout or `src/`, and with whatever aliases your `tsconfig.json` `paths` declare (`@/*`, `~/*`, …).

**1. Install, discover, preview**

```bash
npm install -D @iaragerardi/atelier
npx atelier init        # writes atelier/ (or src/atelier/): graph, previews, discovery report
npx atelier preview     # prints http://localhost:5173/.atelier/index.html
```

`init` runs locally; it uses a model only after `npx atelier setup` or with `--ai` (see [Discover an existing app](#discover-an-existing-app)). Every command finds the project root by walking up to the nearest `package.json`, so it works from any subfolder; pass `--root <dir>` to choose another project.

React, React DOM and Next.js come from your app (peer dependencies). Features that need more are optional and tell you what to install when you use them:

| Feature | Install |
|---------|---------|
| Model-assisted `init --ai`, `gen-frame --ai`, `gen-scene`, `catalog` | `npm install -D ai` (plus `@ai-sdk/<provider>` for a direct provider), then `npx atelier setup --provider <name>` |
| `atelier mcp` | `npm install -D @modelcontextprotocol/sdk` |
| `atelier coverage`, MCP `navigate_to_frame` | `npm install -D playwright && npx playwright install chromium` (or set `ATELIER_CHROMIUM_PATH` to an installed Chrome/Chromium) |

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

**5. Generated output stays out of git.** `init` writes `atelier/.gitignore` (`generated/`, `coverage/`) when there is none; scans rewrite those folders only when their content changes. Atelier writes nothing outside the Atelier folder.

**6. Type-checking.** Atelier's public entries (`@iaragerardi/atelier/config`, `/types`, `/scene`) are compiled `.d.ts` files: they compile under strict flags such as `exactOptionalPropertyTypes` and never pull Atelier's own sources into your type-check. Your root `tsconfig.json` checks `atelier/` like any other folder, but it resolves imports to the real modules, so a frame that calls a mock-only export (`setGetProducts`) fails there. In that case exclude `atelier` from the root config and check it with `atelier/tsconfig.json`; the preview rewrites the alias entries of its `paths` for every mock each time it starts (other entries are kept), so types resolve exactly like the preview:

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": { "baseUrl": "..", "jsx": "react-jsx", "paths": {} },
  "include": ["./**/*.ts", "./**/*.tsx", "../components/**/*.tsx"]
}
```

Then `npx tsc --noEmit -p atelier/tsconfig.json`. This repo's example app does exactly that.

To type frames, scenes and providers against your own variant axes, add `atelier/atelier-env.d.ts` (`atelier init` writes it when it creates `variants.ts`):

```ts
import type { variantAxes } from './variants'

declare module '@iaragerardi/atelier/types' {
  interface Register { variants: typeof variantAxes }
}
```

Then `FrameMeta<'locale'>` accepts only declared axes and `variants.locale` has the declared values. Without it, any axis name and string value type-checks.

**7. Optional: configure** with `atelier.config.ts` at the project root (see [Configuration](#configuration)).

### Project providers

To supply app context in every frame, export a default React wrapper from `atelier/providers.tsx` (or `src/atelier/providers.tsx`). It receives `frame`, `state`, `variants` (every axis with its current value) and `children`. Export `variants` from the same file to make axes global: they then apply to every frame without `meta.variants`, appear in the VariantBar and get their own rows in the canvas.

```tsx
export const variants = ['locale', 'theme'] as const

export default function Providers({ variants, children }: ProviderProps) {
  return <IntlProvider locale={variants.locale}><Theme mode={variants.theme}>{children}</Theme></IntlProvider>
}
```

Mirror server actions under `atelier/mocks/` to keep server-only modules out of the preview.

### How a frame runs

Every live frame state, and every scene node, runs in its own iframe document. The workbench shell never renders project code and never loads your global stylesheet; it learns which frames exist from a hidden document that loads the frame modules. A typed `postMessage` bridge carries diagnostics, network and navigation logs and scene dispatches. Each change of frame, state, relevant variant or viewport loads a fresh document, so module-level mock state starts over. Before any project module runs, the frame document installs these guards:

- **Network.** `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `sendBeacon` are answered by declarative mocks or blocked (see [Network mocks](#network-mocks)). A storm guard stops more than 20 requests to the same URL in 2 s, and a document makes at most 500 requests. Images, video, fonts and CSS are not intercepted.
- **Navigation.** Links, anchors, form submissions, `location.*`, `router.push/replace`, `redirect()` and `window.open` never leave the frame document. A query- or hash-only change (tabs synced to `?tab=`) updates the frame's own URL. Anything else is dispatched as a scene outcome or logged as blocked. `alert`, `confirm` and `prompt` are logged instead of blocking the page.
- **Storage.** `localStorage`, `sessionStorage` and `document.cookie` are in memory and start empty (or from the state's `storage` and `cookies`). IndexedDB names are namespaced to the document. `BroadcastChannel` and service workers are disabled.
- **Route.** `window.location`, `usePathname()`, `useSearchParams()` and `useParams()` report the frame's `meta.route` (default `/`), never the workbench URL. A `[locale]` segment takes the `locale` variant when no param is given.

The toolbar above each frame shows the **outcome** (ready, empty, waiting, render error, app error, server-only, async component, redirect, not found, network blocked, request storm, broken media, navigation blocked, unresponsive). It also has a viewport picker (auto, 390×844, 768×1024, 1280×800, or `meta.viewport`) and two buttons. **Close overlays** hides portals, open dialogs and scroll or pointer locks inside the frame; controlled modals ignore Escape, so this is the way out. **Reset frame** reloads the document. **Log** lists requests, navigations, blocked APIs and errors.

Limits: by default frame documents share the workbench's origin and main thread. A synchronous infinite loop in a frame freezes the whole tab, and same-origin frames are not a security boundary (code can still reach `window.parent`). To give frames their own process, serve them from another site, for example `VITE_ATELIER_FRAME_ORIGIN=http://127.0.0.1:5173` while you open the workbench on `http://localhost:5173`; the dev server must answer on both names. A heartbeat then marks a hung frame *unresponsive* while the shell keeps working. Seeds and the route apply before project code runs; state and frame network mocks apply once the frame module has loaded, so requests made while modules are being imported see only the project mocks. Scene files (`*.scene.tsx`) run in the workbench document: keep them to metadata and gates, without app imports.

**The canvas (overview).** Every thumbnail is captured by its own hidden frame document: the same runtime, guards, mocks, providers, route and scenario steps as the live frame, in a fresh realm, so one state's leftovers (portals, `html` classes, history changes, storage) never reach another. The document waits until it is *settled* — the same signal the live frame shows: React rendered, the DOM quiet for 150 ms, no mocked request in flight, no Suspense fallback, no short timer pending (≤ 2 s), images decoded, fonts loaded, the state's `ready` signal met and its scenario run — for at most 4 s, then snapshots itself. Thumbnails carry the outcome badge of the live frame (*render error*, *app error*, *waiting*…), from the same classification. Only settled results are cached for the session; a capture that did not settle is shown as *waiting* and retried twice with a longer budget, then offers **Retry**. A `pending: true` network mock is an intentional loading state and counts as settled. The canvas lays cells out in fixed boxes (from `meta.viewport`), shows immediately and captures the cells in view first. Editing a file recaptures only the frames that import it; editing providers, network mocks, variants or the global stylesheet recaptures everything. Thumbnails render in shadow roots with the stylesheets captured from their document (including CSS-in-JS), so host CSS and element ids stay inside the cell.

### Network mocks

Declare responses per state, per frame (`meta.network`) or for the whole project (default export of `atelier/network.ts`). The first match wins, state before frame before project:

```tsx
export const meta: FrameMeta = {
  name: 'Inbox', category: 'Mail',
  network: [{ url: '/api/messages', json: [{ id: 1, subject: 'Hi' }] }],
}

const states: Record<StateKey, ComponentState> = {
  loaded: { render: () => <Inbox /> },
  empty: { render: () => <Inbox />, network: [{ url: '/api/messages', json: [] }] },
  loading: { render: () => <Inbox />, network: [{ url: '/api/messages', pending: true }] },
  failing: { render: () => <Inbox />, network: [{ url: '/api/messages', status: 500, json: { error: 'down' } }] },
  offline: { render: () => <Inbox />, network: [{ url: '/api/messages', error: 'network' }] },
  firstVisit: { render: () => <Inbox />, storage: { local: { onboarded: '0' } }, cookies: { session: 'abc' } },
}
```

A mock has `url` (a same-origin path such as `/api/items/*`, an absolute URL such as `https://api.example.com/v1/**`, or a RegExp), and optionally `method`, `status`, `json` or `body`, `headers`, `delayMs`, `pending`, `error: 'network' | 'abort'`, `once`, `label`, and `events` (messages for a WebSocket or EventSource). Unmatched requests fail like a refused connection (`TypeError: Failed to fetch`), so your app's error branches run. They never reach a backend. `atelier/network.ts` can also `export const policy = { unmatched: 'passthrough-get' }` to let unmatched same-origin GETs reach the preview dev server (for files in `public/`), and can tune `stormLimit`, `stormWindowMs` and `maxRequests`.

### Discover an existing app

`atelier init` writes `atelier/generated/graph.json` first. It then discovers three sets of definitions in parallel and saves them in `atelier/generated/init.json`:

- **Scenes** chain observed navigation into flows (`/ → /login → /canvas`), at most 32. Each transition keeps the literal the app writes (`/en/login`, `` `/canvas/${id}` ``), the route it matches (locale prefix, `basePath`, query and `[id]`/`[...slug]` segments resolved), how the user triggers it (`Click "Back to login"`, `Submit form`, `Redirect`) and its file and line. Routes that only redirect are passed through; links in components that three or more routes render (headers, footers) are shared navigation, kept as edges rather than flows.
- **Global variants** come from typed sources: `locale` from a `[locale]`/`[lang]` segment, a `locales` array or `messages/<locale>.json`; axes like `theme` from a hook whose return type is a string union (`useTheme(): 'light' | 'dark'`) read in two or more files; and axis-named props (`theme`, `locale`, `role`…) with the same union in several components. An axis is written to `variants.ts` only when previews can apply it: a prop binding, the `[locale]` route param, a generated hook mirror, or a `next-intl` provider. Frames list the axes they bind or whose hook their render tree calls, so locale is a VariantBar axis, never a pair of `en`/`es` states. Init then also writes `atelier-env.d.ts`, `atelier/axes.tsx` and `atelier/providers.tsx` (unless you own `providers.tsx`). A context with a signed-in user stays per-frame context states.
- **Frame states** list declared states, code-derived candidates and proposed states with evidence. A project without frames also gets candidate components and screens.

Init writes previews to `atelier/frames/auto/<Name>.frame.tsx` (a disambiguated name such as `ui/Button` nests) and `atelier/scenes/auto/<route-slug>.scene.tsx` (`home-login-canvas`), plus a variant registry when needed. Projects with `src/app` or `src/components` use `src/atelier/`. Run `npx atelier preview` to explore them. Reruns with the same sources write the same bytes. A generated frame keeps its name across runs; a new component with a taken name gets the shortest distinguishing path (`ui/Button`), and page frames are named after their route (`VerifyEmailPage`) with `meta.route`. When you edit a generated file it becomes yours: init rewrites its first line to `// Owned by you (was generated by atelier init)` and never changes it again. If a target path is user-owned, init stops before changing anything.

`init.json` records the Atelier version and a hash of the generator that produced it (a different one reruns discovery), the hash of every input file, the origin (`static` or `model`) of each flow and axis, and every generated file with what it renders or adapts. `atelier scan` reports `init.stale` with the files changed since.

Each generated state is planned as a **scenario**: the props to pass, each with its provenance (`usage`, `public`, `component-default`, `context-default` or `synthetic`), the contexts to provide, the network requests the state expects and how to answer them, interaction steps and at least one assertion. The frame exports these as `scenarios` next to each `render`, and `init.json` stores them under `previews.frames`. What the file on disk contains is what runs. See [docs/generated-previews.md](docs/generated-previews.md).

- **Real usages first.** Props, children, accessible names and data sets are copied from static JSX consumers, including `*.dev.tsx`, stories and fixtures. Atelier resolves literals and module constants and never evaluates code. Components that only wrap `children` and have no consumer get a labelled `demo` composition and an `empty` edge state.
- **Honest values.** Media props resolve to the consumer's literal, a matching file in `public/`, or a bundled placeholder copied to `atelier/placeholders/`, labelled synthetic. Props typed `any`, `unknown` or an unresolved import are not guessed: the component is skipped with `needs-fixture`.
- **Valid props.** The `default` state passes required props only, so the component's own defaults render. Enum and boolean props add one state per value, union members get their own props, and identical states merge. Props are checked with `satisfies` and an in-memory type check, which drops a failing state with the diagnostic (`type-error`).
- **States from behaviour.** A fetch on mount yields `loading`, `error`, `empty`, `ready` and `selected` scenarios with network expectations. Local union state changed by a click yields a state with that click step. Contexts read through hooks get a typed test adapter (the exported context's provider, or a generated mock mirror under `atelier/mocks/`) and states derived from the value type. The layout that provides each context in the app is recorded. Candidates and model proposals that none of these mechanisms reach are kept in `init.json` as `unrealized`, with a reason.
- **What is left out, and why.** Async components and render trees that reach async or server-only code (`next/headers`, `next-intl/server`, `server-only`, Node built-ins) are skipped with the dependency chain. Providers and controllers without UI are listed under `previews.nonVisual`. Every skip is a structured record (`kind`: frame, state, scene or axis) with a reason code: for scenes `missing-step-frame`, `same-frame-consecutive`, `redirect-only-route`, `dynamic-target-unmatched`, `scene-exists` and `scene-cap`; for axes `no-adapter`, `too-few-consumers` and `context-scenarios`. The CLI groups them by reason.

Sample data cannot infer business constraints such as valid relationships between IDs in separate props. Navigation discovery currently uses Next.js file routes, literal React Router paths, and internal links or navigation calls with statically known destinations.


**Models are opt-in.** Init never sends anything because an API key happens to be in your environment. It uses a model only after `npx atelier setup` (which writes `atelier/ai.config.json`), or for one run with `--ai` or `--model <id>`; `--static` forces local analysis. Before the first request it prints the provider, the model and what it sends: route transitions, axis candidates and frame evidence, which include route paths, component and symbol names, link text and render conditions, but no file contents. Each analysis makes one bounded request with no automatic retries. The gateway model defaults to `openai/gpt-5-mini`; `ATELIER_INIT_MODEL` changes it. A model groups transitions into named flows, proposes extra frame states, and reviews (relabels or rejects) the static axis candidates; it cannot invent an axis. Missing credentials or a failed analysis leave the local results.

For optional decision scoring, `--decisions jev` (with `TYPESAFE_API_KEY`) sends the validated proposals and their evidence to TypeSafe's Jev in one batch and drops proposals below 0.7. If scoring fails, the proposals are kept unscored and `init.json` records `scoring.error`.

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

A frame file exports `meta` (name, category, optional tags, variants, `network`, `route`, `viewport` and `layout: 'centered' | 'fullscreen'`) and a default object of states. A state has `render`, an optional `description`, and optional fixtures: `network`, `storage`, `cookies` and `route`. Two more fields help previews and coverage tell a finished render from an unfinished one: `ready` (a CSS selector that must match, or a predicate over the frame document) and `scenario` (`steps` such as `{ action: 'click', target: { role: 'button', name: 'General' } }`, then `assert` checks such as `{ assert: 'text', text: 'No channels' }`). The runtime runs the steps after the first render settles and evaluates the checks; a failed step or check shows as *scenario check failed* in the live frame, the canvas and coverage. Frames written by `atelier init` carry their scenarios this way, with their network expectations as the state's `network` mocks. Render functions stay logic-less: call mock setters, return JSX. Anything that changes what the user sees deserves its own state. The **StateBar** above the canvas switches between them.

### Mocks

Atelier puts every file under `atelier/mocks/` in place of the real module at the same path: `atelier/mocks/actions/user.ts` replaces `@/actions/user` (and `../actions/user`) everywhere in the preview, except inside the mock itself, which may import the real module by its relative path to wrap it. Components keep their real imports, so what you preview is what ships. Next.js modules (`next/navigation`, `next/link`, `next/image`, `next/headers`, `next/cache`) and `server-only` and `next-intl/server` get built-in shims. Server-only APIs (`cookies()`, `headers()`, `getTranslations()`, a `server-only` import) throw a typed error that the outcome badge reports as *server-only*. For data your components fetch over HTTP, prefer [network mocks](#network-mocks) to module mocks.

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
- Navigation from the frame (`<Link>`, `<a>`, `router.push`, a form submit, `location.assign`, `redirect()`) that matches an outcome's `href` dispatches that outcome. Matching ignores the app's `basePath`, a leading locale segment (`/en/login` matches `/login`), trailing slashes and the hash; `[id]`, `[...slug]` and `[[...slug]]` match like Next.js routes; the query only counts when the outcome's `href` has one; `/` matches only `/`; the most specific outcome wins. `basePath` and the locales come from the literals in `next.config.*` and the values of a `locale` variant axis; set `basePath` / `locales` in `atelier.config.ts` when they are computed.
- A dispatched outcome moves the scene to its target node, so a hand-written A → B → C scene advances node by node. The target is `to: '<node id>'` when set, otherwise the node whose id is the outcome id, otherwise the only node showing the outcome's `frame` and `state` (or its `frame`). Without a target node the scene stays on its node and shows the outcome's frame and state.
- **Scene log** (scene bar): every dispatch, every navigation no outcome matched (with the candidates and the reason) and every outcome that changed nothing (*no-op*).
- Components dispatch outcomes themselves through the public scene runtime: `import { useSceneOutcome } from '@iaragerardi/atelier/scene'`. `useSceneOutcome()` returns `null` outside a scene, otherwise `{ outcomes, dispatch(id), dispatchByHref(href) }`. Use it for `trigger: 'auto'` outcomes (for example when a mocked request resolves) or for a mocked button that turns the node's outcomes into a split button, as the example app's `@/components/ui/Button` mock does:

  ```tsx
  // atelier/mocks/components/ui/Button.tsx — mirrors @/components/ui/Button in the preview
  import type { ComponentProps } from 'react'
  import { useSceneOutcome } from '@iaragerardi/atelier/scene'
  import { Button as Real } from '../../../../components/ui/Button' // the mock may import what it replaces

  export function Button(props: ComponentProps<typeof Real>) {
    const scene = useSceneOutcome()
    const primary = scene?.outcomes.find((outcome) => outcome.default)
    if (!primary) return <Real {...props} />
    return <Real {...props} data-atelier-outcome={primary.id} onClick={() => scene!.dispatch(primary.id)} />
  }
  ```

  The example app's version (`atelier/mocks/components/ui/Button.tsx`) adds the caret menu with the other outcomes.
- A **gate** runs on every render; when it returns `false` the scene shows the `fallback` node, and flipping the variant back restores the flow.

### Project scan

`atelier scan` builds a graph of your source and the Atelier files without executing them. It reports broken scene references, mocks whose exports no longer match the real module, unknown variants, and which frames each feature uses. While the preview runs, the same scan reruns on every change; results show in the terminal and in the indicator at the bottom left of the workbench. The indicator counts every severity (“2 errors · 1 warning · 138 notes”, or “No errors · 138 notes”); notes (info findings such as unresolved CSS imports or frames without a feature) are listed collapsed in its popover. “· previews stale” means sources changed since `atelier init` generated the previews. If a frame throws, or a frame module fails to load, the workbench shows an error for that frame and keeps working.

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

`atelier.config.ts` (or `.mts`, `.js`, `.mjs`) is optional; every field has a default. It runs as ESM whatever your package's `"type"`, unknown keys or wrong types stop the preview with a clear error, and the preview restarts by itself when you edit it.

```ts
import { defineAtelierConfig } from '@iaragerardi/atelier/config'

export default defineAtelierConfig({
  port: 6006,
})
```

`<atelier>` below is `atelier/`, or `src/atelier/` when the app lives under `src/`.

| Option | Default | Purpose |
|--------|---------|---------|
| `alias` | your `tsconfig.json` `paths` | Extra or overriding import aliases (`{ '~': 'src' }`). Without tsconfig `paths`, `@` points at the source folder. `baseUrl` imports also resolve. |
| `framesDir` | `<atelier>/frames` | Where frames live. |
| `mocksDir` | `<atelier>/mocks` | Where mocks live. |
| `globalCss` | `app/globals.css` (`src/app/globals.css`) | Your global stylesheet, loaded into every frame. `false` to skip. |
| `port` | `5173` | Preview port (`npx atelier preview --port` overrides it). |
| `nextShims` | `true` | Shims for `next/navigation`, `next/link`, `next/image`, `next/font/google`, `next/headers`, `next/cache`, `next-intl/server` and `server-only`. |
| `basePath` | `basePath` literal of `next.config.*` | Stripped from navigations before scene outcomes match them. |
| `locales` | `i18n.locales` literal of `next.config.*` | Locale prefixes stripped before scene outcomes match (`/en/login` ≈ `/login`); the values of a `locale` variant axis are added. |
| `envPrefixes` | `['NEXT_PUBLIC_']` | Env vars inlined into the preview as `process.env.*`. Like in Next.js, they become visible to anyone who can load the preview. |
| `scanOnChange` | `true` | Rerun the scan on every change while the preview runs (`ATELIER_SCAN=0` also disables it). |

Styles: your own PostCSS config (for example Tailwind's `postcss.config.mjs`) applies to your stylesheets in the preview. The workbench chrome ships precompiled and needs nothing from your setup.

## CLI

Run `npx atelier <command> --help` for every option. All commands accept `--root <dir>`. Exit codes: `0` success, `1` the command failed (for `scan --ci`/`--check`: error findings), `2` invalid command line; `preview` and `mcp` exit with `128 + signal` when stopped (130 for Ctrl+C, 143 for SIGTERM) and never leave a server running.

| Command | What it does |
|---------|--------------|
| `atelier init` | Build the project graph and discover flows, global variants and frame states; write previews. Local unless `atelier setup` ran or `--ai`/`--model <id>` is passed; `--static` never calls a model. `--decisions jev\|off`, `--refresh`, `--json`. |
| `atelier preview` | Start the workbench on localhost. `--port <n>`, `--strictPort`, `--open` / `--no-open` (default: open only in an interactive terminal outside CI), `--host <address>` to expose it (prints a warning). |
| `atelier scan` | Build the project graph and report problems, including imports that would break a frame. `--ci`: read-only, fails only on errors. `--check`: also fails on drift from your last local scan. `--watch`: rescan on change. `--json`. `--review`: Jev review of affected states (sends component source). |
| `atelier coverage` | Render frames in headless Chromium and record which render branches ran; starts its own instrumented preview unless `--url` is given. `--frame`, `--state`, `--plan <file>`. Each capture waits for the frame's settle signal. See [docs/project-graph.md](docs/project-graph.md). |
| `atelier gen-frame <file>` | Generate `atelier/frames/<Name>.frame.tsx` for any source file with the same pipeline as `init`. `--preview` prints instead of writing; `--force` replaces an existing frame; `--ai` lets the configured model propose extra states. |
| `atelier gen-scene` | Ask the configured model to wire existing frames into a scene (needs `atelier setup` or `--model`). `--preview`, `--force`. Flows observed in your routes come from `init`. |
| `atelier catalog` | Draft first feature contracts for an app with none: a model proposes them, TypeSafe Jev reviews them (`TYPESAFE_API_KEY`). `--preview` (default) or `--write`. |
| `atelier setup` | Choose the AI provider and model (writes `atelier/ai.config.json`). `--provider` is required. |
| `atelier mcp` | Start the MCP server for coding agents (stdio). |

## AI agents and MCP

**MCP server.** `npx atelier mcp` speaks MCP over stdio. Tools: `list_frames`, `get_frame_info`, `navigate_to_frame`, `generate_frame`, `generate_scene`, `scan_project`, `trace_frame`, `capture_frame_coverage`. Listing frames and scanning work without the preview: they read the files statically and never run them. With `npx atelier preview` running, `navigate_to_frame` opens the frame state in headless Chromium, waits for it to settle and returns its outcome, a screenshot, page errors and the rendered text. The server finds the preview through `--url`, then `ATELIER_URL`, then the URL a running `atelier preview` records in `atelier/generated/preview.json`, then the configured port. Needs `@modelcontextprotocol/sdk` (and `playwright` for `navigate_to_frame`).

Claude Code (`.mcp.json`) and Cursor (`.cursor/mcp.json`):

```json
{ "mcpServers": { "atelier": { "type": "stdio", "command": "npx", "args": ["atelier", "mcp"] } } }
```

VS Code (`.vscode/mcp.json`):

```json
{ "servers": { "atelier": { "type": "stdio", "command": "npx", "args": ["atelier", "mcp"] } } }
```

**AI provider.** `npx atelier setup --provider <gateway|openai|anthropic|google>` picks one (Vercel AI Gateway, or a direct provider). Atelier reads only the configured provider's key variable from the environment or `.env*` and passes it to the client; it never loads your environment into its process. Without `atelier setup`, nothing calls a model.

**In this repo** (not shipped in the package): `AGENTS.md` (read by Copilot, Cursor, Codex and Claude Code; `CLAUDE.md` imports it), skills in `.agents/skills/` (`.claude/skills` links to it) and custom agents in `.github/agents/`. Copy the ones you want into your project. Host-by-host details: [docs/portability.md](docs/portability.md).

## Known limitations

- **Async Server Components cannot render in a frame.** The preview runs in the browser, where React re-invokes an async component in a loop. The storm guard stops it and the outcome badge says *async component*. Frame the presentational component and pass it the data the server component would fetch.
- **Frames share the workbench's main thread and origin** unless you serve them from another site (see [How a frame runs](#how-a-frame-runs)). A frame stuck in a synchronous loop freezes the tab.
- **Custom interactions** can require project-specific mocks. Automatic scenes support matching internal navigation.
- **Overview thumbnails are DOM copies.** Canvases become images (a WebGL canvas without `preserveDrawingBuffer` becomes a labelled placeholder), videos their current frame or poster, embedded pages a labelled box; interactive behavior is not captured. Each thumbnail is a fresh document, so a large canvas takes a while to fill (cells in view go first).
- **Your PostCSS config drives your styles.** The preview uses the project's own PostCSS config (Tailwind v4 via `@tailwindcss/postcss` is tested); other CSS pipelines are untested.
- **Some AI features use an external service.** `init --decisions jev`, `catalog` and `scan --review` call TypeSafe's Jev model and need `TYPESAFE_API_KEY`; everything else works without it.
- **Windows:** the installed CLI uses Windows-safe paths and runs in CI (`init`, `scan`); the browser preview is tested on Linux. To develop Atelier itself, clone with `git config core.symlinks true` so `.claude/skills` resolves.

## Developing Atelier

| Path | Contents |
|------|----------|
| `.atelier/` | Workbench UI and frame runtime (shipped as source, compiled by the host's Vite), registry, config, Next shims |
| `atelier/` | The example app's frames, mocks, scene, variants and coverage plan (`atelier/tsconfig.json` type-checks them) |
| `ai/tools/` | Scanner, coverage, generators |
| `scripts/` · `bin/` | CLI (`scripts/cli/`), commands and the MCP server; `scripts/build.mjs` builds `dist/` |
| `test/` | Browser e2e tests (`test/e2e/`, fixture project `test/fixtures/e2e-app` with frames in `test/fixtures/frames`), CLI fixtures (`test/fixtures/projects/`) and the pack smoke test (`test/pack/`) |
| `app/` · `components/` · `actions/` · `hooks/` | Example app used as the showcase |

```bash
npm run typecheck                 # workbench, example app (atelier/), tools and Vite config
npm test                          # unit tests, including the real CLI as a child process
node bin/atelier.mjs scan --ci    # the check CI runs
npm run build                     # dist/: compiled CLI, Vite config, .d.ts, workbench CSS
npm run test:e2e                  # browser tests of the frame runtime (test/e2e, ATELIER_CHROMIUM=<chrome>)
npm run test:pack                 # pack, install into fresh Next apps, smoke-test (PW_CHROMIUM=<chrome> to pick a browser)
```

In a checkout, `node bin/atelier.mjs <command>` runs the TypeScript sources (through `tsx`); the published package runs the compiled `dist/`. `ATELIER_CLI=dist` forces the compiled build. CI runs typecheck, tests and the scan on every pull request, plus the pack smoke on Node 20/22 × Next 15/16 and a CLI-only run on Windows (`.github/workflows/atelier.yml`). Deeper notes on design and internals live in [`docs/`](docs/README.md).
