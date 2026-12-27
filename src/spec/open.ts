// Works out what kind of file a person gave, and reads it if plain code can.
import { Problem } from '../cad/problem.ts'
import { readDocx } from './doc.ts'
import { MOST, type Draft } from './draft.ts'
import { readLayout } from './layout.ts'
import { draftFrom, readCsv, readXlsx, textOf } from './sheet.ts'
import { sectionOf } from './table.ts'
import { capital } from './words.ts'

export type Read =
  | { kind: 'written'; file: string; draft: Draft }
  /** A CAD file, which needs the kernel. */
  | { kind: 'step'; file: string }
  /** Something only a person or a model could make sense of, such as a PDF or ordinary writing. */
  | { kind: 'prose'; file: string; what: string }

const has = (d: Draft) => d.rows.some((r) => r.kind === 'part' || r.kind === 'place' || r.kind === 'wire')
/** A name for the robot, out of the file's. "Wiring.csv" isn't one. */
const named = (file: string) => ((name) => (sectionOf(name) ? null : name))(capital(file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60)))
export const MOST_BYTES = 20e6

export function readFile(file: string, bytes: Uint8Array): Read {
  // Byte for byte. The decoder browsers call latin1 changes some of them.
  const start = String.fromCharCode(...bytes.subarray(0, 2000))
  const ending = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? ''
  if (!bytes.length) throw new Problem('This file is empty')
  if (/ISO-10303-21\s*;/.test(start)) return { kind: 'step', file }
  if (start.startsWith('%PDF')) return { kind: 'prose', file, what: 'a PDF' }
  if (/^(\x89PNG|\xff\xd8\xff|GIF8|RIFF)/.test(start)) return { kind: 'prose', file, what: 'a picture' }
  if (bytes.length > MOST_BYTES) throw new Problem('That file is too big to be a build spec')
  if (start.startsWith('\xd0\xcf\x11\xe0')) throw new Problem('That’s an old Word or Excel file. Open it there and save it as .docx or .xlsx')
  if (start.startsWith('PK')) {
    if (/^xls[xm]$/.test(ending) || start.includes('xl/')) return written(file, draftFrom(named(file), readXlsx(bytes)), 'a spreadsheet')
    if (ending === 'docx' || start.includes('word/')) return written(file, readLayout(readDocx(bytes)), 'a document')
    throw new Problem('That’s a zip file RoboRig doesn’t know. Unpack it, then open the spec inside')
  }
  const text = textOf(bytes)
  if (/^(ino|cpp|c|h)$/.test(ending)) return { kind: 'written', file, draft: { name: null, rows: [], sketch: text.replaceAll('\r\n', '\n') } }
  if (/^\s*\{/.test(text) && text.includes('"roborig.')) throw new Problem('That’s a robot saved from RoboRig. Open it with “Open a file” in Build')
  if (/^(csv|tsv)$/.test(ending)) return written(file, draftFrom(named(file), [{ name: null, rows: readCsv(text) }]), 'a spreadsheet')
  return readText(text, file)
}

export function readText(text: string, file = 'what you pasted'): Read {
  if (text.length > MOST.characters) throw new Problem('That’s too long to be a build spec')
  const plain = readLayout(text)
  if (has(plain)) return { kind: 'written', file, draft: plain }
  // Cells copied out of a spreadsheet are columns with tabs between them.
  if (/[\t,;]/.test(text)) {
    const sheet = draftFrom(null, [{ name: null, rows: readCsv(text) }])
    if (has(sheet)) return { kind: 'written', file, draft: sheet }
  }
  return { kind: 'prose', file, what: 'ordinary writing' }
}

const written = (file: string, draft: Draft, what: string): Read => (has(draft) ? { kind: 'written', file, draft } : { kind: 'prose', file, what: `${what} without any parts or wires RoboRig can pick out` })

/** What to ask Claude Code for. It works in the RoboRig folder, which is where it finds the tools. */
export const askClaude = (file: string): string => `Turn my robot's build spec into RoboRig's own layout.

The spec is ${file === 'what you pasted' ? 'below' : `in ${file}`}. Read it, then use the roborig-spec tools: spec_guide first, and check_spec on what you write.

Write down only what the spec says. Don't choose parts, pins or distances for me. Save it beside the original as a text file, and tell me what the spec leaves out.
`
