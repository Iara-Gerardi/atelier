import type { StateKey } from '@/.atelier/registry/types'

function toLabel(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

interface StateBarProps {
  states: StateKey[]
  activeState: StateKey
  descriptions?: Record<StateKey, string | undefined>
  onChange: (state: StateKey) => void
}

export default function StateBar({ states, activeState, descriptions, onChange }: StateBarProps) {
  return (
    <div
      role="toolbar"
      aria-label="Component states"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-gray-200 bg-white px-4 py-2"
    >
      {states.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={activeState === key}
          title={descriptions?.[key]}
          onClick={() => onChange(key)}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${activeState === key
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
            }`}
        >
          {toLabel(key)}
        </button>
      ))}
    </div>
  )
}
