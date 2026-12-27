// What a build spec says, one row for each line of it, before any of it is matched to a real part. Every reader makes one of
// these, whatever kind of file it reads, and each row remembers where it was so a person can check it.
import { z } from 'zod'
import { Problem } from '../cad/problem.ts'

const row = { id: z.string(), /** Where in the file, such as "line 12". */ at: z.string(), /** As it was written. */ text: z.string() }
/** What else is said on the line that no reader could use, such as a remark in brackets or a column called "Height". */
const aside = z.string().nullable().default(null)
export const Row = z.discriminatedUnion('kind', [
  /** `ref` is what the spec calls it, and `says` is which part it is, with `about` for a description beside it. `piece` is its number in a CAD file, whose shape could be used, and `doubt` is what about that piece doesn't match the part its name does. */
  z.object({ ...row, kind: z.literal('part'), ref: z.string(), says: z.string(), about: z.string().nullable().default(null), count: z.number().nullable(), piece: z.number().nullable(), doubt: z.string().nullable(), aside }),
  /** `exact` is there when it was measured from a CAD file. It's `either` if it would fit as well the other way round. */
  z.object({
    ...row, kind: z.literal('place'), ref: z.string(), says: z.string(),
    exact: z.object({ on: z.string(), port: z.string(), offset: z.tuple([z.number(), z.number()]), turn: z.number(), doubt: z.string().nullable(), either: z.boolean() }).nullable(), aside,
  }),
  /** `under` is the part its list is about, for lists that only say it once. */
  z.object({ ...row, kind: z.literal('wire'), from: z.string(), to: z.string(), color: z.string().nullable(), under: z.string().nullable(), aside }),
  z.object({ ...row, kind: z.literal('test'), says: z.string() }),
  /** Which way a CAD file's model stands, which only the person who drew it knows for sure. */
  z.object({ ...row, kind: z.literal('stand'), key: z.string(), ask: z.string(), doubt: z.string().nullable(), choices: z.array(z.object({ value: z.string(), label: z.string() })) }),
  /** A line that wasn't used. `why` is null if nothing could be made of it. */
  z.object({ ...row, kind: z.literal('lost'), why: z.string().nullable() }),
])
export type Row = z.infer<typeof Row>

export const Draft = z.object({ name: z.string().nullable(), rows: z.array(Row), sketch: z.string().nullable() })
export type Draft = z.infer<typeof Draft>

/** Past this it's no build spec, and matching it would stop the page. */
export const MOST = { characters: 400_000, line: 600, rows: 1500, parts: 120 }

/** A row as a reader makes it. Its number comes when they're all together, and it only has an aside if there is one. */
export type NewRow = Row extends infer R ? (R extends Row ? Omit<R, 'id' | 'aside' | 'about'> & { aside?: string | null; about?: string | null } : never) : never

export const tooMuch = () => new Problem('There’s too much in that spec for this page')

export function draftOf(name: string | null, rows: readonly NewRow[], sketch: string | null): Draft {
  if (rows.length > MOST.rows || rows.filter((r) => r.kind === 'part').length > MOST.parts) throw tooMuch()
  return { name: name?.trim().slice(0, 60) || null, rows: rows.map((r, i) => ({ ...(r.kind === 'part' ? { about: null } : {}), ...(r.kind === 'part' || r.kind === 'place' || r.kind === 'wire' ? { aside: null } : {}), ...r, id: `r${i + 1}`, text: r.text.slice(0, 300) }) as Row), sketch }
}

/** Several files about one robot, such as a parts list and a wiring list. */
export function join(drafts: readonly Draft[]): Draft {
  return draftOf(drafts.find((d) => d.name)?.name ?? null, drafts.flatMap((d) => d.rows), drafts.find((d) => d.sketch)?.sketch ?? null)
}
