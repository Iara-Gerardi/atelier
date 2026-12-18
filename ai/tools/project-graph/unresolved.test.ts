import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanProject } from './scan'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

function project(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atelier-unresolved-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const base = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { jsx: 'preserve', moduleResolution: 'bundler', module: 'esnext', paths: { '~/*': ['./src/*'] } } }),
  'src/components/Card.tsx': `import './card.css'\nexport function Card() { return <p>Card</p> }`,
  'src/components/card.css': '.card {}',
  'src/app/page.tsx': `import { Card } from '~/components/Card'\nexport default function Page() { return <Card /> }`,
  'src/atelier/frames/Page.frame.tsx': `import Page from '~/app/page'\nexport const meta = { name: 'Page', category: 'Pages' }\nexport default { default: { render: () => <Page /> } }`,
}

describe('unresolved imports (C5)', () => {
  it('accepts tsconfig path aliases and existing assets', () => {
    const graph = scanProject(project(base))
    expect(graph.findings.filter(finding => finding.code === 'unresolved-import')).toEqual([])
  })

  it('reports an import that breaks a frame as an error naming the specifier', () => {
    const root = project({ ...base, 'src/components/Card.tsx': `import { Icon } from '~/components/Icon'\nexport function Card() { return <Icon /> }` })
    const findings = scanProject(root).findings.filter(finding => finding.code === 'unresolved-import')
    expect(findings).toEqual([expect.objectContaining({ severity: 'error', file: 'src/components/Card.tsx', message: expect.stringContaining('~/components/Icon') })])
  })

  it('keeps unreachable files informational and reports missing packages', () => {
    const root = project({ ...base, 'src/lib/unused.ts': `import x from 'not-installed-pkg'\nexport default x` })
    const findings = scanProject(root).findings.filter(finding => finding.code === 'unresolved-import')
    expect(findings).toEqual([expect.objectContaining({ severity: 'info', message: expect.stringContaining('not-installed-pkg') })])
  })
})
