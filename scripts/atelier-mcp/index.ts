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
import { scanProject } from '../../ai/tools/project-graph/scan'
import { coveragePlanSchema } from '../../ai/tools/project-graph/coverage'
import { runFrameCoverage } from '../../ai/tools/project-graph/capture'
import { inventoryLabForFrame } from '../../ai/tools/lab/extract'
import { interpretLabSession } from '../../ai/tools/lab/interpret'
import { listLabExperiments } from '../../ai/tools/lab/store'
import { dismantleLabs } from '../../ai/tools/lab/dismantle'

const ATELIER_URL = process.env.ATELIER_URL ?? 'http://localhost:5173'
const REGISTRY_URL = `${ATELIER_URL}/api/registry`

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StateInfo {
  description: string | null
}

interface StoryInfo {
  name: string
  category: string
  tags: string[]
  states: Record<string, StateInfo>
}

// ---------------------------------------------------------------------------
// Registry fetch (always live — driven by running Atelier server)
// ---------------------------------------------------------------------------

async function fetchRegistry(): Promise<StoryInfo[]> {
  const res = await fetch(REGISTRY_URL)
  if (!res.ok) throw new Error(`Registry fetch failed: ${res.status} ${res.statusText}`)
  return res.json() as Promise<StoryInfo[]>
}

function findStory(registry: StoryInfo[], name: string): StoryInfo {
  const story = registry.find((s) => s.name === name)
  if (!story) {
    const available = registry.map((s) => s.name).join(', ')
    throw new Error(`Story "${name}" not found. Available: ${available}`)
  }
  return story
}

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

async function navigateToStory(story: string, state: string): Promise<void> {
  const page = await getPage()
  const url = `${ATELIER_URL}/?story=${encodeURIComponent(story)}&state=${encodeURIComponent(state)}`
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

// list_stories ---------------------------------------------------------------

server.tool(
  'list_stories',
  'Use only during a QA verification pass to enumerate registered component stories. Do not call to answer general questions about what components exist in the codebase — read source files instead.',

  {
    category: z.string().optional().describe('Filter by category name (case-sensitive)'),
    tag: z.string().optional().describe('Filter by tag (case-sensitive)'),
  },
  async ({ category, tag }) => {
    const registry = await fetchRegistry()
    const filtered = registry.filter((s) => {
      if (category && s.category !== category) return false
      if (tag && !s.tags.includes(tag)) return false
      return true
    })
    const text = filtered
      .map((s) => `${s.name} [${s.category}]${s.tags.length ? ` (${s.tags.join(', ')})` : ''} — states: ${Object.keys(s.states).join(', ')}`)
      .join('\n')
    return { content: [{ type: 'text', text: text || 'No stories match the filter.' }] }
  }
)

// get_story_info -------------------------------------------------------------

server.tool(
  'get_story_info',
  'Use during a QA verification pass to inspect a story\'s states and metadata. Do not call speculatively — only when verifying a specific component as part of a QA run.',

  {
    story: z.string().describe('Exact story name (e.g. "Badge", "ExampleSearchTab")'),
  },
  async ({ story }) => {
    const registry = await fetchRegistry()
    const entry = findStory(registry, story)
    const lines = [
      `Story: ${entry.name}`,
      `Category: ${entry.category}`,
      `Tags: ${entry.tags.join(', ') || '(none)'}`,
      '',
      'States:',
      ...Object.entries(entry.states).map(
        ([key, { description }]) => `  ${key}: ${description ?? '(no description)'}`
      ),
    ]
    return { content: [{ type: 'text', text: lines.join('\n') }] }
  }
)

// navigate_to_story ----------------------------------------------------------

server.tool(
  'navigate_to_story',
  'Open a story state in the live Atelier browser preview. Only use when the running Atelier dev server is needed for QA verification. Requires Atelier to be running on localhost. Do not call unless explicitly performing a QA verification run.',

  {
    story: z.string().describe('Exact story name'),
    state: z.string().describe('State key to activate'),
  },
  async ({ story, state }) => {
    const registry = await fetchRegistry()
    const entry = findStory(registry, story)
    if (!(state in entry.states)) {
      const available = Object.keys(entry.states).join(', ')
      throw new Error(`State "${state}" not found in "${story}". Available: ${available}`)
    }
    await navigateToStory(story, state)
    return {
      content: [{ type: 'text', text: `Navigated to ${story} / ${state}` }],
    }
  }
)

// generate_frame -------------------------------------------------------------

server.tool(
  'generate_frame',
  'Generate a strongly-typed Atelier frame from one source component file. Use mode=preview to inspect output without writing files, or mode=write to create/update the frame under .atelier/mocks/.',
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
  'Chat-friendly wrapper for generate_frame that accepts a component name and infers components/<name>.tsx. Use mode=preview to inspect output or mode=write to create/update a frame under .atelier/mocks/.',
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
  'Generate a strongly-typed Atelier scene that wires existing frames under .atelier/mocks/ into a user flow. Outcomes are frame-to-frame transitions only. Use mode=preview to inspect output without writing, or mode=write to create/update the scene under .atelier/scenes/.',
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

// lab_interpret -------------------------------------------------------------

server.tool(
  'lab_interpret',
  'Interpret a frame and its component closure using the low-cost Lab Mode workflow to surface likely edits (styles, props, copy, constants, layout) and quick presets.',
  {
    frame: z.string().min(1).describe('Frame name (e.g. "HomePage", "ExampleForm")'),
    state: z.string().default('default').describe('State key to evaluate'),
    skipAi: z.boolean().default(false).describe('Run deterministic AST heuristic only without Jev'),
  },
  async ({ frame, state, skipAi }) => {
    const rootDir = process.cwd()
    const inventory = inventoryLabForFrame(rootDir, frame)
    const measures = inventory.nodes.map((node) => ({
      nodeId: node.id,
      instances: node.repeat.kind === 'map' ? 4 : 1,
      areaRatio: node.kind === 'style' ? 0.25 : 0.15,
      visible: true,
      computed: {},
    }))
    const session = await interpretLabSession({
      rootDir,
      inventory,
      measures,
      state,
      variants: {},
      skipAi,
    })
    return { content: [{ type: 'text', text: JSON.stringify(session, null, 2) }] }
  }
)

// lab_list ------------------------------------------------------------------

server.tool(
  'lab_list',
  'List stored throwaway Lab Mode experiments under .atelier/labs/.',
  {
    frame: z.string().optional().describe('Optional frame name filter'),
  },
  async ({ frame }) => {
    const experiments = listLabExperiments(process.cwd(), frame)
    return { content: [{ type: 'text', text: JSON.stringify(experiments, null, 2) }] }
  }
)

// lab_dismantle -------------------------------------------------------------

server.tool(
  'lab_dismantle',
  'Dismantle throwaway Lab Mode experiments, cached interpretations, and optional snapshots cleanly.',
  {
    frame: z.string().optional().describe('Frame name whose throwaway labs should be dismantled'),
    experimentId: z.string().optional().describe('Specific stored lab experiment ID to dismantle'),
    all: z.boolean().default(false).describe('Dismantle all throwaway labs across the repository'),
    restoreSnapshotId: z.string().optional().describe('Optional snapshot ID to revert before dismantling'),
  },
  async (input) => {
    const result = dismantleLabs(process.cwd(), input)
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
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
