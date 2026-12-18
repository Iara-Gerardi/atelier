import Link from 'next/link'
import { useSceneOutcome } from '@iaragerardi/atelier/scene'

/** Shared body of the AuditStep* frames (hand-written multi-step scene, A10 / C15). */
export function Step({ name, link, unmatched, auto }: { name: string; link?: string; unmatched?: string; auto?: string }) {
  const scene = useSceneOutcome()
  return (
    <section>
      <h1>Step {name}</h1>
      <p data-testid="in-scene">{scene ? `outcomes: ${scene.outcomes.map((o) => o.id).join(',')}` : 'standalone'}</p>
      {link && <Link data-testid="next" href={link}>Next</Link>}
      {unmatched && <a data-testid="unmatched" href={unmatched}>Help</a>}
      {auto && <button type="button" data-testid="auto" onClick={() => scene?.dispatch(auto)}>Finish</button>}
    </section>
  )
}
