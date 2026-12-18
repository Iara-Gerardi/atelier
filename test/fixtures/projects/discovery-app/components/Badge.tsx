export function Badge({ tone }: { tone: 'calm' | 'warm' }) {
  return <span className={tone}>{tone}</span>
}
