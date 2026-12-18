import { useEffect, useState } from 'react'
import type { ComponentState, FrameMeta, StateKey } from '../../../.atelier/registry/types'

export const meta: FrameMeta = {
  name: 'AuditNetwork',
  category: 'Network',
  network: [{ url: '/backend/data', json: { n: 7 }, label: 'frame default' }],
}

function Loader({ method = 'GET', url = '/backend/data' }: { method?: string; url?: string }) {
  const [text, setText] = useState('Loading')
  useEffect(() => {
    fetch(url, { method })
      .then((res) => res.json())
      .then((data) => setText('Loaded ' + JSON.stringify(data.n ?? data.ok)))
      .catch((error) => setText('Failed: ' + error.message))
  }, [method, url])
  return <p data-testid="result">{text}</p>
}

function Xhr() {
  const [text, setText] = useState('Loading')
  useEffect(() => {
    const xhr = new XMLHttpRequest()
    xhr.open('GET', '/backend/data')
    xhr.onload = () => setText('XHR ' + xhr.status + ' ' + xhr.responseText)
    xhr.onerror = () => setText('XHR failed')
    xhr.send()
  }, [])
  return <p data-testid="result">{text}</p>
}

const states: Record<StateKey, ComponentState> = {
  mocked: { render: () => <Loader />, network: [{ url: '/backend/data', json: { n: 1 } }] },
  frameMock: { render: () => <Loader /> },
  project: { render: () => <Loader url="/backend/project-ping" /> },
  post: { render: () => <Loader method="POST" url="/backend/write" /> },
  pending: { render: () => <Loader />, network: [{ url: '/backend/data', pending: true }] },
  xhr: { render: () => <Xhr />, network: [{ url: '/backend/data', json: { n: 3 } }] },
}
export default states
