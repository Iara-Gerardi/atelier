import { z } from 'zod'

export const generateFrameInputSchema = z.object({
  componentPath: z.string().min(1).describe('Source file of the component (any folder inside the project root), e.g. app/login/page.tsx or src/components/Card.tsx.'),
  mode: z.enum(['preview', 'write']).default('preview'),
  outputPath: z
    .string()
    .min(1)
    .optional()
    .describe('Output file under atelier/frames/; defaults to atelier/frames/<Name>.frame.tsx. With several exported components, one file per component next to it.'),
  force: z.boolean().default(false).describe('Replace an existing frame file.'),
  ai: z.boolean().default(false).describe('Let the configured model propose extra states for this file (sends its evidence; needs atelier setup).'),
})

export type GenerateFrameInput = z.input<typeof generateFrameInputSchema>

export interface GenerateFrameResult {
  mode: 'preview' | 'write'
  componentPath: string
  /** Generated files (relative to the project root) with their text. */
  files: { path: string; text: string }[]
  skipped: { id: string; reason: string; detail: string }[]
  model: string | null
}
