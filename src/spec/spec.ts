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

/** Adds a file to a spec. One with the same name is a newer copy, and there can only be one CAD file. */
export function withSource(spec: Spec | null, source: Source): Spec {
  const { sources, answers, agreed }: Spec = spec ?? { sources: [], answers: {}, agreed: [] }
  const old = sources.findIndex((s) => s.file === source.file || (s.kind === 'cad' && source.kind === 'cad'))
  if (old < 0) return { sources: [...sources, source], answers, agreed }
  // Answers about wires, and parts with no name of their own, go by line, and the lines may have moved.
  return { sources: sources.map((s, i) => (i === old ? source : s)), answers: Object.fromEntries(Object.entries(answers).filter(([key]) => !/^(from|to|part) r\d+$/.test(key))), agreed }
}

export function planFor(sources: readonly Source[], library: PartLibrary, tasks: readonly TaskFile[], answers: Answers): { draft: Draft; plan: Plan; stand: Stand | null } {
  const written = join(sources.flatMap((s) => (s.kind === 'written' ? [s.draft] : [])))
  const cad = sources.find((s) => s.kind === 'cad')
  if (!cad) return { draft: written, plan: settle(written, library, tasks, answers), stand: null }
  const { draft, stand } = draftOfPieces(cad.name, cad.pieces, library, answers, listedIn(written, library, answers))
  const both = join([written, draft])
  return { draft: both, plan: settle(both, library, tasks, answers), stand }
}
