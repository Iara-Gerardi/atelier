# Portability

How Atelier fits into an existing project and works with any AI provider and coding assistant. Installation steps: root [README](../README.md#install-in-your-app).

## Package and project

| Ships in `@iaragerardi/atelier` | Stays in the project |
|---|---|
| `bin/` and the compiled CLI, Vite config and MCP server (`dist/`) | `atelier/` (`src/atelier/` in a `src/` app): `frames/`, `mocks/`, `scenes/`, `variants.ts`, `providers.tsx`, `network.ts`, `ai.config.json` |
| The workbench and frame runtime as source (`.atelier/`), compiled by the project's Vite | `atelier/generated/` and `atelier/coverage/` (ignored by the `atelier/.gitignore` that `init` writes) |
| Public entries `/config`, `/types`, `/scene` (compiled `.d.ts`) | Feature contracts: `features/<slug>/index.md` or `atelier/features/<slug>/index.md` |

Atelier writes only inside the Atelier folder. React, React DOM and Next.js are peer dependencies; the AI SDK, the MCP SDK and Playwright are optional peers that a command asks for when it needs them. The skills and agent templates in this repo (`AGENTS.md`, `.agents/skills/`, `.github/agents/`) are not in the package: copy the ones you want. This repo's example app (`app/`, `components/`, `actions/`, `hooks/`, `atelier/`) is the showcase.

## Any AI provider

Nothing calls a model until the project opts in:

```bash
npx atelier setup --provider gateway   # or openai | anthropic | google; writes atelier/ai.config.json
```

`atelier/ai.config.json` declares `provider`, `model` and `apiKeyEnv`. Atelier reads only that key, from the environment or `.env*`, and passes it to the client. `--model` on `init`, `gen-scene` and `catalog` overrides the model for one run; `init --ai` uses a model for one run without `setup`. `atelier gen-frame` and a plain `atelier init` never need one. `catalog`, `scan --review` and `init --decisions jev` also call TypeSafe's Jev (`TYPESAFE_API_KEY`).

## Any host assistant

Every capability is a CLI command or an MCP tool (`list_frames`, `get_frame_info`, `navigate_to_frame`, `generate_frame`, `generate_scene`, `scan_project`, `trace_frame`, `capture_frame_coverage`), so agent files only carry workflow instructions. What each host loads from this repo:

| Host | Instructions | Skills | MCP config | Custom agents |
|------|--------------|--------|------------|---------------|
| GitHub Copilot | `AGENTS.md` | `.agents/skills/` (also `.claude/skills/`) | `.vscode/mcp.json` | `.github/agents/` |
| Claude Code | `CLAUDE.md` → `@AGENTS.md` | `.claude/skills/` (symlink) | `.mcp.json` | not ported |
| Cursor | `AGENTS.md` | `.agents/skills/` | `.cursor/mcp.json` | not ported |
| Codex | `AGENTS.md` | `.agents/skills/` | not configured | not ported |

In this repo the MCP configs run `node bin/atelier.mjs mcp`; in a project use `npx atelier mcp` (README "AI agents and MCP"). Canonical skills live in `.agents/skills/`; `.claude/skills` is a symlink to it (Windows clones need `git config core.symlinks true`). The `.github/agents/*.agent.md` files use Copilot frontmatter and tool names; other hosts follow the same workflows through `AGENTS.md` and the skills.
