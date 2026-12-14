import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './workbench.css'
// The host's global stylesheet comes second, so its theme wins inside frames.
import 'atelier:styles'
import PreviewShell from './PreviewShell'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PreviewShell />
  </StrictMode>,
)
