export function StatusPill({ status, isLoading }: { status: 'idle' | 'busy' | 'error'; isLoading?: boolean }) {
  if (isLoading) return <span>Loading</span>
  return <span className={status}>{status}</span>
}
