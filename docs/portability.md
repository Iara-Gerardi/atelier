# Portability

How Atelier is meant to fit into any pre-existing project and be usable by any developer, regardless of AI subscription or coding assistant.

## Distribution: npm package (planned)

Atelier will ship as an **npm package**, built later. For the MVP we only record the decision so the code is structured to allow it. What will travel with the package:

- The Vite config and registry runtime (`.atelier/registry/`, the preview shell).
- The AI generators (`ai/tools/`) and the MCP server (`scripts/atelier-mcp/`).
- The skills and agent templates (`.agents/skills/`, `.github/agents/`).

What stays project-local (created by an init step): the `.atelier/frames/` frames, `.atelier/mocks/` module mocks, `.atelier/scenes/`, `.atelier/states/` manifests, `.atelier/variants.ts`, and `features/`. Generated graphs and execution receipts live in ignored `.atelier/generated/` and `.atelier/coverage/` directories. The example app in this repo (`components/`, `actions/`, `hooks/`) is the **showcase**, not part of the package.

## Axis 1 — Any AI provider

The generators route through the Vercel AI Gateway by default (one key, `provider/model` ids), so OpenAI / Anthropic / Google / etc. all work. A dev picks theirs once:

```bash
npm run atelier:setup   # writes provider + model into .atelier/ai.config.json
```

`.atelier/ai.config.json` declares `provider`, `model`, and `apiKeyEnv`. Per-call `--provider` / `--model` flags on `gen-frame` / `gen-scene` override it. No subscription is assumed.

## Axis 2 — Any host assistant

Different assistants store agent/skill files in different folders. Atelier exposes shared implementations through CLI commands and MCP (`list_frames`, `get_frame_info`, `navigate_to_frame`, `generate_states`, `generate_frame`, `generate_scene`, `scan_project`, `trace_frame`, `capture_frame_coverage`). Initial catalog discovery uses `atelier:catalog`; ongoing changes use the same scanner from any host, with `atelier:watch` as an optional local trigger. The agent/skill files supply workflow instructions over these capabilities.

What each host loads from this repo with zero setup:

| Host | Instructions | Skills | MCP config | Custom agents |
|------|--------------|--------|------------|---------------|
| GitHub Copilot | `AGENTS.md` | `.agents/skills/` (also `.claude/skills/`) | `.vscode/mcp.json` | `.github/agents/` |
| Claude Code | `CLAUDE.md` → `@AGENTS.md` | `.claude/skills/` (symlink) | `.mcp.json` | not ported yet |
| Cursor | `AGENTS.md` | `.agents/skills/` | `.cursor/mcp.json` | not ported yet |
| Codex | `AGENTS.md` | `.agents/skills/` | not configured | not ported yet |

Canonical skills live in `.agents/skills/`; `.claude/skills` is a symlink to it (Windows clones need `git config core.symlinks true`). `AGENTS.md` routes every workflow by explicit path, so a host that only loads instructions can still follow the skills. The `.github/agents/*.agent.md` files use Copilot frontmatter and tool names; they are not drop-in for other hosts.
