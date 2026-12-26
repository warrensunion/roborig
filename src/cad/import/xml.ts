// Reads XML just well enough for the zipped files people drop in.

/** The tags in an XML file, without its remarks, and the words after each if they're wanted. It goes straight through once, so no file can make it slow. */
export function* tags(xml: string, words?: (text: string) => void): Generator<string> {
  for (let at = xml.indexOf('<'); at >= 0; at = xml.indexOf('<', at)) {
    const skip = xml.startsWith('<!--', at) ? '-->' : xml.startsWith('<![CDATA[', at) ? ']]>' : null
    let end = skip ? xml.indexOf(skip, at + 4) : at + 1
    while (!skip && end < xml.length && xml[end] !== '>') {
      // A name in quotes may have a > in it.
      if (xml[end] === '"' || xml[end] === "'") end = xml.indexOf(xml[end]!, end + 1)
      if (end < 0) break
      end++
    }
    if (end < 0) return
    if (!skip) yield xml.slice(at + 1, end)
    at = end + (skip?.length ?? 1)
    words?.(xml.slice(at, Math.max(at, xml.indexOf('<', at))))
  }
}

export function attributesOf(tag: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const [, prefix, name, a, b] of tag.matchAll(/(?<![\w.:-])([\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (!prefix || !out.has(name!)) out.set(name!, a ?? b ?? '')
  return out
}
