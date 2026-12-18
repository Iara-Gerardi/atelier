// Types frames, scenes and providers against this app's own variant axes.
// In an installed project the module is '@iaragerardi/atelier/types'.
import type { variantAxes } from './variants'

declare module '../.atelier/registry/types' {
  interface Register {
    variants: typeof variantAxes
  }
}
