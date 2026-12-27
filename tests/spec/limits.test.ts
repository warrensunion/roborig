// A spec is a file from anywhere, and it's read on the page itself, so nothing in one may hold the page up.
import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js'
import { describe, expect, it } from 'vitest'
import { LIBRARY } from '../../src/parts/library.ts'
import { readFile } from '../../src/spec/open.ts'
import { isFastener, type Piece } from '../../src/spec/pieces.ts'
import { readXlsx } from '../../src/spec/sheet.ts'
import { planFor } from '../../src/spec/spec.ts'

const planOf = (file: string, text: string) => {
  const source = readFile(file, new TextEncoder().encode(text))
  if (source.kind !== 'written') throw new Error('Not read')
  return planFor([source], LIBRARY, [], {}).plan
}
const quickly = (most: number, what: () => unknown) => {
  const start = performance.now()
  what()
  expect(performance.now() - start).toBeLessThan(most)
}

it('only takes a screw for a screw', () => {
  for (const name of ['M3x10 screw', 'Socket head cap screw', 'DIN 912 M3x10', 'ISO 4762', 'M3 hex nut', 'Washer, flat', 'M2.5 brass standoff', 'Heat-set insert M3', 'M3x8', 'screws']) expect(isFastener(name), name).toBe(true)
  for (const name of ['Bolt-on sensor bracket', 'Battery insert tray', 'M3 bracket', 'Nut trap plate', 'Spacer plate', 'Standoff board', 'Bracket', 'Hex shaft']) expect(isFastener(name), name).toBe(false)
})

describe('a spec made to be slow', () => {
  it('has long names looked at only so far', () => {
    const parts = '## Parts\nchassis   Two-wheel chassis\nuno   Arduino Uno\ndriver   TB6612FNG\n'
    quickly(2000, () => planOf('a.txt', `${parts}## Wiring\n${`${'x '.repeat(145)}-> ${'y '.repeat(145)}\n`.repeat(200)}`))
    quickly(1000, () => planOf('a.csv', `Ref,Part,Mounted on\nCH,Two-wheel chassis,\nS,HC-SR04,${'x '.repeat(5000)}`))
    quickly(1000, () => planOf('a.md', `${parts}\n| Name | Where |\n|---|---|\n| uno | ${'left '.repeat(5000)} |`))
  })
  it('can’t fill the memory with one long text in thousands of cells', () => {
    const files = {
      'xl/workbook.xml': '<workbook><sheets><sheet name="Parts" r:id="r1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/s.xml"/></Relationships>',
      'xl/sharedStrings.xml': `<sst><si><t>${'a  '.repeat(100_000)}</t></si></sst>`,
      'xl/worksheets/s.xml': `<sheetData>${`<row>${'<c t="s"><v>0</v></c>'.repeat(50)}</row>`.repeat(200)}</sheetData>`,
    }
    const zip = zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))
    quickly(2000, () => expect(() => readFile('a.xlsx', zip)).toThrow('too long'))
  })
  it('has each sheet of a workbook read once, however often it’s listed', () => {
    const files = {
      'xl/workbook.xml': `<workbook><sheets>${'<sheet name="Parts" r:id="r1"/>'.repeat(3000)}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/s.xml"/></Relationships>',
      'xl/worksheets/s.xml': `<sheetData>${'<row><c t="str"><v>a</v></c></row>'.repeat(2900)}</sheetData>`,
    }
    const zip = zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))
    quickly(1000, () => expect(readXlsx(zip)).toHaveLength(1))
  })
  it('has long gaps cut short', () => {
    const gap = ' '.repeat(580)
    const PARTS = '## Parts\nchassis   Two-wheel chassis\n'
    const many = (line: string, most: number) => `${line}\n`.repeat(Math.min(most, Math.floor(380_000 / (line.length + 1))))
    for (const line of [`a -> b${gap}c1`, `a${gap}-> b c1`, `a  b${gap}c1`, `A B${gap}c1`, `#${gap}a${gap.slice(9)}b`, `a (${gap}b`, `a 1/${gap}2`, `| a${gap}| b |`, `a,${gap}b`, `x${'\t'.repeat(580)}y`]) {
      quickly(1500, () => planOf('a.txt', `${PARTS}${many(line, 100)}`))
      quickly(1500, () => planOf('a.txt', `${PARTS}## Wiring\n${many(line, 600)}`))
      quickly(1500, () => planOf('a.txt', `${PARTS}## Where things go\n${many(line, 300)}`))
    }
    quickly(1500, () => planOf('a.csv', `Ref,Part,Mounted on\nCH,Two-wheel chassis,base\n${`a,b${gap}c1,left${gap}35${gap}mm\n`.repeat(100)}`))
  })
  it('in CAD has its parts counted before anyone tries to fit them', () => {
    const box = (id: number, x: number, y: number, size: [number, number, number]): Piece => ({ id, name: `Bracket ${id}`, called: `Bracket ${id}`, min: [x - size[0] / 2, y - size[1] / 2, 0], max: [x + size[0] / 2, y + size[1] / 2, size[2]], children: [] })
    const pieces = [box(1, 0, 0, [0.3, 0.2, 0.003]), ...Array.from({ length: 300 }, (_, i) => box(i + 2, 0.02 * (i % 15) - 0.14, 0.02 * Math.floor(i / 15) - 0.2, [0.01, 0.012, 0.02]))]
    quickly(1000, () => expect(() => planFor([{ kind: 'cad', file: 'a.step', name: 'A', pieces }], LIBRARY, [], {})).toThrow('301 parts'))
  })
})
