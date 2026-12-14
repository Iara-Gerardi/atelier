import type { RegistryEntry, StateKey } from '@/.atelier/registry/types'
import type { VariantKey, VariantValues } from './variants'
import FrameSurface from './FrameSurface'

interface ComponentCanvasProps {
  entry: RegistryEntry
  activeState: StateKey
  variants: VariantValues
}

export default function ComponentCanvas({ entry, activeState, variants }: ComponentCanvasProps) {
  const state = entry.states[activeState] ?? entry.states[Object.keys(entry.states)[0]]
  const { render, description } = state
  const variantKeys = (entry.variants ?? []) as readonly VariantKey[]
  const visibleVariants = Object.fromEntries(
    variantKeys.map((k) => [k, variants[k]]),
  ) as Partial<VariantValues>
  const renderKey = `${entry.name}:${activeState}:${variantKeys
    .map((k) => `${k}=${variants[k]}`)
    .join(',')}`

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {description && <p className="sr-only">{description}</p>}
      <FrameSurface
        frameName={entry.name}
        stateKey={activeState in entry.states ? activeState : Object.keys(entry.states)[0]}
        renderKey={renderKey}
      >
        {render({ variants: visibleVariants })}
      </FrameSurface>
    </div>
  )
}
