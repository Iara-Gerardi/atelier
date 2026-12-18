import { describe, expect, it } from 'vitest'
import { createWatchdog } from './watchdog'

describe('createWatchdog', () => {
  it('reports unresponsive after 3 s without a pong, and responsive on the next pong', () => {
    let now = 0
    const sent: number[] = []
    const changes: boolean[] = []
    const dog = createWatchdog({ now: () => now, send: (seq) => sent.push(seq), onChange: (ok) => changes.push(ok) })
    dog.start()
    dog.stop()
    for (const t of [1000, 2000, 3000]) { now = t; dog.tick() }
    expect(changes).toEqual([])
    now = 3001
    dog.tick()
    expect(changes).toEqual([false])
    expect(dog.responsive()).toBe(false)
    dog.pong(4)
    expect(changes).toEqual([false, true])
    expect(sent).toEqual([1, 2, 3, 4])
  })
})
