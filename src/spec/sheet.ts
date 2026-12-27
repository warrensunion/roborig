// Reads spreadsheets: CSV files, and Excel workbooks, which are zips of XML. Only what's in the cells is read. Formulas give
// the answer they had when the file was saved, and nothing in them runs.
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { attributesOf, tags } from '../cad/import/xml.ts'
import { Problem } from '../cad/problem.ts'
import { draftOf, MOST, type Draft, type NewRow } from './draft.ts'
import { rowsFrom, sectionOf, type Section } from './table.ts'

export interface Sheet { name: string | null; rows: string[][] }

const NOT_EXCEL = 'This isn’t an Excel workbook RoboRig can read. Save it as .xlsx or .csv and try again'
const MOST_UNPACKED = 30e6
const MOST_COLUMNS = 60
/** A sheet can have rows past the end of a real one, so these are dropped. */
const MOST_ROWS = MOST.rows * 2

/** Words from a file, however it was saved. */
export function textOf(bytes: Uint8Array): string {
  const [a, b] = bytes
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  if (bytes.subarray(0, 4000).includes(0)) throw new Problem('That file isn’t text')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function readCsv(text: string): string[][] {
  if (text.length > MOST.characters) throw new Problem('That’s too long to be a build spec')
  const [first = ''] = text.replace(/"[^"]*"/g, '').split(/[\r\n]+/).filter((l) => /[,;\t]/.test(l))
  const [split] = [',', ';', '\t'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]!
  const rows: string[][] = [['']]
  let quoted = false
  const add = (s: string) => {
    const row = rows.at(-1)!
    row[row.length - 1] += s
  }
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') add(c)
      else if (text[i + 1] === '"') add(text[i++]!)
      else quoted = false
    } else if (c === '"' && !rows.at(-1)!.at(-1)) quoted = true
    else if (c === split) rows.at(-1)!.push('')
    else if (c === '\n') rows.push([''])
    else if (c !== '\r') add(c)
  }
  if (rows.at(-1)!.length === 1 && !rows.at(-1)![0]) rows.pop()
  return rows
}

const plain = (xml: string) => xml.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,4}));/gi, (all, d: string, x: string, name: string) => {
  const code = d ? Number(d) : x ? Number.parseInt(x, 16) : 0
  return code ? (code <= 0x10ffff ? String.fromCodePoint(code) : '') : { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’' }[name] ?? all
})
/** A tag's name without where it comes from: "x:row" is "row". */
const nameOf = (tag: string) => /^\/?(?:[\w.-]+:)?([\w.-]+)/.exec(tag)?.[1] ?? ''

const isOn = (tag: string) => !/^(0|false)$/.test(attributesOf(tag).get('val') ?? '')

/** Every piece of text in the workbook's shared list. */
function wordList(xml: string): string[] {
  const out: string[] = []
  let [inText, sounds, crossed] = [false, false, false]
  const walk = tags(xml, (text) => {
    if (inText && !sounds && out.length && text) out[out.length - 1] += crossed ? `~~${plain(text)}~~` : plain(text)
  })
  for (const tag of walk) {
    const name = nameOf(tag)
    const opens = tag[0] !== '/' && !tag.endsWith('/')
    if (name === 'si' && tag[0] !== '/') out.push('')
    if (name === 'r') crossed = false
    else if (name === 'strike') crossed = isOn(tag)
    // How to say a word, which Japanese workbooks keep beside it.
    if (name === 'rPh') sounds = opens
    inText = name === 't' && opens
  }
  return out
}

/** The styles that cross out what's in a cell, by number. */
function crossedIn(xml: string): Set<string> {
  const fonts: boolean[] = []
  const out = new Set<string>()
  let [inFonts, inStyles, n] = [false, false, 0]
  for (const tag of tags(xml)) {
    const name = nameOf(tag)
    const opens = tag[0] !== '/' && !tag.endsWith('/')
    if (name === 'fonts') inFonts = opens
    else if (name === 'cellXfs') inStyles = opens
    else if (inFonts && name === 'font' && tag[0] !== '/') fonts.push(false)
    else if (inFonts && name === 'strike') fonts[fonts.length - 1] = isOn(tag)
    else if (inStyles && name === 'xf' && tag[0] !== '/') {
      if (fonts[Number(attributesOf(tag).get('fontId'))]) out.add(String(n))
      n++
    }
  }
  return out
}

