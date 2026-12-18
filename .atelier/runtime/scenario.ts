/**
 * Runs a state's scenario inside its frame document (I1): interaction steps
 * after the first render settles, then the checks. The result feeds the
 * shared outcome classification (`scenario` signal in `diagnose.ts`), so the
 * live frame, overview thumbnails and coverage receipts report it alike.
 *
 * Locators follow the accessibility tree loosely: explicit `role`, the common
 * implicit roles, and accessible names from `aria-label`, `aria-labelledby`,
 * `alt`, associated `<label>`s, `placeholder` or the text content.
 */
import type { ScenarioAssertion, ScenarioLocator, ScenarioStep, StateScenario } from '../registry/types'
import type { ScenarioCheck, ScenarioSignal } from './diagnose'
import { nativeTimers } from './timers'

const IMPLICIT_ROLES: Record<string, string> = {
  button: 'button,input[type=button],input[type=submit],input[type=reset],input[type=image],summary',
  link: 'a[href],area[href]',
  heading: 'h1,h2,h3,h4,h5,h6',
  textbox: 'input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],input[type=search],input[type=password],textarea',
  searchbox: 'input[type=search]',
  checkbox: 'input[type=checkbox]',
  radio: 'input[type=radio]',
  combobox: 'select',
  option: 'option',
  list: 'ul,ol',
  listitem: 'li',
  img: 'img[alt]:not([alt=""]),svg[aria-label]',
  dialog: 'dialog',
  navigation: 'nav',
  main: 'main',
  form: 'form[aria-label],form[aria-labelledby],form[name]',
  table: 'table',
  row: 'tr',
  cell: 'td',
  progressbar: 'progress',
  slider: 'input[type=range]',
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

function visible(element: Element): boolean {
  if (element.closest('[data-atelier-ui]')) return false
  if (element instanceof HTMLElement && element.hidden) return false
  if (element.closest('[aria-hidden=true],[inert]')) return false
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
  return element.getClientRects().length > 0
}

export function accessibleName(element: Element): string {
  const doc = element.ownerDocument
  const label = element.getAttribute('aria-label')
  if (label) return collapse(label)
  const labelledBy = element.getAttribute('aria-labelledby')
  if (labelledBy) {
    const text = labelledBy.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? '').join(' ')
    if (collapse(text)) return collapse(text)
  }
  if (element instanceof HTMLImageElement) return collapse(element.alt)
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    const labels = element.labels ? [...element.labels].map((l) => l.textContent ?? '').join(' ') : ''
    if (collapse(labels)) return collapse(labels)
    if (element instanceof HTMLInputElement && /^(button|submit|reset)$/.test(element.type)) return collapse(element.value)
    const placeholder = element.getAttribute('placeholder')
    if (placeholder) return collapse(placeholder)
  }
  const title = element.getAttribute('title')
  const text = collapse((element as HTMLElement).innerText ?? element.textContent ?? '')
  return text || collapse(title ?? '')
}

function byRole(doc: Document, role: string): Element[] {
  const selector = `[role~="${role}"]` + (IMPLICIT_ROLES[role] ? ',' + IMPLICIT_ROLES[role] : '')
  return [...doc.querySelectorAll(selector)].filter((element) => {
    const explicit = element.getAttribute('role')
    return !explicit || explicit.split(/\s+/).includes(role)
  })
}

/** All visible elements a locator matches, best match first (exact names before partial ones). */
export function findAll(doc: Document, locator: ScenarioLocator): Element[] {
  if ('text' in locator) {
    const wanted = collapse(locator.text).toLowerCase()
    const hits: Element[] = []
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (!parent || hits.includes(parent) || !visible(parent)) continue
      if (collapse(parent.innerText ?? parent.textContent ?? '').toLowerCase().includes(wanted)) hits.push(parent)
    }
    return hits
  }
  const candidates = byRole(doc, locator.role).filter(visible)
  if (locator.name === undefined) return candidates
  const name = collapse(locator.name).toLowerCase()
  const exact = candidates.filter((element) => accessibleName(element).toLowerCase() === name)
  const partial = candidates.filter((element) => !exact.includes(element) && accessibleName(element).toLowerCase().includes(name))
  return [...exact, ...partial]
}

export function describeLocator(locator: ScenarioLocator): string {
  return 'text' in locator ? `text ${JSON.stringify(locator.text)}` : `${locator.role}${locator.name !== undefined ? ` ${JSON.stringify(locator.name)}` : ''}`
}

function isDisabled(element: Element): boolean {
  return (element as HTMLButtonElement).disabled === true || element.getAttribute('aria-disabled') === 'true' || Boolean(element.closest('fieldset[disabled]'))
}

function bodyText(doc: Document): string {
  return collapse(doc.body?.innerText ?? '')
}

export interface CheckContext {
  doc: Document
  /** A render error was recorded. */
  renderError: boolean
  /** The DOM signals consider the document visible. */
  visible: boolean
}

