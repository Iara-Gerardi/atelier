import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { chromium, type Browser, type Page } from 'playwright'
import { z } from 'zod'
import { generateFrameInputSchema, runGenerateFrame } from '../../ai/tools/generate-frame'
import { generateSceneInputSchema, runGenerateScene } from '../../ai/tools/generate-scene'
import {
  generateStateManifestInputSchema,
  runGenerateStateManifest,
} from '../../ai/tools/generate-states'
import { runProjectScan } from '../../ai/tools/project-graph/run'
import { buildFrameCatalog } from '../../ai/tools/scene-generator/infer'
import { scanProject } from '../../ai/tools/project-graph/scan'
import { coveragePlanSchema } from '../../ai/tools/project-graph/coverage'
import { runFrameCoverage } from '../../ai/tools/project-graph/capture'

const ATELIER_URL = process.env.ATELIER_URL ?? 'http://localhost:5173'
const REGISTRY_URL = `${ATELIER_URL}/api/registry`

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StateInfo {
  description: string | null
}

interface FrameInfo {
  name: string
  category: string
  tags: string[]
  states: Record<string, StateInfo>
}

// ---------------------------------------------------------------------------
// Frame registry: live from the running preview, static parse as fallback
// ---------------------------------------------------------------------------

async function fetchFrames(): Promise<{ frames: FrameInfo[]; live: boolean }> {
  try {
    const res = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(2000) })
    if (res.ok) return { frames: (await res.json()) as FrameInfo[], live: true }
  } catch {
    // Preview not running: fall back to parsing the frame files.
  }
  const catalog = await buildFrameCatalog(process.cwd())
  return {
    live: false,
    frames: catalog.map((entry) => ({
      name: entry.name,
      category: '',
      tags: [],
      states: Object.fromEntries(entry.states.map((state) => [state, { description: null }])),
    })),
  }
}

function findFrame(frames: FrameInfo[], name: string): FrameInfo {
  const frame = frames.find((f) => f.name === name)
  if (!frame) {
    const available = frames.map((f) => f.name).join(', ')
    throw new Error(`Frame "${name}" not found. Available: ${available}`)
  }
  return frame
}

const STATIC_NOTE = '(static parse: start `npm run preview` for categories, tags and state descriptions)'

// ---------------------------------------------------------------------------
// Playwright browser (lazy, shared)
// ---------------------------------------------------------------------------

let browser: Browser | null = null
let activePage: Page | null = null

async function getPage(): Promise<Page> {
  if (!browser) {
    browser = await chromium.launch({ headless: true })
  }
  if (!activePage || activePage.isClosed()) {
    activePage = await browser.newPage()
    await activePage.setViewportSize({ width: 1280, height: 800 })
  }
  return activePage
}

process.on('exit', () => { browser?.close() })
process.on('SIGINT', () => { browser?.close(); process.exit(0) })
process.on('SIGTERM', () => { browser?.close(); process.exit(0) })

async function navigateToFrame(frame: string, state: string): Promise<void> {
  const page = await getPage()
  const url = `${ATELIER_URL}/?frame=${encodeURIComponent(frame)}&state=${encodeURIComponent(state)}`
  await page.goto(url, { waitUntil: 'networkidle' })
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: 'atelier',
  version: '0.1.0',
})

server.tool(
  'scan_project',
  'Scan source symbols and Atelier contracts deterministically. Return changed files, affected frames/scenes/actions/mocks/variants and coverage drift. check=true is read-only; check=false refreshes generated graph and feature usages. Optional Jev review is cached by dependency fingerprint.',
  { check: z.boolean().default(true), review: z.boolean().default(false), reviewModel: z.string().optional() },
  async input => {
    const result = await runProjectScan(input)
    return { content: [{ type: 'text', text: JSON.stringify({ drift: result.drift, ...result.report }, null, 2) }] }
  },
)

server.tool(
  'trace_frame',
  'Explain which declared features use a frame, with directed source paths and static provenance. Does not infer feature ownership or navigation from imports.',
  { frame: z.string() },
  async ({ frame }) => {
    const graph = scanProject()
    const entry = graph.frames.find(item => item.name === frame)
    if (!entry) throw new Error(`Unknown frame ${frame}`)
    return { content: [{ type: 'text', text: JSON.stringify({ frame: entry, usages: graph.usages.filter(use => use.frame === entry.id) }, null, 2) }] }
  },
)

