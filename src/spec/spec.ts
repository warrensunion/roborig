// A whole build spec: every file a person gave, put together and matched to real parts. This is what the app talks to.
import { z } from 'zod'
import type { PartLibrary } from '../core/assembly.ts'
import type { TaskFile } from '../core/format.ts'
import { Draft as DraftFile, join, type Draft } from './draft.ts'
import { draftOfPieces, type Piece, type Stand } from './pieces.ts'
import { listedIn, settle, type Answers, type Plan } from './settle.ts'

/** One file, as far as it can be read without knowing what parts we have. */
export type Source = { kind: 'written'; file: string; draft: Draft } | { kind: 'cad'; file: string; name: string; pieces: Piece[] }

/** What's kept with a robot that came from a spec. */
export interface Spec {
  sources: Source[]
  answers: Answers
  /** Guesses a person has looked at and agreed with, as they were worded. */
  agreed: string[]
}

const Three = z.tuple([z.number(), z.number(), z.number()])
const PieceFile: z.ZodType<Piece> = z.lazy(() => z.object({ id: z.number(), name: z.string(), called: z.string(), min: Three, max: Three, children: z.array(PieceFile) }))
/** For reading one back out of the browser. */
export const SpecFile: z.ZodType<Spec> = z.object({
  sources: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('written'), file: z.string(), draft: DraftFile }),
    z.object({ kind: z.literal('cad'), file: z.string(), name: z.string(), pieces: z.array(PieceFile) }),
  ])),
  answers: z.record(z.string(), z.string()),
  agreed: z.array(z.string()),
})

/** What a file has in it, which tells a newer copy from another file that only has the same name, such as a second "Sheet1.csv". */
const holds = (s: Source): Set<string> => new Set(s.kind === 'cad' ? ['cad'] : [...s.draft.rows.map((r) => r.kind).filter((k) => k === 'part' || k === 'place' || k === 'wire'), ...(s.draft.sketch ? ['sketch'] : [])])

/** Puts a file in with the others. A newer copy takes the place of the old one, and there can only be one CAD file. */
function withSource(sources: readonly Source[], source: Source): Source[] {
  const named = (s: Source) => s.file.replace(/ \(\d+\)$/, '')
  const kinds = holds(source)
  const old = sources.findIndex((s) => (s.kind === 'cad' && source.kind === 'cad') || (named(s) === source.file && [...holds(s)].some((k) => kinds.has(k))))
  if (old >= 0) return sources.map((s, i) => (i === old ? { ...source, file: s.kind === 'cad' ? source.file : s.file } : s))
  const alike = sources.filter((s) => named(s) === source.file).length
  return [...sources, alike ? { ...source, file: `${source.file} (${alike + 1})` } : source]
}

/** A spec with more files in it. An answer is only kept if the spec still says what it was an answer to. */
export function withSources(spec: Spec | null, more: readonly Source[], library: PartLibrary, tasks: readonly TaskFile[]): Spec {
  const { sources, answers, agreed }: Spec = spec ?? { sources: [], answers: {}, agreed: [] }
  const next = more.reduce<Source[]>(withSource, [...sources])
  if (!Object.keys(answers).length) return { sources: next, answers, agreed }
  const [was, now] = [sources, next].map((s) => planFor(s, library, tasks, answers).plan.said)
  return { sources: next, answers: Object.fromEntries(Object.entries(answers).filter(([key]) => (key in now! ? was![key] === now![key] : key.startsWith('cad ')))), agreed }
}

export function planFor(sources: readonly Source[], library: PartLibrary, tasks: readonly TaskFile[], answers: Answers): { draft: Draft; plan: Plan; stand: Stand | null } {
  const written = join(sources.flatMap((s) => (s.kind === 'written' ? [s.draft] : [])))
  const cad = sources.find((s) => s.kind === 'cad')
  if (!cad) return { draft: written, plan: settle(written, library, tasks, answers), stand: null }
  const { draft, stand } = draftOfPieces(cad.name, cad.pieces, library, answers, listedIn(written, library, answers))
  const both = join([written, draft])
  return { draft: both, plan: settle(both, library, tasks, answers), stand }
}
