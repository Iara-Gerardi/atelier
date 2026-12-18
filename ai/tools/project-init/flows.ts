/**
 * Static flows: chain observed route transitions into user paths, without a model.
 *
 * Transitions from shared navigation (headers, footers) are graph edges, not
 * flow steps, and so are transitions touching a route that cannot be previewed.
 * The rest are covered by maximal simple paths (at most MAX_FLOW_STEPS
 * routes): starting from entry routes (no incoming transition, then `/`, then
 * any route left), each step picks the path covering the most uncovered
 * transitions. The result is deterministic and has at most one flow per
 * uncovered transition, never one per route pair.
 */

export const MAX_FLOW_STEPS = 6
export const MAX_SCENES = 32
const MAX_EXPLORED = 4000

export interface Edge { from: string; to: string }

const key = (from: string, to: string) => from + '\0' + to

export function staticFlows(edges: Edge[]): string[][] {
  const out = new Map<string, string[]>()
  const incoming = new Set<string>()
  const routes = new Set<string>()
  for (const { from, to } of edges) {
    if (from === to || out.get(from)?.includes(to)) continue
    out.set(from, [...(out.get(from) ?? []), to])
    incoming.add(to)
    routes.add(from)
    routes.add(to)
  }
  for (const list of out.values()) list.sort()
  const uncovered = new Set(edges.filter(edge => edge.from !== edge.to).map(edge => key(edge.from, edge.to)))
  const flows: string[][] = []

  /** Best simple path from `start` by uncovered transitions, then length, then order. */
  const bestFrom = (start: string): string[] | undefined => {
    let best: { path: string[]; gain: number } | undefined
    let explored = 0
    const visit = (path: string[], gain: number) => {
      if (++explored > MAX_EXPLORED) return
      const last = path[path.length - 1]
      const next = (out.get(last) ?? []).filter(to => !path.includes(to))
      if (!next.length || path.length >= MAX_FLOW_STEPS) {
        if (gain > 0 && (!best || gain > best.gain || (gain === best.gain && path.length > best.path.length))) best = { path: [...path], gain }
        return
      }
      for (const to of next) visit([...path, to], gain + (uncovered.has(key(last, to)) ? 1 : 0))
    }
    visit([start], 0)
    return best?.path
  }
  const take = (start: string) => {
    for (let path = bestFrom(start); path; path = bestFrom(start)) {
      flows.push(path)
      for (let i = 1; i < path.length; i++) uncovered.delete(key(path[i - 1], path[i]))
    }
  }
  const sorted = [...routes].sort()
  for (const route of sorted.filter(route => !incoming.has(route) && out.has(route))) take(route)
  if (routes.has('/')) take('/')
  // Cycles have no entry route: start from the first route with an uncovered transition.
  for (let rest = [...uncovered].sort()[0]; rest; rest = [...uncovered].sort()[0]) {
    const [from, to] = rest.split('\0')
    take(from)
    // The bounded search can miss a transition on very dense graphs; keep it as a pair.
    if (uncovered.delete(rest)) flows.push([from, to])
  }
  return flows
}
