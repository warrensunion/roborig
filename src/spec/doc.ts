// Reads a Word document as the text layout: its headings, lists and tables are the same things a text file has.
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { attributesOf, tags } from '../cad/import/xml.ts'
import { Problem } from '../cad/problem.ts'

const NOT_WORD = 'This isn’t a Word document RoboRig can read. Save it as .docx or plain text and try again'
const MOST_UNPACKED = 20e6

/** One line for each paragraph, and one for each row of a table. */
export function readDocx(bytes: Uint8Array): string {
  let file: Uint8Array | undefined
  try {
    file = Object.values(unzipSync(bytes, { filter: (f: { name: string; originalSize: number }) => {
      if (f.name !== 'word/document.xml') return false
      if (f.originalSize > MOST_UNPACKED) throw new Problem('That document is too big to be a build spec')
      return true
    } }))[0]
  } catch (e) {
    throw e instanceof Problem ? e : new Problem(NOT_WORD)
  }
  if (!file) throw new Problem(NOT_WORD)
  const lines: string[] = []
  let [line, style, reading, crossed, depth] = ['', '', false, false, 0]
  let cells: string[] = []
  const walk = tags(new TextDecoder().decode(file), (text) => {
    if (reading) line += crossed && text ? `~~${plain(text)}~~` : plain(text)
  })
  for (const tag of walk) {
    const name = /^\/?(?:[\w.-]+:)?([\w.-]+)/.exec(tag)?.[1]
    const [opens, closes] = [tag[0] !== '/' && !tag.endsWith('/'), tag[0] === '/']
    reading = name === 't' && opens
    if (name === 'r' && opens) crossed = false
    else if (name === 'strike' || name === 'dstrike') crossed = !/^(0|false|off|none)$/.test(attributesOf(tag).get('val') ?? '')
    else if (name === 'tab' && line) line += '\t'
    else if (name === 'br' || name === 'cr') line += depth ? ' ' : '\n'
    else if (name === 'pStyle') style = attributesOf(tag).get('val') ?? ''
    else if (name === 'p' && opens && !depth) [line, style] = ['', '']
    else if (name === 'p' && closes) {
      if (depth) line += ' '
      else {
        const size = /^title$/i.test(style) ? 1 : /^heading(\d)/i.exec(style)?.[1]
        lines.push(size && line.trim() ? `${'#'.repeat(size === 1 ? 1 : Number(size) + 1)} ${line.trim()}` : line)
      }
    } else if (name === 'tbl') depth += opens ? 1 : closes ? -1 : 0
    else if (name === 'tc' && opens && depth === 1) line = ''
    else if (name === 'tc' && closes && depth === 1) cells.push(line.replace(/[\s|]+/g, ' ').trim())
    else if (name === 'tr' && closes && depth === 1) {
      lines.push(`| ${cells.join(' | ')} |`)
      cells = []
    }
  }
  return lines.join('\n')
}

const plain = (xml: string) => xml.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', '’').replaceAll('&amp;', '&')
