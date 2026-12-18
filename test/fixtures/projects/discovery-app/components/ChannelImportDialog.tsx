'use client'
import { useEffect, useState } from 'react'
type Channel = { id: string; title: string }
export function ChannelImportDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (id: string) => void }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  useEffect(() => { fetch('/api/channels').then(r => r.json()).then(setChannels).catch(e => setError(String(e))).finally(() => setLoading(false)) }, [])
  if (loading) return <p>Loading…</p>
  return <dialog open>
    {error && <p role="alert">Could not load channels</p>}
    {channels.length === 0 && <p>No channels</p>}
    <ul>{channels.map(c => <li key={c.id}><button onClick={() => setSelected(c.id)}>{c.title}</button></li>)}</ul>
    <button disabled={!selected} onClick={() => selected && onCreate(selected)}>Create canvas</button>
    <button onClick={onClose}>Cancel</button>
  </dialog>
}
