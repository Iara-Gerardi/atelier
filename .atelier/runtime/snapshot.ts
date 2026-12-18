/**
 * Frozen copy of a frame document for overview thumbnails (A6, A14). Runs in
 * a capture-mode frame document, which renders one task in a fresh realm, so
 * nothing from another task can leak into it (A7).
 *
 * Fidelity: canvases become images (or a labelled placeholder when their
 * pixels cannot be read), videos their current frame or poster, open shadow
 * roots declarative shadow DOM, form controls keep their values, and
 * embedded documents become labelled boxes. Stylesheets are returned as text
 * (host CSS, CSS-in-JS injected at runtime, adopted sheets); the shell gives
 * each thumbnail its own shadow root with those sheets, so ids and host CSS
 * stay inside the cell.
 */

export interface SnapshotSheet {
  /** Content hash; identical sheets are shared between thumbnails. */
  hash: string
  text: string
}

export interface DocumentSnapshot {
  html: string
  width: number
  height: number
  sheets: SnapshotSheet[]
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT', 'META', 'BASE'])

export function hashText(text: string): string {
  // FNV-1a, 32 bit: stable and cheap enough for a few hundred KB of CSS.
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36) + ':' + text.length.toString(36)
}

function placeholder(doc: Document, width: number, height: number, label: string, kind: string): HTMLElement {
  const box = doc.createElement('div')
  box.setAttribute('data-atelier-placeholder', kind)
  box.setAttribute('style', [
    `width:${Math.max(24, Math.round(width))}px`, `height:${Math.max(24, Math.round(height))}px`,
    'box-sizing:border-box', 'display:flex', 'align-items:center', 'justify-content:center', 'text-align:center', 'padding:4px',
    'background:repeating-linear-gradient(45deg,#f1f5f9 0 8px,#e2e8f0 8px 16px)', 'border:1px dashed #94a3b8',
    'color:#475569', 'font:500 11px/1.3 system-ui,sans-serif', 'overflow:hidden',
  ].join(';'))
  box.textContent = label
  return box
}

/** Keep the element's box: copy its rendered size and its own class/style. */
function asImage(doc: Document, source: Element, src: string): HTMLImageElement {
  const rect = source.getBoundingClientRect()
  const image = doc.createElement('img')
  image.src = src
  image.alt = ''
  for (const name of ['class', 'style']) {
    const value = source.getAttribute(name)
    if (value) image.setAttribute(name, value)
  }
  image.style.width = `${rect.width}px`
  image.style.height = `${rect.height}px`
  return image
}

function hasPixels(canvas: HTMLCanvasElement): boolean {
  const probe = canvas.ownerDocument.createElement('canvas')
  probe.width = Math.min(64, canvas.width || 1)
  probe.height = Math.min(64, canvas.height || 1)
  const context = probe.getContext('2d', { willReadFrequently: true })
  if (!context) return true
  context.drawImage(canvas, 0, 0, probe.width, probe.height)
  const data = context.getImageData(0, 0, probe.width, probe.height).data
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true
  return false
}

function freezeCanvas(doc: Document, canvas: HTMLCanvasElement): Element {
  const rect = canvas.getBoundingClientRect()
  try {
    if (!canvas.width || !canvas.height) return placeholder(doc, rect.width, rect.height, 'Canvas · empty', 'canvas')
    if (!hasPixels(canvas)) {
      return placeholder(doc, rect.width, rect.height, 'Canvas · no pixels readable at capture (WebGL without preserveDrawingBuffer?) · open live', 'canvas')
    }
    return asImage(doc, canvas, canvas.toDataURL('image/png'))
  } catch {
    return placeholder(doc, rect.width, rect.height, 'Canvas · cross-origin pixels · open live', 'canvas')
  }
}

function freezeVideo(doc: Document, video: HTMLVideoElement): Element {
  const rect = video.getBoundingClientRect()
  if (video.readyState >= 2 && video.videoWidth) {
    try {
      const canvas = doc.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d')!.drawImage(video, 0, 0)
      return asImage(doc, video, canvas.toDataURL('image/jpeg', 0.85))
    } catch {
      // Cross-origin video: fall back to the poster.
    }
  }
  if (video.poster) return asImage(doc, video, new URL(video.poster, doc.baseURI).href)
  return placeholder(doc, rect.width, rect.height, video.error ? 'Video · failed to load' : 'Video · no frame at capture · open live', 'video')
}

function syncFormControl(source: Element, copy: Element): void {
  if (source instanceof HTMLInputElement) {
    if (source.type === 'checkbox' || source.type === 'radio') {
      if (source.checked) copy.setAttribute('checked', '')
      else copy.removeAttribute('checked')
    } else if (source.type !== 'file' && source.type !== 'password') {
      copy.setAttribute('value', source.value)
    }
  } else if (source instanceof HTMLTextAreaElement) {
    copy.textContent = source.value
  } else if (source instanceof HTMLOptionElement) {
    if (source.selected) copy.setAttribute('selected', '')
    else copy.removeAttribute('selected')
  }
}

function shadowTemplate(doc: Document, root: ShadowRoot): HTMLTemplateElement {
  const template = doc.createElement('template')
  template.setAttribute('shadowrootmode', 'open')
  const styles = [...root.adoptedStyleSheets].map(sheetText).filter(Boolean)
  const getHTML = (root as ShadowRoot & { getHTML?: (options?: object) => string }).getHTML
  const inner = getHTML ? getHTML.call(root, { serializableShadowRoots: true }) : root.innerHTML
  template.innerHTML = styles.map((text) => `<style>${text}</style>`).join('') + inner
  return template
}

