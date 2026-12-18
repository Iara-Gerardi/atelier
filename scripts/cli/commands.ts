/**
 * The command table of the `atelier` CLI: one entry per command with its
 * summary, usage and options. Help, flag validation and `--root` handling
 * are driven from here before any command code is loaded, so `--help` never
 * has side effects and a typo in a flag never reaches a command.
 */
export interface OptionSpec {
  name: string
  short?: string
  type: 'string' | 'boolean'
  /** Placeholder shown in help for string options, e.g. `<port>`. */
  value?: string
  description: string
  /** Resolve a relative value against the directory the CLI was started in. */
  path?: boolean
}

export interface CommandSpec {
  name: string
  summary: string
  usage: string
  options: OptionSpec[]
  /** Name of the positional argument, when one is accepted. */
  positional?: string
  /** At least one of these options (or the positional) must be present. */
  requires?: string[]
  /** The command script parses `--root` itself; otherwise the CLI applies it via the working directory. */
  passRoot?: boolean
  examples?: string[]
  /** Loads the command module. The module runs the command on import, reading `process.argv`. */
  load: () => Promise<unknown>
}

const root: OptionSpec = { name: 'root', type: 'string', value: '<dir>', description: 'Project root. Default: the nearest package.json at or above the current directory.', path: true }
const model: OptionSpec = { name: 'model', type: 'string', value: '<id>', description: 'Model ID for this run (overrides atelier/ai.config.json).' }
const output: OptionSpec = { name: 'output', type: 'string', value: '<path>', description: 'Output file, relative to the project root.' }
const preview: OptionSpec = { name: 'preview', type: 'boolean', description: 'Print the result instead of writing files.' }

