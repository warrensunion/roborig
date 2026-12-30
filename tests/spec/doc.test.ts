import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js'
import { McpClient } from '../../src/ai/mcp/client.ts'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readDocx } from '../../src/spec/doc.ts'
import { EXAMPLE } from '../../src/spec/guide.ts'
import { readLayout } from '../../src/spec/layout.ts'
import { settle } from '../../src/spec/settle.ts'
import { ORIGINAL, shape, WALL_STOPPER } from './words.ts'

const STOP = TaskFile.parse(JSON.parse(readFileSync('tasks/stop-before-wall.json', 'utf8')))
const word = (body: string) => zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`) })

describe('a document saved by Word itself', () => {
  it('comes in with every part, place and wire', () => {
    const plan = settle(readLayout(readDocx(new Uint8Array(readFileSync('tests/spec/wall-stopper.docx')))), LIBRARY, [STOP])
    expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.at, f.text, f.note])).toEqual([])
    expect(plan.gaps).toEqual([])
    expect(shape(plan.robot)).toEqual(shape(ORIGINAL))
    expect([plan.robot.name, plan.task?.id]).toEqual(['My wall stopper', STOP.id])
  })
  it('keeps what Word’s own corrections do to a minus and an arrow', () => {
    const { rows } = readLayout('## Wiring\nbattery – → uno GND\nbattery + → uno VIN\nuno D5 – driver PWMA')
    expect(rows.map((r) => r.kind === 'wire' && [r.from, r.to])).toEqual([['battery –', 'uno GND'], ['battery +', 'uno VIN'], ['uno D5', 'driver PWMA']])
  })
  it('leaves out words that were deleted with changes tracked', () => {
    expect(readDocx(word('<w:p><w:r><w:t>uno: </w:t></w:r><w:del><w:r><w:delText>Mega</w:delText></w:r></w:del><w:ins><w:r><w:t>Arduino &amp; Uno</w:t></w:r></w:ins></w:p>'))).toBe('uno: Arduino & Uno')
  })
  it('leaves out words that are crossed out, and says so', () => {
    const run = (text: string, how = '') => `<w:r><w:rPr>${how}</w:rPr><w:t>${text}</w:t></w:r>`
    const text = readDocx(word(`<w:p>${run('sensor: ', '<w:strike/>')}${run('HC-SR04', '<w:strike w:val="1"/>')}</w:p><w:p>${run('uno: ')}${run('Nano', '<w:dstrike/>')}${run(' Uno', '<w:strike w:val="0"/>')}</w:p>`))
    expect(text).toBe('~~sensor: ~~~~HC-SR04~~\nuno: ~~Nano~~ Uno')
    expect(readLayout(`## Parts\n${text}`).rows.map((r) => [r.kind, r.kind === 'part' ? r.says : r.text])).toEqual([['lost', 'sensor: HC-SR04'], ['part', 'Uno']])
  })
  it('turns down what isn’t one, or is far too big once unpacked', () => {
    expect(() => readDocx(strToU8('hello'))).toThrow('Word')
    expect(() => readDocx(zipSync({ 'xl/workbook.xml': strToU8('<a/>') }))).toThrow('Word')
    expect(() => readDocx(zipSync({ 'word/document.xml': new Uint8Array(30_000_000) }))).toThrow('too big')
  })
})

it('the example in the guide is read without a question', () => {
  const plan = settle(readLayout(EXAMPLE), LIBRARY, [STOP])
  expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.text, f.note])).toEqual([])
  expect(plan.robot.mounts).toHaveLength(9)
})

describe('the tools for Claude Code', () => {
  let client: McpClient
  beforeAll(async () => {
    client = await McpClient.start('node', [join(import.meta.dirname, '../../src/spec/mcp/server.ts')], {})
  })
  afterAll(() => client.close())
  const text = async (name: string, input: unknown) => {
    const reply = await client.call(name, input)
    return { failed: reply.isError ?? false, text: reply.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') }
  }
  it('explain the layout and name every part', async () => {
    expect((await client.tools()).map((t) => t.name)).toEqual(['spec_guide', 'check_spec'])
    const guide = await text('spec_guide', {})
    for (const part of LIBRARY.values()) expect(guide.text).toContain(part.name)
    expect(guide.text).toContain('Never pick a part, a pin or a distance yourself')
  })
  it('say what a spec is missing, in words', async () => {
    expect((await text('check_spec', { text: WALL_STOPPER })).text).toMatch(/10 parts placed and 20 wires.*0 to check, 0 need an answer/)
    const odd = await text('check_spec', { text: WALL_STOPPER.replace('TB6612FNG', 'L293D').replace('uno D9          driver STBY\n', '') })
    expect(odd).toMatchObject({ failed: false })
    expect(odd.text).toMatch(/line 12 \(needs an answer\): driver +L293D/)
    expect(await text('check_spec', { text: 'x'.repeat(500_000) }).then((r) => r.failed, () => true)).toBe(true)
  })
  it('never print anything but protocol messages', () => expect(client.noise).toEqual([]))
  it('are what .mcp.json starts', () => expect(JSON.parse(readFileSync('.mcp.json', 'utf8')).mcpServers['roborig-spec'].args[0]).toMatch(/src\/spec\/mcp\/server\.ts$/))
})