/** `left` is how many more characters there's room for in the whole workbook. */
function cellsIn(xml: string, words: readonly string[], crossed: ReadonlySet<string>, left: { characters: number }): string[][] {
  const rows: string[][] = []
  let [row, column, kind, style, reading, struck, value] = [-1, -1, '', '', false, false, '']
  const walk = tags(xml, (text) => {
    if (reading && text) value += struck ? `~~${text}~~` : text
  })
  for (const tag of walk) {
    const name = nameOf(tag)
    const opens = tag[0] !== '/' && !tag.endsWith('/')
    if (name === 'row' && tag[0] !== '/') {
      const at = Number(attributesOf(tag).get('r'))
      row = at > row ? at - 1 : row + 1
      column = -1
      if (row >= MOST_ROWS) break
    } else if (name === 'c' && tag[0] !== '/') {
      const is = attributesOf(tag)
      const letters = /^[A-Z]{1,3}/.exec(is.get('r') ?? '')?.[0]
      column = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : column + 1
      kind = is.get('t') ?? 'n'
      style = is.get('s') ?? '0'
      struck = false
      value = ''
    } else if (name === 'c' && row >= 0 && column >= 0 && column < MOST_COLUMNS) {
      const text = kind === 's' ? words[Number(value)] ?? '' : kind === 'e' ? '' : kind === 'b' ? (value === '1' ? 'yes' : 'no') : plain(value)
      // One long text can be in thousands of cells.
      if ((left.characters -= text.length) < 0) throw new Problem('That’s too long to be a build spec')
      while (rows.length <= row) rows.push([])
      while (rows[row]!.length < column) rows[row]!.push('')
      const said = text.replace(/\s+/g, ' ').trim()
      rows[row]![column] = said && crossed.has(style) ? `~~${said}~~` : said
    }
    if (name === 'r') struck = false
    else if (name === 'strike') struck = isOn(tag)
    reading = (name === 'v' || name === 't') && opens
  }
  return rows
}

export function readXlsx(bytes: Uint8Array): Sheet[] {
  let unpacked = 0
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, { filter: (f: { name: string; originalSize: number }) => {
      if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/i.test(f.name)) return false
      if ((unpacked += f.originalSize) > MOST_UNPACKED) throw new Problem('That workbook is too big to be a build spec')
      return true
    } })
  } catch (e) {
    throw e instanceof Problem ? e : new Problem(NOT_EXCEL)
  }
  const byName = new Map(Object.entries(files).map(([name, data]) => [name.toLowerCase(), data]))
  const text = (name: string) => (byName.has(name.toLowerCase()) ? new TextDecoder().decode(byName.get(name.toLowerCase())) : null)
  const book = text('xl/workbook.xml')
  if (book === null) throw new Problem(NOT_EXCEL)
  const targets = new Map([...tags(text('xl/_rels/workbook.xml.rels') ?? '')].filter((t) => nameOf(t) === 'Relationship' && t[0] !== '/').map(attributesOf).map((r) => [r.get('Id'), r.get('Target') ?? '']))
  const words = wordList(text('xl/sharedStrings.xml') ?? '')
  const crossed = crossedIn(text('xl/styles.xml') ?? '')
  const left = { characters: MOST.characters }
  const out: Sheet[] = []
  /** Every sheet has a file of its own, so one that's listed again isn't another sheet. */
  const read = new Set<string>()
  for (const tag of tags(book)) {
    if (nameOf(tag) !== 'sheet' || tag[0] === '/') continue
    const is = attributesOf(tag)
    // Something hidden is left out, because nobody checking the sheet would see it.
    if ((is.get('state') ?? 'visible') !== 'visible') continue
    // The link to a sheet's file is "r:id", which is the only id left once "sheetId" is out of the way.
    const target = (targets.get(is.get('id')) ?? '').replace(/^\/?(xl\/)?/, 'xl/')
    if (read.has(target.toLowerCase())) continue
    read.add(target.toLowerCase())
    const xml = text(target)
    if (xml !== null) out.push({ name: plain(is.get('name') ?? '') || null, rows: cellsIn(xml, words, crossed, left) })
  }
  if (!out.length) throw new Problem(NOT_EXCEL)
  return out
}

/** One draft from all the sheets. `name` is what to call the robot if none of them say. */
export function draftFrom(name: string | null, sheets: readonly Sheet[]): Draft {
  const rows: NewRow[] = []
  let called: string | null = null
  for (const [i, sheet] of sheets.entries()) {
    const at = (row: number) => (sheet.name ? `${sheet.name}, row ${row + 1}` : `row ${row + 1}`)
    const section: Section | null = sheet.name ? sectionOf(sheet.name) : null
    let from = sheet.rows.findIndex((r) => r.some((c) => c.trim()))
    if (from < 0) continue
    const top = sheet.rows[from]!.map((c) => c.trim()).filter(Boolean)
    const title = top.length === 1 && !sectionOf(top[0]!) ? top[0]! : top.length === 2 && /^(name|robot|project|title)\W*$/i.test(top[0]!) && !/^(part|type|ref)/i.test(top[1]!) ? top[1]! : null
    if (title !== null) {
      if (i === 0) called = title
      from++
    }
    const found = rowsFrom(sheet.rows.slice(from), section, (row) => at(row + from))
    const used = found.filter((r) => r.kind !== 'lost')
    // A sheet about something else altogether, such as what things cost, is one thing to mention and not fifty.
    if (!used.length && found.length > 1) rows.push({ kind: 'lost', at: sheet.name ?? `row ${from + 1}`, text: `${found.length} rows, starting “${found[0]!.text}”`, why: null })
    else rows.push(...found)
  }
  return draftOf(called ?? name, rows, null)
}