/** Clone `source` with the fidelity fixes applied, walking original and copy in step. */
function freeze(doc: Document, source: Element): Element {
  const copy = source.cloneNode(true) as Element
  const originals = [source, ...source.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]
  const replacements: [Element, Element][] = []
  originals.forEach((original, index) => {
    const twin = copies[index]
    if (!twin) return
    if (original instanceof HTMLCanvasElement) return replacements.push([twin, freezeCanvas(doc, original)])
    if (original instanceof HTMLVideoElement) return replacements.push([twin, freezeVideo(doc, original)])
    if (/^(IFRAME|OBJECT|EMBED)$/.test(original.tagName)) {
      const rect = original.getBoundingClientRect()
      return replacements.push([twin, placeholder(doc, rect.width, rect.height, 'Embedded content · open live', 'embed')])
    }
    syncFormControl(original, twin)
    if (original instanceof HTMLImageElement) {
      if (original.currentSrc) twin.setAttribute('src', original.currentSrc)
      else if (original.getAttribute('src')) twin.setAttribute('src', new URL(original.getAttribute('src')!, doc.baseURI).href)
      twin.removeAttribute('srcset')
      twin.removeAttribute('loading')
    }
    const shadow = original.shadowRoot
    if (shadow && shadow.mode === 'open') twin.prepend(shadowTemplate(doc, shadow))
  })
  for (const [twin, replacement] of replacements) {
    if (twin === copy) return replacement
    twin.replaceWith(replacement)
  }
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    if (SKIP_TAGS.has(element.tagName) && !(element.tagName === 'TEMPLATE' && element.hasAttribute('shadowrootmode'))) {
      element.remove()
      continue
    }
    for (const name of element.getAttributeNames()) {
      if (/^on|^autofocus$|^autoplay$|^form$/i.test(name)) element.removeAttribute(name)
    }
  }
  return copy
}

function sheetText(sheet: CSSStyleSheet): string {
  try {
    return [...sheet.cssRules].map((rule) => rule.cssText).join('\n')
  } catch {
    // Cross-origin stylesheet: unreadable.
    return ''
  }
}

/** Every stylesheet of the document as text, Atelier's own frame style excluded. */
export function collectSheets(doc: Document): SnapshotSheet[] {
  const sheets: SnapshotSheet[] = []
  const seen = new Set<string>()
  for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) {
    if ((sheet.ownerNode as Element | null)?.hasAttribute?.('data-atelier-frame-style')) continue
    const text = sheetText(sheet as CSSStyleSheet)
    if (!text) continue
    const hash = hashText(text)
    if (seen.has(hash)) continue
    seen.add(hash)
    sheets.push({ hash, text })
  }
  return sheets
}

/** Elements that make up the rendered output: the root plus body-level portals. */
export function outputRoots(doc: Document): HTMLElement[] {
  const root = doc.getElementById('root')
  const roots: HTMLElement[] = root ? [root] : []
  for (const child of doc.body.children) {
    if (child === root || SKIP_TAGS.has(child.tagName) || child.hasAttribute('hidden') || child.closest('[data-atelier-ignore]')) continue
    roots.push(child as HTMLElement)
  }
  return roots
}

/** Union of the roots' boxes; the whole viewport when something is `position: fixed`. */
export function outputBox(doc: Document): { width: number; height: number } {
  const view = doc.defaultView!
  const roots = outputRoots(doc)
  let width = 0
  let height = 0
  let fixed = false
  for (const root of roots) {
    for (const element of [root, ...root.querySelectorAll('*')]) {
      const rect = element.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      if (view.getComputedStyle(element).position === 'fixed') fixed = true
      width = Math.max(width, rect.right)
      height = Math.max(height, rect.bottom)
    }
  }
  if (fixed) return { width: view.innerWidth, height: view.innerHeight }
  return { width: Math.ceil(width), height: Math.ceil(height) }
}

export function takeSnapshot(doc: Document): DocumentSnapshot {
  const { width, height } = outputBox(doc)
  const html = outputRoots(doc).map((root) => freeze(doc, root).outerHTML).join('')
  return { html, width: Math.max(1, width), height: Math.max(1, height), sheets: collectSheets(doc) }
}

/** Two animation frames with the same output box (layout has stopped moving), or `maxFrames`. */
export async function stableLayout(doc: Document, maxFrames = 12): Promise<void> {
  const view = doc.defaultView!
  let previous = ''
  for (let i = 0; i < maxFrames; i++) {
    await new Promise((resolve) => view.requestAnimationFrame(resolve))
    const box = JSON.stringify(outputBox(doc))
    if (box === previous) return
    previous = box
  }
}

/** Lazy images and iframes would never load in an off-screen capture document. */
export function forceEagerLoading(doc: Document): () => void {
  const apply = (root: ParentNode) => {
    for (const element of root.querySelectorAll('img[loading=lazy],iframe[loading=lazy]')) element.setAttribute('loading', 'eager')
  }
  apply(doc)
  const observer = new MutationObserver(() => apply(doc))
  observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['loading'] })
  return () => observer.disconnect()
}
