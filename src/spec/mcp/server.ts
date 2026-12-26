// Two tools for Claude Code, to turn a document someone wrote into RoboRig's own layout: node src/spec/mcp/server.ts
// They only read and answer. The person opens the finished spec in RoboRig themselves, and checks it there.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { TaskFile } from '../../core/format.ts'
import { LIBRARY } from '../../parts/library.ts'
import { MOST } from '../draft.ts'
import { forClaude, report } from '../guide.ts'
import { readLayout } from '../layout.ts'
import { settle } from '../settle.ts'

// Only protocol messages may go to stdout, so everything else goes to stderr.
for (const level of ['log', 'info', 'debug'] as const) console[level] = console.error

const folder = join(import.meta.dirname, '../../../tasks')
const tasks = readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => TaskFile.parse(JSON.parse(readFileSync(join(folder, f), 'utf8'))))
const hints = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const say = (text: string, isError = false) => ({ isError, content: [{ type: 'text' as const, text }] })

serveStdio(() => {
  const server = new McpServer({ name: 'roborig-spec', version: '0.1.0' }, {
    instructions: 'Turns a document about a robot into a build spec RoboRig can read. Start with spec_guide, write the spec as text, then use check_spec on it.',
  })
  server.registerTool('spec_guide', { description: 'How to write a build spec, with an example, the parts RoboRig has, their places and pins, and the rules for copying a spec from a document.', inputSchema: z.object({}), annotations: hints }, async () => say(forClaude(LIBRARY, tasks)))
  server.registerTool('check_spec', { description: 'Reads a build spec the way RoboRig will, and says which lines it understood, which it had to guess at, and what’s missing. Changes nothing.', inputSchema: z.object({ text: z.string().max(MOST.characters).describe('The whole spec') }), annotations: hints }, async ({ text }: { text: string }) => {
    try {
      return say(report(settle(readLayout(text), LIBRARY, tasks)))
    } catch (e) {
      return say((e as Error).message, true)
    }
  })
  return server
}, { onerror: (error) => console.error(`RoboRig: ${error.message}`) })
