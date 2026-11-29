---
slug: lab
name: Lab mode
goal: Interpret component code at low cost to surface likely edits, run throwaway UI experiments, commit diffs to source, and dismantle labs cleanly.
entries:
  - file: scripts/atelier-lab.ts
  - file: .atelier/LabPanel.tsx
---

Workbench mode on the active frame or scene. Extracts style, prop, copy, layout density, and constant knob candidates across the component closure, ranks them via live DOM measurement plus optional cached Jev scoring, persists throwaway UI experiments, applies reversible source diffs, and dismantles throwaway labs.
