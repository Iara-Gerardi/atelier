import { z } from 'zod'
import { reviewJevQuestions } from '../project-graph/review'

/**
 * Optional second opinion on model proposals. `jev` asks TypeSafe's Jev
 * model (needs TYPESAFE_API_KEY) to score each proposal against a criterion;
 * `off` keeps every proposal that passed validation. Only used when a model
 * already ran, so it is never a way to send code without consent.
 */
export const decisionEngine = z.enum(['jev', 'off'])
export type DecisionEngine = z.infer<typeof decisionEngine>

export async function scoreProposals(root: string, engine: DecisionEngine, context: unknown, proposals: unknown[], task: string) {
  if (engine === 'off') return Object.fromEntries(proposals.map((_, index) => ['proposal_' + index, 1]))
  const input = { evidence: context, proposals }
  const questions = Object.fromEntries(proposals.map((_, index) => ['proposal_' + index, {
    type: 'noul' as const,
    instructions: 'Does proposals[' + index + '] satisfy this criterion based on the supplied evidence? ' + task,
  }]))
  return reviewJevQuestions(root, input, questions)
}
