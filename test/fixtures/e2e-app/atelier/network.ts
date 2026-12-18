import type { NetworkMock } from '../../../../.atelier/registry/types'

const mocks: NetworkMock[] = [
  { url: '/backend/project-ping', json: { ok: true }, label: 'project ping' },
]
export default mocks
