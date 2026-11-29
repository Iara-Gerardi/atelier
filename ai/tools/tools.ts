import { z } from 'zod'
import { generateFrameTool } from './generate-frame'
import { generateSceneTool } from './generate-scene'
import { generateStateManifestTool } from './generate-states'
import { generateAtelierText } from './provider'

export const generateTextTool = {
  name: 'generateText',
  description: 'Generate text using the configured Atelier AI provider',
  parameters: z.object({
    prompt: z.string(),
    model: z.string().optional(),
  }),
  execute: async ({ prompt, model }: { prompt: string; model?: string }) =>
    generateAtelierText({ prompt, model }),
}

export { generateFrameTool, generateSceneTool, generateStateManifestTool }
