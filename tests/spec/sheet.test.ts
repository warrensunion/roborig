import { readFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js'
import { describe, expect, it } from 'vitest'
import { LIBRARY } from '../../src/parts/library.ts'
import { draftFrom, readCsv, readXlsx, textOf } from '../../src/spec/sheet.ts'
import { settle } from '../../src/spec/settle.ts'
import { ORIGINAL, shape } from './words.ts'

const PARTS = `Ref,Part,Qty,Mounted on
CH1,Two-wheel chassis plate,1,
M1,"TT gear motor, 1:48",1,"CH1, motor left"
M2,"TT gear motor, 1:48",1,"CH1, motor right"
U1,Arduino Uno R3,1,"CH1, deck, 35 mm back"
U2,TB6612FNG,1,"CH1, deck, 35 mm forward, turned 180"
BT1,2 x 18650,1,"CH1, underside, 5 mm back"
`
const WIRES = `From,To,Colour
BT1.+,U1.VIN,red
BT1.-,U1.GND,black
U1.D5,U2.PWMA,yellow
U2.AO1,M1.+,
U2.BO1,M2.+,
`
/** A workbook as Excel lays one out: words in one list, and cells pointing into it. */
function workbook(sheets: Record<string, string[][]>): Uint8Array {
  const words: string[] = []
  const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const cell = (v: string, r: number, c: number) => {
    const at = `${String.fromCharCode(65 + c)}${r + 1}`
    if (!v) return ''
    if (/^\d+$/.test(v)) return `<c r="${at}"><v>${v}</v></c>`
    return `<c r="${at}" t="s" s="1"><v>${words.push(v) - 1}</v></c>`
  }
  const names = Object.keys(sheets)
  const files: Record<string, Uint8Array> = {}
  names.forEach((n, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<?xml version="1.0"?><worksheet xmlns="x"><dimension ref="A1:C9"/><sheetData>${sheets[n]!.map((row, r) => (row.some(Boolean) ? `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join('')}</row>` : '')).join('')}</sheetData></worksheet>`)))
  files['xl/workbook.xml'] = strToU8(`<workbook xmlns:r="y"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="z" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  files['xl/sharedStrings.xml'] = strToU8(`<sst>${words.map((w, i) => (i % 2 ? `<si><t xml:space="preserve">${xml(w)}</t></si>` : `<si><r><t>${xml(w.slice(0, 1))}</t></r><r><rPr/><t>${xml(w.slice(1))}</t></r></si>`)).join('')}</sst>`)
  return zipSync(files)
}

describe('CSV', () => {
  it('keeps commas, quotes and new lines inside a quoted cell', () => {
    expect(readCsv('a,"b, ""c""\nd",e\r\n1,,3')).toEqual([['a', 'b, "c"\nd', 'e'], ['1', '', '3']])
  })
  it('takes semicolons and tabs, which other countries’ Excel writes', () => {
    expect(readCsv('Ref;Part\nM1;"TT gear motor, 1:48"')).toEqual([['Ref', 'Part'], ['M1', 'TT gear motor, 1:48']])
    expect(readCsv('Ref\tPart\nM1\tTT')).toEqual([['Ref', 'Part'], ['M1', 'TT']])
  })
  it('reads the ways a text file can be saved', () => {
    expect(textOf(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe('a')
    expect(textOf(new Uint8Array([0xff, 0xfe, 0x61, 0, 0x62, 0]))).toBe('ab')
    // A degree sign from an older Windows program.
    expect(textOf(new Uint8Array([0x39, 0x30, 0xb0]))).toBe('90°')
    expect(() => textOf(new Uint8Array([0x61, 0, 0, 0, 5, 6]))).toThrow('text')
  })
})

it('leaves out a row that’s crossed out in Excel', () => {
  const cell = (at: string, text: string, style: number) => `<c r="${at}" t="str" s="${style}"><v>${text}</v></c>`
  const files = {
    'xl/workbook.xml': '<workbook><sheets><sheet name="Parts" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/s.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet><fonts count="3"><font><sz val="11"/></font><font><strike/></font><font><strike val="0"/></font></fonts><cellStyleXfs><xf fontId="1"/></cellStyleXfs><cellXfs><xf fontId="0"/><xf fontId="1"/><xf fontId="2"/></cellXfs></styleSheet>',
    'xl/worksheets/s.xml': `<sheetData><row>${cell('A1', 'Ref', 0)}${cell('B1', 'Part', 0)}</row><row>${cell('A2', 'S1', 1)}${cell('B2', 'HC-SR04', 1)}</row><row>${cell('A3', 'U1', 2)}${cell('B3', 'Arduino Uno', 2)}</row></sheetData>`,
  }
  const { rows } = draftFrom(null, readXlsx(zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))))
  expect(rows.map((r) => [r.kind, r.text])).toEqual([['lost', 'S1 | HC-SR04'], ['part', 'U1 | Arduino Uno']])
})

it('leaves out words that are crossed out inside a cell', () => {
  const files = {
    'xl/workbook.xml': '<workbook><sheets><sheet name="Parts" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/s.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Ref</t></si><si><t>Part</t></si><si><t>U1</t></si><si><r><rPr><strike/></rPr><t xml:space="preserve">Arduino Nano </t></r><r><rPr><b/></rPr><t>Arduino Uno</t></r></si><si><t>S1</t></si><si><r><rPr><strike/></rPr><t>HC-SR04</t></r></si></sst>',
    'xl/worksheets/s.xml': `<sheetData>${[[0, 1], [2, 3], [4, 5]].map((row) => `<row>${row.map((n) => `<c t="s"><v>${n}</v></c>`).join('')}</row>`).join('')}</sheetData>`,
  }
  const { rows } = draftFrom(null, readXlsx(zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))))
  expect(rows.map((r) => [r.kind, r.kind === 'part' ? r.says : r.kind === 'lost' ? r.why : ''])).toEqual([['part', 'Arduino Uno'], ['lost', 'It’s crossed out.']])
  // Some programs keep the words in the cell itself.
  const words = [...files['xl/sharedStrings.xml'].matchAll(/<si>(.*?)<\/si>/g)].map((m) => m[1]!)
  const inline = { ...files, 'xl/sharedStrings.xml': '<sst/>', 'xl/worksheets/s.xml': files['xl/worksheets/s.xml'].replace(/<c t="s"><v>(\d)<\/v><\/c>/g, (_, n) => `<c t="inlineStr"><is>${words[Number(n)]}</is></c>`) }
  expect(draftFrom(null, readXlsx(zipSync(Object.fromEntries(Object.entries(inline).map(([name, xml]) => [name, strToU8(xml)]))))).rows.map((r) => r.kind)).toEqual(['part', 'lost'])
})

describe('a workbook saved by Excel itself', () => {
  it('comes in with every part, place and wire', () => {
    const plan = settle(draftFrom(null, readXlsx(new Uint8Array(readFileSync('tests/spec/wall-stopper.xlsx')))), LIBRARY, [])
    expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.at, f.text, f.note])).toEqual([])
    expect(plan.gaps).toEqual([])
    expect(shape(plan.robot)).toEqual(shape(ORIGINAL))
  })
})

