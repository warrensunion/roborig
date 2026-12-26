import { useRef, useState } from 'react'
import { EXAMPLE, RULES } from './guide.ts'

const ACCEPT = '.txt,.md,.csv,.tsv,.xlsx,.xlsm,.docx,.step,.stp,.pdf,.ino'

export function Pick({ onFiles, busy, primary = false, children }: { onFiles: (files: File[]) => void; busy: boolean; primary?: boolean; children: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className={primary ? 'primary' : ''} disabled={busy} onClick={() => input.current!.click()}>{children}</button>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => {
        onFiles([...(e.target.files ?? [])])
        // So the same file can be opened again after it's been changed.
        e.target.value = ''
      }} />
    </>
  )
}

export function Start({ onFiles, onText, busy, onBack }: { onFiles: (files: File[]) => void; onText: (text: string) => void; busy: boolean; onBack: (() => void) | null }) {
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  return (
    <>
      <header className="spec-intro">
        <h2>Open a build spec</h2>
        <p>RoboRig puts your robot together from it and shows you every line beside what it became. Where the spec doesn’t say enough, it asks.</p>
        {onBack && <button type="button" className="link" onClick={onBack}>Back to the one that’s open</button>}
      </header>
      <div className="spec-drop">
        <strong>Drop your files here</strong>
        <Pick onFiles={onFiles} busy={busy} primary>Choose files</Pick>
        <p>Text, Excel or CSV, Word, or a CAD assembly saved as STEP. If your wiring is in a file of its own, drop both together.</p>
      </div>
      <form className="spec-paste" onSubmit={(e) => {
        e.preventDefault()
        onText(text)
      }}>
        <label htmlFor="spec-text">Or paste it</label>
        <textarea ref={box} id="spec-text" rows={7} spellCheck={false} value={text} placeholder={'## Parts\nchassis     Two-wheel chassis plate\nuno         Arduino Uno R3'} onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={busy || !text.trim()}>Read it</button>
      </form>
      <details>
        <summary>How to write one</summary>
        <pre>{RULES}</pre>
        <button type="button" onClick={() => {
          setText(EXAMPLE)
          box.current!.focus()
        }}>Put an example in the box</button>
      </details>
    </>
  )
}
