import type { GraphEdge, GraphNode } from './types'

interface Adjacent { id: string; kind: string }

/**
 * Adjacency lists (forward and reverse, neighbours sorted by id) and node
 * lookups, built once per edge array. Graph walks used to rebuild the
 * adjacency from every edge on each call, which made coverage and
 * fingerprinting O(frames × edges) on large projects.
 */
export class GraphIndex {
  private static readonly byEdges = new WeakMap<readonly GraphEdge[], GraphIndex>()
  private static readonly byNodes = new WeakMap<readonly GraphNode[], { byId: Map<string, GraphNode>; byFile: Map<string, GraphNode[]> }>()
  readonly forward = new Map<string, Adjacent[]>()
  readonly reverse = new Map<string, Adjacent[]>()

  private constructor(edges: readonly GraphEdge[]) {
    for (const edge of edges) {
      push(this.forward, edge.from, { id: edge.to, kind: edge.kind })
      push(this.reverse, edge.to, { id: edge.from, kind: edge.kind })
    }
    for (const list of [...this.forward.values(), ...this.reverse.values()]) list.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  }

  static of(edges: readonly GraphEdge[]): GraphIndex {
    let index = GraphIndex.byEdges.get(edges)
    if (!index) GraphIndex.byEdges.set(edges, index = new GraphIndex(edges))
    return index
  }

  static nodes(nodes: readonly GraphNode[]) {
    let index = GraphIndex.byNodes.get(nodes)
    if (!index) {
      const byId = new Map<string, GraphNode>()
      const byFile = new Map<string, GraphNode[]>()
      for (const node of nodes) {
        byId.set(node.id, node)
        const list = byFile.get(node.file)
        if (list) list.push(node)
        else byFile.set(node.file, [node])
      }
      GraphIndex.byNodes.set(nodes, index = { byId, byFile })
    }
    return index
  }
}

function push(map: Map<string, Adjacent[]>, key: string, value: Adjacent) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** A breadth-first walk: every reached id with the id it was reached from (null for a start). */
export type Walk = Map<string, string | null>

/** The path from a start node to `id`, reconstructed from parent pointers. */
export function walkPath(walk: Walk, id: string): string[] {
  const path: string[] = []
  for (let current: string | null | undefined = id; current != null && walk.has(current); current = walk.get(current)) path.unshift(current)
  return path
}
