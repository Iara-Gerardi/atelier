/**
 * Workbench shell entry. Loads only Atelier's own UI and styles: no project
 * module and no host stylesheet is ever evaluated in this document.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './workbench.css'

function StartupError({ error }: { error: unknown }) {
  return (
    <main role="alert" className="atelier-ui p-8 text-sm">
      <h1 className="text-base font-semibold">Atelier could not load the workbench</h1>
      <pre className="mt-3 whitespace-pre-wrap text-xs text-red-800">{String(error)}</pre>
      <button className="mt-4 rounded-md bg-gray-900 px-3 py-1.5 text-white" onClick={() => location.reload()}>Retry</button>
    </main>
  )
}

export async function startShell(): Promise<void> {
  const root = createRoot(document.getElementById('root')!, {
    onUncaughtError: (error) => {
      console.error(error)
      root.render(<StartupError error={error} />)
    },
  })
  try {
    const { default: PreviewShell } = await import('./PreviewShell')
    root.render(<StrictMode><PreviewShell /></StrictMode>)
  } catch (error) {
    console.error(error)
    root.render(<StartupError error={error} />)
  }
}