server.tool(
  'capture_frame_coverage',
  'Execute frame states in isolated browser contexts and record branch evidence plus explicit visible/text assertions. Requires an instrumented local preview (ATELIER_COVERAGE=1). Does not equate branch coverage with complete visual-state coverage.',
  { plans: z.array(coveragePlanSchema).min(1) },
  async ({ plans }) => {
    const receipts = await runFrameCoverage({ url: ATELIER_URL, plans })
    await runProjectScan()
    return { content: [{ type: 'text', text: JSON.stringify(receipts, null, 2) }] }
  },
)

// list_frames ----------------------------------------------------------------

server.tool(
  'list_frames',
  'List registered Atelier frames with their states. Works without the preview (static parse); with `npm run preview` running it also returns categories, tags and state descriptions.',
  {
    category: z.string().optional().describe('Filter by category name (case-sensitive)'),
    tag: z.string().optional().describe('Filter by tag (case-sensitive)'),
  },
  async ({ category, tag }) => {
    const { frames, live } = await fetchFrames()
    const filtered = frames.filter((f) => {
      if (category && f.category !== category) return false
      if (tag && !f.tags.includes(tag)) return false
      return true
    })
    const text = filtered
      .map((f) => `${f.name}${f.category ? ` [${f.category}]` : ''}${f.tags.length ? ` (${f.tags.join(', ')})` : ''} — states: ${Object.keys(f.states).join(', ')}`)
      .join('\n')
    return { content: [{ type: 'text', text: [text || 'No frames match the filter.', live ? '' : STATIC_NOTE].filter(Boolean).join('\n') }] }
  }
)

// get_frame_info -------------------------------------------------------------

server.tool(
  'get_frame_info',
  "Inspect one frame's states and metadata. Works without the preview (static parse); descriptions need `npm run preview` running.",
  {
    frame: z.string().describe('Exact frame name (meta.name, e.g. "Badge", "ExampleSearchTab")'),
  },
  async ({ frame }) => {
    const { frames, live } = await fetchFrames()
    const entry = findFrame(frames, frame)
    const lines = [
      `Frame: ${entry.name}`,
      `Category: ${entry.category || '(unknown)'}`,
      `Tags: ${entry.tags.join(', ') || '(none)'}`,
      '',
      'States:',
      ...Object.entries(entry.states).map(
        ([key, { description }]) => `  ${key}: ${description ?? '(no description)'}`
      ),
      ...(live ? [] : ['', STATIC_NOTE]),
    ]
    return { content: [{ type: 'text', text: lines.join('\n') }] }
  }
)

// navigate_to_frame ----------------------------------------------------------

server.tool(
  'navigate_to_frame',
  'Open a frame state in the live Atelier preview (headless browser) for visual checks. Requires `npm run preview` running.',
  {
    frame: z.string().describe('Exact frame name'),
    state: z.string().describe('State key to activate'),
  },
  async ({ frame, state }) => {
    const res = await fetch(REGISTRY_URL).catch(() => null)
    if (!res?.ok) throw new Error(`Atelier preview is not reachable at ${ATELIER_URL}. Start it with \`npm run preview\`.`)
    const entry = findFrame((await res.json()) as FrameInfo[], frame)
    if (!(state in entry.states)) {
      const available = Object.keys(entry.states).join(', ')
      throw new Error(`State "${state}" not found in "${frame}". Available: ${available}`)
    }
    await navigateToFrame(frame, state)
    return {
      content: [{ type: 'text', text: `Navigated to ${frame} / ${state}` }],
    }
  }
)

// generate_frame -------------------------------------------------------------

server.tool(
  'generate_frame',
  'Generate a strongly-typed Atelier frame from one source component file. Use mode=preview to inspect output without writing files, or mode=write to create/update the frame under .atelier/frames/.',
  {
    componentPath: generateFrameInputSchema.shape.componentPath,
    componentName: generateFrameInputSchema.shape.componentName,
    category: generateFrameInputSchema.shape.category,
    tags: generateFrameInputSchema.shape.tags,
    stateHints: generateFrameInputSchema.shape.stateHints,
    variants: generateFrameInputSchema.shape.variants,
    mode: generateFrameInputSchema.shape.mode,
    outputPath: generateFrameInputSchema.shape.outputPath,
    model: generateFrameInputSchema.shape.model,
  },
  async (input) => {
    const result = await runGenerateFrame(input, { rootDir: process.cwd(), calledFrom: 'mcp' })
    const header = [
      `Mode: ${result.mode}`,
      `Output path: ${result.outputPath}`,
      `Component path: ${result.componentPath}`,
      `Model: ${result.model}`,
      '',
    ].join('\n')

    const text =
      result.mode === 'preview'
        ? `${header}${result.frameSource}`
        : `${header}Frame file written successfully.`

    return { content: [{ type: 'text', text }] }
  }
)

