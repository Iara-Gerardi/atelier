import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './workbench.css'
// The host's global stylesheet comes second, so its theme wins inside frames.
import 'atelier:styles'

const root = createRoot(document.getElementById('root')!)
if (window.parent !== window && location.search === '?atelier-stage') {
  import('./SnapshotStage').then(({ installStage }) => installStage(root))
} else import('./PreviewShell').then(({ default: PreviewShell }) => {
  root.render(<StrictMode><PreviewShell /></StrictMode>)
}).catch(error => {
  console.error(error)
  root.render(
    <main role="alert">
      <h1>Atelier could not load the preview</h1>
      <pre>{String(error)}</pre>
      <button onClick={() => location.reload()}>Retry</button>
    </main>,
  )
})
