type Point = { x: number; y: number }
export function HeroMotion({ agentPaths, returnPaths }: { agentPaths: Point[][]; returnPaths: Record<string, Point[]> }) {
  const first = agentPaths[0][0]
  return <svg><circle cx={first.x} cy={first.y} r={2} />{Object.keys(returnPaths).length}</svg>
}