export const COMMANDS: CommandSpec[] = [
  {
    name: 'init',
    summary: 'Discover the project and generate previews (frames, scenes, variants).',
    usage: 'npx atelier init [options]',
    passRoot: true,
    options: [
      { name: 'static', type: 'boolean', description: 'Local analysis only; never call a model (the default until `atelier setup` or --ai).' },
      { name: 'ai', type: 'boolean', description: 'Send discovery evidence (routes, names, link text, render conditions; no file contents) to the configured model for this run.' },
      model,
      { name: 'decisions', type: 'string', value: '<jev|off>', description: 'Score model proposals with TypeSafe Jev (needs TYPESAFE_API_KEY). Default: off.' },
      { name: 'refresh', type: 'boolean', description: 'Run discovery again even if the graph has not changed.' },
      { name: 'json', type: 'boolean', description: 'Print the discovery result as JSON.' },
      root,
    ],
    examples: ['npx atelier init', 'npx atelier init --ai'],
    load: () => import('../atelier-init'),
  },
  {
    name: 'preview',
    summary: 'Start the workbench dev server (localhost only).',
    usage: 'npx atelier preview [options]',
    options: [
      { name: 'port', type: 'string', value: '<port>', description: 'Port. Default: `port` in atelier.config.ts, else 5173.' },
      { name: 'strictPort', type: 'boolean', description: 'Fail instead of trying the next free port.' },
      { name: 'open', type: 'boolean', description: 'Open the workbench in a browser. Default: only in an interactive terminal outside CI.' },
      { name: 'no-open', type: 'boolean', description: 'Never open a browser.' },
      { name: 'host', type: 'string', value: '<address>', description: 'Listen on another address (e.g. 0.0.0.0). Exposes project code to the network.' },
      root,
    ],
    load: () => import('../atelier-preview'),
  },
  {
    name: 'scan',
    summary: 'Scan the project graph, check Atelier contracts and report impact.',
    usage: 'npx atelier scan [options]',
    passRoot: true,
    options: [
      { name: 'ci', type: 'boolean', description: 'Read-only; exit 1 only on error findings (works on a fresh checkout).' },
      { name: 'check', type: 'boolean', description: 'Read-only; exit 1 on errors or when the generated graph is out of date.' },
      { name: 'watch', type: 'boolean', description: 'Re-scan on every relevant file change.' },
      { name: 'json', type: 'boolean', description: 'Print the report as JSON.' },
      { name: 'review', type: 'boolean', description: 'Also review affected states with the TypeSafe Jev API (sends component source).' },
      { name: 'review-model', type: 'string', value: '<id>', description: 'Jev model for --review.' },
      root,
    ],
    examples: ['npx atelier scan', 'npx atelier scan --ci'],
    load: () => import('../atelier-scan'),
  },
  {
    name: 'coverage',
    summary: 'Render frame states in Chromium and record branch coverage (needs playwright).',
    usage: 'npx atelier coverage [options]',
    passRoot: true,
    options: [
      { name: 'frame', type: 'string', value: '<name>', description: 'Only this frame.' },
      { name: 'state', type: 'string', value: '<key>', description: 'Only this state (with --frame).' },
      { name: 'plan', type: 'string', value: '<file>', description: 'JSON file with explicit coverage plans.', path: true },
      { name: 'settle-ms', type: 'string', value: '<ms>', description: 'Wait this long after render before capturing.' },
      { name: 'url', type: 'string', value: '<url>', description: 'Use an already running instrumented preview instead of starting one.' },
      root,
    ],
    load: () => import('../atelier-coverage'),
  },
  {
    name: 'catalog',
    summary: 'Propose or write the feature catalog (atelier/features.yaml) with a model.',
    usage: 'npx atelier catalog (--preview | --write) [options]',
    passRoot: true,
    options: [
      { name: 'preview', type: 'boolean', description: 'Print the proposed catalog. Default.' },
      { name: 'write', type: 'boolean', description: 'Write the catalog to the project.' },
      model,
      { name: 'review-model', type: 'string', value: '<id>', description: 'Model used to review the proposal.' },
      { name: 'threshold', type: 'string', value: '<0..1>', description: 'Minimum review score to accept a feature.' },
      { name: 'proposal', type: 'string', value: '<file>', description: 'Use this JSON proposal instead of calling a model.', path: true },
      root,
    ],
    load: () => import('../atelier-catalog'),
  },
  {
    name: 'setup',
    summary: 'Choose the AI provider and model (writes atelier/ai.config.json).',
    usage: 'npx atelier setup --provider <gateway|openai|anthropic|google> [options]',
    requires: ['provider'],
    options: [
      { name: 'provider', type: 'string', value: '<name>', description: 'gateway (Vercel AI Gateway), openai, anthropic or google.' },
      model,
      { name: 'api-key-env', type: 'string', value: '<NAME>', description: 'Environment variable that holds the API key.' },
      { name: 'force', type: 'boolean', description: 'Overwrite an existing atelier/ai.config.json.' },
      root,
    ],
    examples: ['npx atelier setup --provider gateway', 'npx atelier setup --provider anthropic --model claude-sonnet-4-5'],
    load: () => import('../atelier-setup'),
  },
  {
    name: 'mcp',
    summary: 'Run the Atelier MCP server over stdio (for Claude Code, Cursor, VS Code).',
    usage: 'npx atelier mcp [options]',
    options: [
      { name: 'url', type: 'string', value: '<url>', description: 'Preview URL. Default: ATELIER_URL, then the running preview, then the configured port.' },
      root,
    ],
    load: () => import('../atelier-mcp/index'),
  },
  {
    name: 'gen-frame',
    summary: 'Generate a frame for one component with a model.',
    usage: 'npx atelier gen-frame --src <file|ComponentName> [options]',
    positional: 'src',
    requires: ['src'],
    options: [
      { name: 'src', type: 'string', value: '<file|name>', description: 'Component file (relative to the project root) or component name.' },
      { name: 'category', type: 'string', value: '<name>', description: 'Sidebar category. Default: Components.' },
      { name: 'tags', type: 'string', value: '<a,b>', description: 'Comma-separated tags.' },
      { name: 'states', type: 'string', value: '<a,b>', description: 'State names to cover.' },
      { name: 'variants', type: 'string', value: '<a,b>', description: 'Global variant axes the frame reacts to.' },
      output, model, preview, root,
    ],
    examples: ['npx atelier gen-frame --src components/StatusCard.tsx --states idle,loading,error'],
    load: () => import('../generate-frame'),
  },
  {
    name: 'gen-scene',
    summary: 'Generate a scene (user flow) that wires existing frames, with a model.',
    usage: 'npx atelier gen-scene --name <Scene> --entry-frame <Frame> [options]',
    positional: 'name',
    requires: ['name', 'entry-frame'],
    options: [
      { name: 'name', type: 'string', value: '<Scene>', description: 'Scene name.' },
      { name: 'entry-frame', type: 'string', value: '<Frame>', description: 'Frame the flow starts on.' },
      { name: 'entry-state', type: 'string', value: '<state>', description: 'State of the entry frame.' },
      { name: 'frames', type: 'string', value: '<a,b>', description: 'Frames that may take part in the flow.' },
      { name: 'description', type: 'string', value: '<text>', description: 'What the flow is about.' },
      { name: 'category', type: 'string', value: '<name>', description: 'Sidebar category. Default: Flows.' },
      { name: 'tags', type: 'string', value: '<a,b>', description: 'Comma-separated tags.' },
      output, model, preview, root,
    ],
    examples: ['npx atelier gen-scene --name Checkout --entry-frame ProductList --frames ProductList,CartSummary'],
    load: () => import('../generate-scene'),
  },
  {
    name: 'gen-states',
    summary: 'Extract component state candidates into a YAML manifest.',
    usage: 'npx atelier gen-states --src <file> [options]',
    positional: 'src',
    requires: ['src'],
    options: [
      { name: 'src', type: 'string', value: '<file>', description: 'Component file, relative to the project root.' },
      { name: 'no-review', type: 'boolean', description: 'Skip the Jev review (no network).' },
      { name: 'threshold', type: 'string', value: '<0..1>', description: 'Minimum review probability to keep a candidate.' },
      output, model, preview, root,
    ],
    load: () => import('../generate-states'),
  },
]

export function findCommand(name: string | undefined): CommandSpec | undefined {
  return COMMANDS.find(command => command.name === name)
}
