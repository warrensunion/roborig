// What the browser keeps, with a stand-in for its database.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openMemory } from '../../src/app/build/keep.ts'
import { EXAMPLES } from '../../src/app/examples.ts'

/** Just enough of IndexedDB: two tables, and a way to close it. */
function database(rows: Record<string, Map<string, unknown>>) {
  const db = { closed: false }
  const answer = <T>(result: T) => {
    const r = { result, error: null, onsuccess: null as (() => void) | null, onerror: null, onupgradeneeded: null }
    queueMicrotask(() => r.onsuccess?.())
    return r
  }
  const transaction = () => {
    if (db.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError')
    return { onabort: null, objectStore: (name: string) => ({
      getAll: () => answer([...rows[name]!.values()]),
      put: (row: { id: string }) => answer(rows[name]!.set(row.id, structuredClone(row))),
      delete: (id: string) => answer(rows[name]!.delete(id)),
    }) }
  }
  vi.stubGlobal('indexedDB', { open: () => answer({ transaction }) })
  return db
}
const { robot, task, sketch, hex } = EXAMPLES[0]!
const kept = { id: 'wall-stopper', at: 1, robot, task, custom: [], sketch, uploaded: sketch, hex, seed: 0, built: null }

afterEach(() => vi.unstubAllGlobals())

describe('what is kept', () => {
  it('comes back, without anything it can’t read', async () => {
    const rows = { robots: new Map<string, unknown>([['odd', { id: 'odd', robot: 'from the future' }]]), parts: new Map() }
    database(rows)
    const memory = (await openMemory(() => {}))!
    memory.keeper.save(kept)
    expect((await openMemory(() => {}))!.robots).toEqual([kept])
    expect(rows.robots.has('odd')).toBe(true)
    memory.keeper.forget('wall-stopper')
    expect((await openMemory(() => {}))!.robots).toEqual([])
  })
  it('says so, and doesn’t throw, once the browser has closed it', async () => {
    const db = database({ robots: new Map(), parts: new Map() })
    const full = vi.fn()
    const { keeper } = (await openMemory(full))!
    db.closed = true
    keeper.save(kept)
    keeper.forget('x')
    expect(full).toHaveBeenCalledTimes(2)
  })
  it('is nothing at all in a browser that won’t keep things', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no') } })
    expect(await openMemory(() => {})).toBeNull()
  })
})