describe('spreadsheets', () => {
  const check = (draft: ReturnType<typeof draftFrom>) => {
    const plan = settle(draft, LIBRARY, [])
    expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.at, f.text, f.note])).toEqual([])
    expect(Object.fromEntries(Object.entries(plan.robot.parts).map(([id, p]) => [id, p.part]))).toEqual({ ch1: 'chassis-2wd', m1: 'tt-motor', m2: 'tt-motor', u1: 'uno-r3', u2: 'tb6612fng', bt1: 'battery-2s-18650' })
    expect(plan.robot.wires).toHaveLength(5)
    expect(plan.robot.wires[2]).toEqual({ from: 'u1.D5', to: 'u2.PWMA', color: '#e3c23f' })
    expect(plan.robot.mounts.find((m) => m.port === 'u2.base')).toMatchObject({ to: 'ch1.deck', offset: [0.035, 0], turn: 180 })
  }
  it('reads parts and wires from one sheet', () => check(draftFrom(null, [{ name: null, rows: readCsv(`${PARTS}\n${WIRES}`) }])))
  it('reads them from two files', () => check(draftFrom(null, [{ name: 'parts', rows: readCsv(PARTS) }, { name: 'wiring', rows: readCsv(WIRES) }])))
  it('reads an Excel workbook', () => {
    const sheets = readXlsx(workbook({ Parts: readCsv(PARTS), 'Wires & pins': [['My robot’s wires'], [], ...readCsv(WIRES)] }))
    expect(sheets.map((s) => s.name)).toEqual(['Parts', 'Wires & pins'])
    check(draftFrom(null, sheets))
    expect(draftFrom(null, sheets).rows.at(-1)).toMatchObject({ at: 'Wires & pins, row 8', text: 'U2.BO1 | M2.+' })
  })
  it('takes the robot’s name from the top', () => {
    expect(draftFrom(null, [{ name: null, rows: readCsv(`My robot,,\n\n${PARTS}`) }]).name).toBe('My robot')
    expect(draftFrom(null, [{ name: null, rows: readCsv(`Name,My robot\n\n${PARTS}`) }]).name).toBe('My robot')
  })
  it('makes several parts of a quantity or a list of names', () => {
    const plan = settle(draftFrom(null, [{ name: null, rows: readCsv('Designator,Description,Quantity\nCH1,2WD chassis,1\n"M1, M2",TT motor,2\nW1-W2,63 mm wheel,2\n') }]), LIBRARY, [])
    expect(plan.findings.map((f) => f.instances)).toEqual([['ch1'], ['m1'], ['m2'], ['w1'], ['w2']])
  })
  it('says which sheet it couldn’t use', () => {
    const draft = draftFrom(null, [{ name: 'Parts', rows: readCsv(PARTS) }, { name: 'Costs', rows: [['Shop', 'Price'], ['A', '3'], ['B', '4']] }])
    expect(draft.rows.filter((r) => r.kind === 'lost').map((r) => [r.at, r.text])).toEqual([['Costs', '3 rows, starting “Shop | Price”']])
  })
  it('turns down what isn’t a workbook, or is far too big once unpacked', () => {
    expect(() => readXlsx(strToU8('hello'))).toThrow('Excel')
    expect(() => readXlsx(zipSync({ 'word/document.xml': strToU8('<a/>') }))).toThrow('Excel')
    expect(() => readXlsx(zipSync({ 'xl/workbook.xml': new Uint8Array(40_000_000) }))).toThrow('too big')
  })
})
