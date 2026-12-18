import Link from 'next/link'
import { usePathname, useRouter, useSearchParams, useParams } from 'next/navigation'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = {
  name: 'AuditNav',
  category: 'Navigation',
  route: { pattern: '/[locale]/verify/[token]', params: { token: 'abc' } },
}

function Nav() {
  const search = useSearchParams()
  const pathname = usePathname()
  const params = useParams<{ locale?: string; token?: string }>()
  const router = useRouter()
  return (
    <div>
      <p data-testid="info">path={pathname} tab={String(search.get('tab'))} state={String(search.get('state'))} locale={String(params.locale)} token={String(params.token)}</p>
      <a data-testid="plain" href="/en/help">plain anchor</a>
      <Link data-testid="link" href="/en/login">next link</Link>
      <Link data-testid="tab" href="?tab=photos">photos tab</Link>
      <form data-testid="form"><input name="q" defaultValue="hi" /><button data-testid="submit">Search</button></form>
      <span data-testid="assign" onClick={() => location.assign('/x')}>assign</span>
      <span data-testid="router" onClick={() => router.push('/en/router-target')}>router</span>
    </div>
  )
}

const states: Record<StateKey, ComponentState> = { default: { render: () => <Nav /> } }
export default states
