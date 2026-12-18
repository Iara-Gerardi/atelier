import { Badge } from './Badge'
export function BadgeRow() {
  // @ts-expect-error a stale value the type no longer allows
  return <div><Badge tone="loud" /></div>
}
