import type { ReactNode } from 'react'

// ---------------------------------------------------------------------------
// Variant axes (C4): generic over the project's own registry.
// ---------------------------------------------------------------------------

export interface VariantValue<T extends string = string> {
  value: T
  label: string
  description: string
}

export interface VariantAxis<T extends string = string> {
  label: string
  description: string
  values: readonly VariantValue<T>[]
  default: T
}

/**
 * Augment this interface once per project so frames, scenes and providers are
 * typed against the project's own axes (`atelier init` writes this file as
 * `atelier/atelier-env.d.ts`):
 *
 * ```ts
 * declare module '@iaragerardi/atelier/types' {
 *   interface Register { variants: typeof import('./variants').variantAxes }
 * }
 * ```
 *
 * Without it every axis name is a `string` and every value is a `string`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Register {}

/** The project's axes, or a permissive record when the project registers none. */
export type RegisteredAxes = Register extends { variants: infer A extends Record<string, VariantAxis> }
  ? A
  : Record<string, VariantAxis>

export type VariantKey = keyof RegisteredAxes & string

type AxisValue<A> = A extends { values: readonly (infer V)[] } ? V extends { value: infer T extends string } ? T : string : string

export type VariantValues = { [K in VariantKey]: AxisValue<RegisteredAxes[K]> }
export type PartialVariants = Partial<VariantValues>

export type StateKey = string

export interface RenderContext<TKeys extends VariantKey = VariantKey> {
  /**
   * Values of the axes this frame opts into (`meta.variants`) plus the
   * provider's global axes. Every registered axis is present at runtime.
   */
  variants: Pick<VariantValues, TKeys>
}

// ---------------------------------------------------------------------------
// Frame runtime fixtures: network, storage, route, viewport (A4, A8, A9, A13)
// ---------------------------------------------------------------------------

/**
 * One declarative network response. Matched against every `fetch`, XHR,
 * `WebSocket`, `EventSource` and `sendBeacon` call made by the frame document.
 * Lookup order: state mocks, then frame mocks, then project mocks
 * (`atelier/network.ts`); first match wins inside each level.
 */
export interface NetworkMock {
  /** HTTP method or methods to match (case-insensitive). Default: any method. */
  method?: string | readonly string[]
  /**
   * `'/api/items'` matches a same-origin path, `'https://api.example.com/v1/**'`
   * an absolute URL. `*` matches inside one path segment, `**` across segments.
   * A query in the pattern (`'/api/items?page=2'`) must be present in the
   * request; otherwise the query is ignored. A RegExp is tested against the
   * absolute URL.
   */
  url: string | RegExp
  /** Response status. Default 200. */
  status?: number
  /** JSON body; sets `content-type: application/json`. */
  json?: unknown
  /** Raw text body. */
  body?: string
  headers?: Record<string, string>
  /** Delay before the response settles. */
  delayMs?: number
  /** Never settle: keeps the UI in its loading state. */
  pending?: boolean
  /** Fail like a dropped connection (`TypeError`) or an aborted request (`AbortError`). */
  error?: 'network' | 'abort'
  /** Answer only the first matching request; later ones fall through. */
  once?: boolean
  /** WebSocket / EventSource only: messages delivered after the connection opens. */
  events?: readonly { afterMs?: number; data: unknown }[]
  /** Free-form label shown in the network log. */
  label?: string
}

/** Project-wide policy, exported as `policy` from `atelier/network.ts`. */
export interface NetworkPolicy {
  /**
   * What happens to a request no mock matches. `'block'` (default) fails every
   * unmatched request. `'passthrough-get'` lets unmatched same-origin GETs
   * reach the preview dev server (never the app backend); everything else is
   * still blocked.
   */
  unmatched?: 'block' | 'passthrough-get'
  /** Requests to the same method + URL (query ignored) allowed per window before the storm guard stops them. Default 20. */
  stormLimit?: number
  /** Storm window in ms. Default 2000. */
  stormWindowMs?: number
  /** Hard cap of requests per frame document. Default 500. */
  maxRequests?: number
}

export interface StorageSeed {
  local?: Record<string, string>
  session?: Record<string, string>
}

/**
 * The app route the frame pretends to be on. `window.location`,
 * `usePathname()`, `useSearchParams()` and `useParams()` report it instead of
 * the workbench URL. A `[locale]` segment without an explicit param takes the
 * value of the `locale` variant axis when one exists.
 */
