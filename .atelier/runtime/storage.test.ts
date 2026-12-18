import { describe, expect, it } from 'vitest'
import { CookieJar, createMemoryStorage } from './storage'

describe('createMemoryStorage', () => {
  it('implements the Storage API and named properties', () => {
    const storage = createMemoryStorage({ a: '1' })
    expect(storage.getItem('a')).toBe('1')
    storage.setItem('b', 2 as unknown as string)
    expect(storage.length).toBe(2)
    expect(storage.key(1)).toBe('b')
    expect((storage as unknown as Record<string, string>).b).toBe('2')
    ;(storage as unknown as Record<string, string>).c = 'x'
    expect(storage.getItem('c')).toBe('x')
    expect(Object.keys(storage)).toEqual(['a', 'b', 'c'])
    storage.removeItem('a')
    expect(storage.getItem('a')).toBeNull()
    storage.clear()
    expect(storage.length).toBe(0)
  })
})

describe('CookieJar', () => {
  it('reads, writes and expires cookies', () => {
    const jar = new CookieJar({ session: 'abc' })
    jar.write('theme=dark; path=/; SameSite=Lax')
    expect(jar.read()).toBe('session=abc; theme=dark')
    jar.write('session=; max-age=0')
    expect(jar.read()).toBe('theme=dark')
    jar.write('theme=x; expires=Thu, 01 Jan 1970 00:00:00 GMT')
    expect(jar.read()).toBe('')
  })
})