export function checkAssertion(assertion: ScenarioAssertion, context: CheckContext): ScenarioCheck {
  const { doc } = context
  switch (assertion.assert) {
    case 'mounts':
      return { label: 'mounts', ok: !context.renderError, detail: context.renderError ? 'a render error was recorded' : undefined }
    case 'visible':
      return { label: 'visible', ok: context.visible, detail: context.visible ? undefined : 'nothing is visible' }
    case 'text': {
      const ok = bodyText(doc).toLowerCase().includes(collapse(assertion.text).toLowerCase())
      return { label: `text ${JSON.stringify(assertion.text)}`, ok, detail: ok ? undefined : 'not shown' }
    }
    case 'role': {
      const ok = findAll(doc, { role: assertion.role, name: assertion.name }).length > 0
      return { label: `role ${describeLocator({ role: assertion.role, name: assertion.name })}`, ok, detail: ok ? undefined : 'no such element' }
    }
    case 'enabled': {
      const [element] = findAll(doc, assertion.target)
      const label = `enabled ${describeLocator(assertion.target)}`
      if (!element) return { label, ok: false, detail: 'no such element' }
      return { label, ok: !isDisabled(element), detail: isDisabled(element) ? 'disabled' : undefined }
    }
    case 'differs':
      return { label: `differs from ${assertion.from}`, ok: true, skipped: true, detail: 'compared by the generator, not in the frame document' }
    default:
      return { label: JSON.stringify(assertion), ok: false, detail: 'unknown assertion' }
  }
}

/** Click like a user: pointer and mouse events, focus, then `click`. */
function click(element: Element): void {
  const view = element.ownerDocument.defaultView!
  const init = { bubbles: true, cancelable: true, composed: true, view, button: 0 }
  element.scrollIntoView?.({ block: 'center' })
  element.dispatchEvent(new view.PointerEvent('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true }))
  element.dispatchEvent(new view.MouseEvent('mousedown', init))
  ;(element as HTMLElement).focus?.()
  element.dispatchEvent(new view.PointerEvent('pointerup', { ...init, pointerType: 'mouse', isPrimary: true }))
  element.dispatchEvent(new view.MouseEvent('mouseup', init))
  ;(element as HTMLElement).click()
}

const STEP_TIMEOUT_MS = 3000

function stepLabel(step: ScenarioStep, index: number): string {
  return `step ${index + 1}: ${step.action} ${describeLocator(step.target)}`
}

/** Shape check: generated or hand-written scenario objects come from user modules. */
export function normalizeScenario(raw: unknown): Required<StateScenario> | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as StateScenario
  const steps = Array.isArray(value.steps) ? value.steps : []
  const assert = Array.isArray(value.assert) ? value.assert : []
  if (!steps.length && !assert.length) return null
  return { steps, assert }
}

/**
 * Drives one scenario. `waitQuiet` resolves once the document is quiet (no
 * DOM mutation, request or pending work); `context` reads the latest error
 * and visibility signals. `signal()` is what the collector reports.
 */
export class ScenarioRun {
  private stepChecks: ScenarioCheck[] = []
  private done = false

  constructor(
    private readonly scenario: Required<StateScenario>,
    private readonly doc: Document,
    private readonly context: () => Omit<CheckContext, 'doc'>,
  ) {}

  async run(waitQuiet: () => Promise<void>, onProgress: () => void = () => {}): Promise<void> {
    try {
      await this.steps(waitQuiet)
    } finally {
      this.done = true
      onProgress()
    }
  }

  private async steps(waitQuiet: () => Promise<void>): Promise<void> {
    await waitQuiet()
    for (const [index, step] of this.scenario.steps.entries()) {
      const label = stepLabel(step, index)
      if (step.action !== 'click') {
        this.stepChecks.push({ label, ok: false, detail: `unsupported action ${JSON.stringify(step.action)}` })
        return
      }
      const deadline = performance.now() + STEP_TIMEOUT_MS
      let element = findAll(this.doc, step.target)[0]
      while (!element && performance.now() < deadline) {
        await new Promise((resolve) => nativeTimers.setTimeout(resolve, 50))
        element = findAll(this.doc, step.target)[0]
      }
      if (!element) {
        this.stepChecks.push({ label, ok: false, detail: 'target not found' })
        return
      }
      if (isDisabled(element)) {
        this.stepChecks.push({ label, ok: false, detail: 'target is disabled' })
        return
      }
      click(element)
      this.stepChecks.push({ label, ok: true })
      await waitQuiet()
    }
  }

  /** Current result; checks are re-evaluated on every call once the steps are done. */
  signal(): ScenarioSignal {
    if (!this.done) return { status: 'running', checks: [...this.stepChecks], expectsAlert: false }
    const context = { doc: this.doc, ...this.context() }
    const stepFailed = this.stepChecks.some((check) => !check.ok)
    const checks = [...this.stepChecks, ...(stepFailed ? [] : this.scenario.assert.map((assertion) => checkAssertion(assertion, context)))]
    const passed = checks.every((check) => check.ok)
    const alerts = [...this.doc.querySelectorAll('[role=alert]')].map((element) => collapse((element as HTMLElement).innerText ?? '').toLowerCase())
    const expectsAlert = this.scenario.assert.some((assertion) =>
      (assertion.assert === 'role' && assertion.role === 'alert')
      || (assertion.assert === 'text' && alerts.some((text) => text.includes(collapse(assertion.text).toLowerCase()))))
    return { status: passed ? 'passed' : 'failed', checks, expectsAlert }
  }
}