// generate_frame_from_chat ---------------------------------------------------

server.tool(
  'generate_frame_from_chat',
  'Chat-friendly wrapper for generate_frame that accepts a component name and infers components/<name>.tsx. Use mode=preview to inspect output or mode=write to create/update a frame under .atelier/frames/.',
  {
    componentName: z
      .string()
      .min(1)
      .describe('Component file base name under components/ (for example "StatusCard").'),
    category: generateFrameInputSchema.shape.category,
    tags: generateFrameInputSchema.shape.tags,
    stateHints: generateFrameInputSchema.shape.stateHints,
    variants: generateFrameInputSchema.shape.variants,
    mode: generateFrameInputSchema.shape.mode,
    outputPath: generateFrameInputSchema.shape.outputPath,
    model: generateFrameInputSchema.shape.model,
  },
  async ({ componentName, ...input }) => {
    const normalizedComponentName = componentName.replace(/\.(tsx|ts|jsx|js)$/i, '')
    const componentPath = `components/${normalizedComponentName}.tsx`
    const result = await runGenerateFrame(
      {
        ...input,
        componentName: normalizedComponentName,
        componentPath,
      },
      { rootDir: process.cwd(), calledFrom: 'mcp' }
    )

    const header = [
      `Mode: ${result.mode}`,
      `Output path: ${result.outputPath}`,
      `Component path: ${result.componentPath}`,
      `Model: ${result.model}`,
      '',
    ].join('\n')

    const text =
      result.mode === 'preview'
        ? `${header}${result.frameSource}`
        : `${header}Frame file written successfully.`
    return { content: [{ type: 'text', text }] }
  }
)

// generate_states -----------------------------------------------------------

server.tool(
  'generate_states',
  'Cheaply extract React component state candidates with the TypeScript AST, validate every candidate with Jev in one AI SDK request, and preview or write a YAML manifest under .atelier/states/.',
  {
    componentPath: generateStateManifestInputSchema.shape.componentPath,
    componentName: generateStateManifestInputSchema.shape.componentName,
    mode: generateStateManifestInputSchema.shape.mode,
    outputPath: generateStateManifestInputSchema.shape.outputPath,
    review: generateStateManifestInputSchema.shape.review,
    threshold: generateStateManifestInputSchema.shape.threshold,
    model: generateStateManifestInputSchema.shape.model,
  },
  async (input) => {
    const result = await runGenerateStateManifest(input, {
      rootDir: process.cwd(),
      calledFrom: 'mcp',
    })
    const header = [
      `Mode: ${result.mode}`,
      `Output path: ${result.outputPath}`,
      `Component path: ${result.componentPath}`,
      `Candidates: ${result.manifest.summary.candidates}`,
      `Valid: ${result.manifest.summary.valid ?? 'not reviewed'}`,
      '',
    ].join('\n')
    const text =
      result.mode === 'preview'
        ? `${header}${result.yaml}`
        : `${header}State manifest written successfully.`
    return { content: [{ type: 'text', text }] }
  }
)

// generate_scene ------------------------------------------------------------

server.tool(
  'generate_scene',
  'Generate a strongly-typed Atelier scene that wires existing frames under .atelier/frames/ into a user flow. Outcomes are frame-to-frame transitions only. Use mode=preview to inspect output without writing, or mode=write to create/update the scene under .atelier/scenes/.',
  {
    name: generateSceneInputSchema.shape.name,
    description: generateSceneInputSchema.shape.description,
    category: generateSceneInputSchema.shape.category,
    tags: generateSceneInputSchema.shape.tags,
    entryFrame: generateSceneInputSchema.shape.entryFrame,
    entryState: generateSceneInputSchema.shape.entryState,
    frames: generateSceneInputSchema.shape.frames,
    mode: generateSceneInputSchema.shape.mode,
    outputPath: generateSceneInputSchema.shape.outputPath,
    model: generateSceneInputSchema.shape.model,
  },
  async (input) => {
    const result = await runGenerateScene(input, { rootDir: process.cwd(), calledFrom: 'mcp' })
    const header = [
      `Mode: ${result.mode}`,
      `Output path: ${result.outputPath}`,
      `Scene name: ${result.sceneName}`,
      `Model: ${result.model}`,
      '',
    ].join('\n')

    const text =
      result.mode === 'preview'
        ? `${header}${result.sceneSource}`
        : `${header}Scene file written successfully.`

    return { content: [{ type: 'text', text }] }
  }
)

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`atelier-mcp failed: ${message}`)
  process.exitCode = 1
})
