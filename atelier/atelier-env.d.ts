// Types frames, scenes and providers against this app's own variant axes.
import type { variantAxes } from './variants'

declare module '@iaragerardi/atelier/types' {
  interface Register {
    variants: typeof variantAxes
  }
}