export interface FrameRoute {
  /** Next.js route pattern, e.g. `/[locale]/view/[token]`. Route groups are ignored. */
  pattern: string
  params?: Record<string, string | readonly string[]>
  /** Query string (`'?tab=photos'`) or record. */
  search?: string | Record<string, string>
}

export type ViewportPreset = 'auto' | 'mobile' | 'tablet' | 'desktop'
/** `auto` fills the canvas; presets are 390×844, 768×1024 and 1280×800. */
export type FrameViewport = ViewportPreset | { width: number; height: number }

export interface ComponentState<TKeys extends VariantKey = never> {
  render: (ctx: RenderContext<TKeys>) => ReactNode
  description?: string
  /** Responses for this state; checked before the frame's and the project's mocks. */
  network?: readonly NetworkMock[]
  /** Initial `localStorage` / `sessionStorage` content of this state's document. */
  storage?: StorageSeed
  /** Initial `document.cookie` jar of this state's document. */
  cookies?: Record<string, string>
  /** Overrides of the frame's route for this state (merged over `meta.route`). */
  route?: Partial<FrameRoute>
}

export interface FrameMeta<TKeys extends VariantKey = never> {
  name: string
  category: string
  tags?: string[]
  variants?: readonly TKeys[]
  /** Responses shared by every state of this frame. */
  network?: readonly NetworkMock[]
  route?: FrameRoute
  /** Default viewport of the live frame. The toolbar can change it. */
  viewport?: FrameViewport
  /** `centered` (default) pads and centers the content; `fullscreen` gives it the whole document. */
  layout?: 'centered' | 'fullscreen'
}

export interface RegistryEntry extends FrameMeta<VariantKey> {
  states: Record<StateKey, ComponentState<VariantKey>>
}

/**
 * Props of the default export of `atelier/providers.tsx`. It wraps every
 * frame render. Export `variants` from the same file (e.g.
 * `export const variants = ['locale', 'theme'] as const`) to make those axes
 * global: they then apply to every frame, appear in the VariantBar and get
 * their own rows in the canvas.
 */
export interface ProviderProps {
  frame: string
  state: StateKey
  /** Every registered axis with its current value. */
  variants: VariantValues
  children: ReactNode
}

/**
 * One possible result of a user action at a scene node. Outcomes are
 * **frame-to-frame transitions** — `frame` must point at a *different* frame
 * than the node's own. Same-frame state navigation belongs on the StateBar at
 * the top of the canvas, not in this dropdown.
 *
 * The mocked `@/components/ui/Button` reads the active node's outcomes and
 * renders a split button whose primary face keeps the real label and fires the
 * outcome marked `default: true`; the caret menu lists the others. Each
 * outcome's `state` is the initial state shown on the target `frame`.
 */
export interface Outcome {
  id: string
  /** Frame rendered after dispatch. Must differ from the node's `frame`. */
  frame: string
  /** Initial state shown on the target `frame` after dispatch. */
  state: StateKey
  /** Plain-language explanation of why this outcome exists. */
  description: string
  /**
   * Plain-language description of the user action that fires this outcome.
   * The literal `'auto'` marks an outcome the frame dispatches itself (via
   * `useSceneOutcome().dispatch`); auto outcomes are hidden from the menu.
   */
  trigger: string | 'auto'
  /**
   * Route this outcome corresponds to. Any navigation from the frame document
   * (`<Link>`, `<a>`, `router.push`, form submit, `location.assign`,
   * `redirect()`) to this href dispatches the outcome. Matched exactly first,
   * then by prefix.
   */
  href?: string
  /** Primary face of the split button (one per node). */
  default?: boolean
  /** Variant flips applied when this outcome is dispatched. */
  set?: PartialVariants
}

export interface SceneNode {
  frame: string
  state: StateKey
  outcomes?: Outcome[]
  /**
   * Optional access control. Runs whenever this node is entered. When it
   * returns false, the scene navigates to `fallback` instead.
   */
  gate?: (ctx: RenderContext) => boolean
  /** Node id to redirect to when `gate` fails. Required when `gate` is set. */
  fallback?: string
}

export interface SceneMeta {
  name: string
  category: string
  tags?: string[]
}

export interface SceneDef {
  initial: string
  nodes: Record<string, SceneNode>
}

export interface SceneEntry extends SceneMeta {
  scene: SceneDef
}
