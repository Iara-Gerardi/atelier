import path from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { posix } from '../project-graph/source'
import type { MediaUse } from './analysis'
import type { Media } from './literals'

/**
 * Resolves media and link values for generated previews. Candidates, in order:
 * a literal from a real usage (handled by the caller), files in `public/` that
 * match the role and the URL pattern the component builds, and finally a
 * bundled placeholder copied into `atelier/placeholders/`, labelled synthetic.
 * `#` and "Sample …" strings never reach a media attribute.
 */

export interface Resolved { value: string; source: 'public' | 'synthetic'; ref?: string; detail?: string }

const images = /\.(?:jpe?g|png|gif|webp|avif|svg)$/i
const videos = /\.(?:mp4|webm|mov)$/i
const audios = /\.(?:mp3|wav|ogg|m4a)$/i
// Bundled assets live next to this module in a checkout, and in dist/placeholders/ in the
// package (the compiled module sits in dist/ or dist/chunks/).
const placeholderDir = (() => {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let up = 0; up < 3; up++, dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'placeholders', 'placeholder.svg'))) return path.join(dir, 'placeholders')
  }
  return path.join(path.dirname(fileURLToPath(import.meta.url)), 'placeholders')
})()
const assetFor = (suffix: string) => {
  const ext = /\.([a-z0-9]+)$/i.exec(suffix)?.[1]?.toLowerCase()
  if (ext === 'jpeg') return 'placeholder.jpg'
  return ext && existsSync(path.join(placeholderDir, 'placeholder.' + ext)) ? 'placeholder.' + ext : undefined
}

function tokens(text: string) {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length > 2 && !/^(?:src|url|image|img|the|and|path|base)$/.test(token))
}

export class MediaResolver {
  readonly publicFiles: string[]
  /** Placeholder files to copy: path under `atelier/placeholders/` → bundled asset path. */
  readonly placeholders = new Map<string, string>()

  constructor(readonly root: string, readonly atelierDir: string, readonly routes: string[]) {
    this.publicFiles = listPublic(path.join(root, 'public'))
  }

  get placeholderUrl() {
    return '/' + posix(path.relative(this.root, path.join(this.atelierDir, 'placeholders'))) + '/'
  }

  private placeholder(name: string, asset: string) {
    this.placeholders.set(name, path.join(placeholderDir, asset))
    return this.placeholderUrl + name
  }

  resolve(media: Media, component: string, uses: MediaUse[]): Resolved {
    if (media.role === 'link') {
      const route = this.routes.includes('/') ? '/' : [...this.routes].sort()[0]
      return route ? { value: route, source: 'synthetic', detail: 'known app route' } : { value: '#', source: 'synthetic', detail: 'no app route found' }
    }
    const patterns = uses.filter(use => use.prefix || use.suffix)
    if (patterns.length) {
      // Choose the base whose derived URLs exist for every use (poster and video together).
      const scores = new Map<string, { score: number; ref: string }>()
      for (const file of this.publicFiles) {
        const url = '/' + file
        for (const use of patterns) {
          if (!url.startsWith(use.prefix) || !url.endsWith(use.suffix) || url.length <= use.prefix.length + use.suffix.length) continue
          const base = url.slice(use.prefix.length, url.length - use.suffix.length)
          if (scores.has(base)) continue
          const score = patterns.filter(item => this.publicFiles.includes((item.prefix + base + item.suffix).replace(/^\//, ''))).length
          scores.set(base, { score, ref: 'public/' + file })
        }
      }
      const best = [...scores].sort(([a, x], [b, y]) => y.score - x.score || (a < b ? -1 : 1))[0]
      if (best) return { value: best[0], source: 'public', ref: best[1].ref, detail: 'matches ' + patterns.map(use => use.prefix + '{' + media.key + '}' + use.suffix).join(', ') }
      const base = slug(component) + '-' + slug(media.key)
      const missing = patterns.filter(use => !assetFor(use.suffix))
      if (missing.length || patterns.some(use => use.prefix && !use.prefix.startsWith('/'))) {
        return { value: this.placeholderUrl + base, source: 'synthetic', detail: 'no public file matches; no bundled placeholder for ' + missing.map(use => use.suffix).join(', ') }
      }
      for (const use of patterns) this.placeholder(base + use.suffix, assetFor(use.suffix)!)
      const prefixless = patterns.every(use => !use.prefix)
      return { value: prefixless ? this.placeholderUrl + base : base, source: 'synthetic', detail: 'bundled placeholder' }
    }
    const extension = media.role === 'video' ? videos : media.role === 'audio' ? audios : images
    const wanted = new Set([...tokens(media.key), ...tokens(component)])
    const match = this.publicFiles.find(file => extension.test(file) && tokens(file).some(token => wanted.has(token)))
    if (match) return { value: '/' + match, source: 'public', ref: 'public/' + match }
    if (media.role === 'image') return { value: this.placeholder('image.svg', 'placeholder.svg'), source: 'synthetic', detail: 'bundled placeholder' }
    return { value: this.placeholder('video.mp4', 'placeholder.mp4'), source: 'synthetic', detail: 'bundled placeholder' }
  }
}

function slug(text: string) {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'media'
}

function listPublic(dir: string): string[] {
  if (!existsSync(dir)) return []
  const files: string[] = []
  const walk = (relative: string) => {
    if (files.length > 5000) return
    for (const entry of readdirSync(path.join(dir, relative), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (entry.name.startsWith('.')) continue
      const file = relative ? relative + '/' + entry.name : entry.name
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) files.push(file)
    }
  }
  walk('')
  return files
}
