// Keeps the person's robots and parts in this browser, so closing the page loses nothing.
import { z } from 'zod'
import { PartFile, RobotFile, TaskFile } from '../../core/format.ts'
import { SpecFile } from '../../spec/spec.ts'

/** One this version can't read is dropped, and the robot stays. */
const spec = SpecFile.optional().catch(undefined)
const Example = z.object({ id: z.string(), name: z.string(), robot: RobotFile, task: TaskFile, board: z.string(), sketch: z.string(), hex: z.string(), spec })
export const Kept = z.object({
  id: z.string(),
  /** When it was last worked on, in milliseconds. */
  at: z.number(),
  /** How it came, for a robot of the person's own. Ours are looked up by id. */
  example: Example.optional(),
  robot: RobotFile, task: TaskFile, custom: z.array(PartFile),
  sketch: z.string(), uploaded: z.string(), hex: z.string(), seed: z.number(),
  /** Null if the program on the chip is the one it came with. */
  built: z.object({ flashBytes: z.number(), ramBytes: z.number() }).nullable(),
  spec,
})
export type Kept = z.infer<typeof Kept>

export interface Keeper {
  save(kept: Kept): void
  forget(id: string): void
  savePart(part: PartFile): void
}
export interface Memory { keeper: Keeper; robots: Kept[]; parts: PartFile[] }

const done = <T>(r: IDBRequest<T>) => new Promise<T>((yes, no) => {
  r.onsuccess = () => yes(r.result)
  r.onerror = () => no(r.error)
})

/** Null if this browser won't keep anything, as in some private windows. `onFull` is told when something didn't fit. */
export async function openMemory(onFull: () => void): Promise<Memory | null> {
  try {
    const opening = indexedDB.open('roborig', 1)
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('robots', { keyPath: 'id' })
      opening.result.createObjectStore('parts', { keyPath: 'id' })
    }
    const db = await done(opening)
    const all = (store: string) => done(db.transaction(store).objectStore(store).getAll() as IDBRequest<unknown[]>)
    const change = (store: string, how: (s: IDBObjectStore) => void) => {
      try {
        const t = db.transaction(store, 'readwrite')
        t.onabort = onFull
        how(t.objectStore(store))
      } catch {
        // The browser closes it if someone clears their data, and the robot on the bench has to go on working.
        onFull()
      }
    }
    // One this version can't read is left out, so it can't stop the others from opening, but it stays kept.
    const read = <T>(as: z.ZodType<T>, from: unknown[]) => from.flatMap((v) => as.safeParse(v).data ?? [])
    const [robots, parts] = await Promise.all([all('robots'), all('parts')])
    return {
      robots: read(Kept, robots), parts: read(PartFile, parts),
      keeper: {
        save: (kept) => change('robots', (s) => s.put(kept)),
        forget: (id) => change('robots', (s) => s.delete(id)),
        savePart: (part) => change('parts', (s) => s.put(part)),
      },
    }
  } catch {
    return null
  }
}
