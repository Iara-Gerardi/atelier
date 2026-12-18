import { useState } from 'react'
export function TemplatePicker() {
  const [mode, setMode] = useState<'grid' | 'list'>('grid')
  return <div>{mode === 'grid' ? <p>Grid</p> : <p>List</p>}<button onClick={() => setMode('list')}>List</button></div>
}
export function TemplateCard({ title }: { title: string }) { return <article>{title}</article> }
