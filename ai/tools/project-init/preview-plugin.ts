import ts from 'typescript'
import type { Plugin } from 'vite'
import { isGeneratedPreview } from '../project-graph/source'
import { componentsOf } from './previews'

// Upgrade only the untouched templates emitted by the previous generator.
// No project files are rewritten. Explicit states and variant bindings win.
export function legacyFixtures(root: string): Plugin {
  let program: ts.Program | undefined
  function loadTypes() {
    const config = ts.findConfigFile(root, ts.sys.fileExists)
    if (!config) return
    const json = ts.readConfigFile(config, ts.sys.readFile)
    if (json.error) return
    const parsed = ts.parseJsonConfigFileContent(json.config, ts.sys, root)
    return ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true, allowJs: true })
  }
  return {
    name: 'atelier-legacy-fixtures',
    enforce: 'pre',
    handleHotUpdate({ file }) {
      if (/\.[tj]sx?$/.test(file)) program = undefined
    },
    transform(code, id) {
      if (!id.endsWith('.frame.tsx') || !isGeneratedPreview(code) || code.includes('// Atelier typed fixtures')) return
      const match = code.match(/^import (?:\{ (\w+) as Preview \}|Preview) from "([^"]+)"/m)
      if (!match) return
      program ??= loadTypes()
      if (!program) return
      const file = ts.resolveModuleName(match[2], id, program.getCompilerOptions(), ts.sys).resolvedModule
      const source = file && program.getSourceFile(file.resolvedFileName)
      if (!source) return
      const component = componentsOf(source, program.getTypeChecker()).find(c => c.imported === (match[1] ?? 'default'))
      if (!component) return
      const values = new Map(component.props.map(p => [p.name, p.value]))
      const updated = code.replace(/<Preview(?: \{\.\.\.\(\{(.*?)\} as unknown as React\.ComponentProps<typeof Preview>\)\})? \/>/g,
        (element, props: string = '') => {
          const fields = props.replace(/"([\w-]+)": (\{\}|\[\]|undefined|"[\w$]+ [\w-]+")(?=, |$)/g,
            (field, key: string) => values.has(key) ? JSON.stringify(key) + ': ' + values.get(key) : field)
          const missing = component.props.filter(p => !props.includes(JSON.stringify(p.name) + ':'))
            .map(p => JSON.stringify(p.name) + ': ' + p.value)
          const args = [fields, ...missing].filter(Boolean).join(', ')
          return args ? '<Preview {...({' + args + '} as unknown as React.ComponentProps<typeof Preview>)} />' : element
        })
      return updated === code ? undefined : { code: updated, map: null }
    },
  }
}
