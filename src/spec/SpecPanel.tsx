// A person's build spec, beside the robot it describes. They open one here, and then see every line of it next to what it
// became, with a question wherever the spec didn't say enough.
import { useCallback, useEffect, useState } from 'react'
import type { Material } from '../core/format.ts'
import type { Session, State } from '../app/session.ts'
import type { StageScene } from '../app/stage/scene.ts'
import type { Build } from '../app/build/useBuild.ts'
import { TASKS } from '../app/examples.ts'
import { makeFrom, openFile } from './job.ts'
import { Lines } from './Lines.tsx'
import { askClaude, readText, type Read } from './open.ts'
import { MAKE } from './settle.ts'
import { planFor, type Source, type Spec } from './spec.ts'
import { Start } from './Start.tsx'
import { take, takeAnswer } from './take.ts'
import { the } from './words.ts'
import '../app/steps.css'
import './spec.css'

interface Props { session: Session; state: State; build: Build; scene: StageScene | null; open: boolean; onSketch: () => void }
type Prose = Extract<Read, { kind: 'prose' }>
/** Something said about one robot, which is no use beside another. */
interface About<T> { id: string; spec: Spec | null; what: T }

export default function SpecPanel({ session, state, build, scene, open, onSketch }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [prose, setProse] = useState<About<Prose> | null>(null)
  const [note, setNote] = useState<About<string> | null>(null)
  const [over, setOver] = useState(false)
  /** Whether they asked for another spec while one is open. */
  const [again, setAgain] = useState(false)
  const { id } = state.example
  const spec = again ? null : state.spec
  const about = <T,>(what: T | null): About<T> | null => (what === null ? null : { id: session.get().example.id, spec: session.get().spec, what })
  useEffect(() => {
    setProblem(null)
    setAgain(false)
  }, [id])

  const tried = useCallback(async (what: string, how: () => Promise<void> | void) => {
    setProblem(null)
    setNote(null)
    setBusy(what)
    try {
      await how()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }, [])

  const read = (files: readonly File[]) => {
    if (!files.length || busy) return
    const [started, add] = [id, !!spec]
    void tried(`Reading ${files.length > 1 ? `${files.length} files` : files[0]!.name}…`, async () => {
      const got: Source[] = []
      let found: Prose | null = null
      setProse(null)
      try {
        for (const f of files) {
          const r = await openFile(f)
          if (r.kind === 'prose') found = r
          else got.push(r)
        }
        if (got.length && session.get().example.id !== started) throw new Error(`You opened another robot while ${files.length > 1 ? 'those were' : 'that was'} being read, so nothing was done with ${files.length > 1 ? 'them' : 'it'}`)
        setNote(about(take(session, got, add)))
      } finally {
        // Last, because the ones that could be read may have opened a robot of their own.
        setProse(about(found))
      }
    })
  }
  const paste = (text: string) => void tried('Reading…', () => {
    const r = readText(text)
    if (r.kind === 'written') setNote(about(take(session, [r], !!spec)))
    else if (r.kind === 'prose') setProse(about(r))
  })

  const answer = (key: string, value: string, piece: number | null, name: string) => {
    if (busy) return
    if (!value.startsWith(MAKE)) return void tried('Working…', () => setNote(about(takeAnswer(session, key, value))))
    void tried(`Making ${the(name)}…`, async () => {
      const { spec: from, library } = session.get()
      const cad = from?.sources.find((s) => s.kind === 'cad')
      if (!from || !cad || piece === null) return
      const { stand } = planFor(from.sources, library, TASKS, from.answers)
      if (!stand) return
      const { part } = await makeFrom(cad.file, piece, stand, name, value.slice(MAKE.length) as Material, library)
      if (session.get().example.id !== id) throw new Error(`You opened another robot while ${the(name)} was being made, so it wasn’t kept`)
      session.addPart(part)
      setNote(about(takeAnswer(session, key, part.id, library)))
    })
  }

  // A file dropped just outside the panel would otherwise make the browser leave the page to show it.
  useEffect(() => {
    if (!open) return
    const ignore = (e: DragEvent) => e.preventDefault()
    addEventListener('dragover', ignore)
    addEventListener('drop', ignore)
    return () => {
      removeEventListener('dragover', ignore)
      removeEventListener('drop', ignore)
    }
  }, [open])

  return (
    <section
      className="panel spec" aria-label="Build spec" hidden={!open} data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        read([...e.dataTransfer.files])
      }}
    >
      <p className="spec-busy" role="status">{busy ?? (note?.id === id && note.spec === state.spec ? note.what : null)}</p>
      {problem && <p className="import-error" role="alert">{/[.?!]$/.test(problem) ? problem : `${problem}.`}</p>}
      {prose?.id === id && <Prose prose={prose.what} onClose={() => setProse(null)} />}
      {spec ? <Lines key={id} session={session} state={state} spec={spec} build={build} scene={scene} busy={!!busy} onAnswer={answer} onFiles={read} onAnother={() => setAgain(true)} onSentences={(file) => setProse(about<Prose>({ kind: 'prose', file, what: 'partly written in sentences' }))} onProblem={setProblem} onSketch={onSketch} />
        : <Start onFiles={read} onText={paste} busy={!!busy} onBack={again ? () => setAgain(false) : null} />}
    </section>
  )
}

/** For a spec only a person or a model could read. */
function Prose({ prose: { file, what }, onClose }: { prose: Prose; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = askClaude(file)
  return (
    <section className="spec-prose" aria-label="Ask Claude Code">
      <header><h2>This one needs Claude Code</h2><button type="button" className="plain" aria-label="Close" onClick={onClose}>×</button></header>
      <p>{file === 'what you pasted' ? 'That' : file} is {what}, and RoboRig only reads lists and tables by itself. Claude Code can copy it into RoboRig’s layout on your own plan. Start it in the RoboRig folder, where it finds the tools for this, and give it this request:</p>
      <pre tabIndex={0}>{text}</pre>
      <p><button type="button" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy the request'}</button> Then open the file it writes here, and check it against your own.</p>
    </section>
  )
}
