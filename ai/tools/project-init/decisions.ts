import { z } from 'zod'
import { reviewJevQuestions } from '../project-graph/review'
import { loadProjectEnvKeys } from '../env'

export const decisionEngine = z.enum(['jev', 'gemini', 'off'])
export type DecisionEngine = z.infer<typeof decisionEngine>

export async function scoreProposals(root: string, engine: DecisionEngine, context: unknown, proposals: unknown[], task: string) {
  const input = { evidence: context, proposals }
  const questions = Object.fromEntries(proposals.map((_, index) => ['proposal_' + index, {
    type: 'noul' as const,
    instructions: 'Does proposals[' + index + '] satisfy this criterion based on the supplied evidence? ' + task,
  }]))
  if (engine === 'jev') return reviewJevQuestions(root, input, questions)
  loadProjectEnvKeys(root, ['GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'])
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY
  if (!key) throw new Error('Gemini Decisions requires GEMINI_API_KEY.')
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
    method: 'POST', signal: AbortSignal.timeout(30_000),
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-decision-2', input: JSON.stringify(input), questions }),
  })
  if (!response.ok) throw new Error('Gemini Decisions failed (' + response.status + ')')
  const { answers } = z.object({
    answers: z.record(z.string(), z.object({ noul: z.number().min(0).max(1) })),
  }).parse(await response.json())
  return Object.fromEntries(Object.keys(questions).map(id => [id, answers[id].noul]))
}
