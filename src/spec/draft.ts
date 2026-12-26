// What a build spec says, one row for each line of it, before any of it is matched to a real part. Every reader makes one of
// these, whatever kind of file it reads, and each row remembers where it was so a person can check it.
import { z } from 'zod'
import { Problem } from '../cad/problem.ts'

const row = { id: z.string(), /** Where in the file, such as "line 12". */ at: z.string(), /** As it was written. */ text: z.string() }
export const Row = z.discriminatedUnion('kind', [
  /** `ref` is what the spec calls it, and `says` is which part it is. */
  z.object({ ...row, kind: z.literal('part'), ref: z.string(), says: z.string(), count: z.number().nullable() }),
  z.object({ ...row, kind: z.literal('place'), ref: z.string(), says: z.string() }),
  /** `under` is the part its list is about, for lists that only say it once. */
  z.object({ ...row, kind: z.literal('wire'), from: z.string(), to: z.string(), color: z.string().nullable(), under: z.string().nullable() }),
  z.object({ ...row, kind: z.literal('test'), says: z.string() }),
  /** A line nothing could be made of. */
  z.object({ ...row, kind: z.literal('lost') }),
])
export type Row = z.infer<typeof Row>

export const Draft = z.object({ name: z.string().nullable(), rows: z.array(Row), sketch: z.string().nullable() })
export type Draft = z.infer<typeof Draft>

/** Past this it's no build spec, and matching it would stop the page. */
export const MOST = { characters: 400_000, line: 600, rows: 1500, parts: 120 }

/** A row as a reader makes it. Its number comes when they're all together. */
export type NewRow = Row extends infer R ? (R extends Row ? Omit<R, 'id'> : never) : never

export function draftOf(name: string | null, rows: readonly NewRow[], sketch: string | null): Draft {
  if (rows.length > MOST.rows || rows.filter((r) => r.kind === 'part').length > MOST.parts) throw new Problem('There’s too much in that spec for this page')
  return { name: name?.trim().slice(0, 60) || null, rows: rows.map((r, i) => ({ ...r, id: `r${i + 1}`, text: r.text.slice(0, 300) }) as Row), sketch }
}
