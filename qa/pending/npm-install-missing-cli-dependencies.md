---
id: npm-install-missing-cli-dependencies
created: 2026-11-29
fixed_in: package.json
trigger: npm omits Atelier's dev dependencies when installing it in another project.
severity: high
status: ready_for_promotion
---

## What broke

The installed CLI could print its command list, but preview startup failed to load the React Vite plugin and the scanner could not find the TypeScript loader.

## How to reproduce (before fix)

1. Run `npm pack` in Atelier and install the resulting tarball in a fresh npm project.
2. Run `npm exec -- atelier preview --host 127.0.0.1` and `npm exec -- atelier scan` from that project.
3. Observe missing dependencies before either command can start.

## What the agent should check

- [ ] The consumer can start the Vite server using the packaged React plugin.
- [ ] The consumer can run the scanner without a separate `tsx` installation.
- [ ] The CLI resolves Atelier's Vite when the consumer has a different Vite version.

## Fix summary

Declare the modules the shipped commands use as package dependencies. Resolve Vite and the TypeScript loader from the installed Atelier package.
