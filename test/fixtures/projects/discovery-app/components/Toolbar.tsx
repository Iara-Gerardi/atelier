import { FloatingPanel } from './ui/FloatingPanel'
import { FloatingIconButton } from './ui/FloatingIconButton'
export function Toolbar() {
  return <FloatingPanel className="p-2 w-64">
    <FloatingIconButton size="sm" aria-label="Undo"><svg viewBox="0 0 16 16"><path d="M1 1h14" /></svg></FloatingIconButton>
  </FloatingPanel>
}
