/** Feed physical JSONL lines to the scanner without buffering the generation. */

import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress } from 'node:zlib'

export async function readSessionLines(file: string, compressed: boolean, onLine: (line: string) => void): Promise<void> {
  async function consume(chunks: AsyncIterable<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder()
    let pending = ''
    for await (const chunk of chunks) {
      // Split only the new chunk: a very long row must not be rescanned on every read.
      const lines = decoder.decode(chunk, { stream: true }).split('\n')
      lines[0] = pending + lines[0]
      pending = lines.pop()!
      for (const line of lines) onLine(line)
    }
    pending += decoder.decode()
    if (pending.length > 0) onLine(pending)
  }

  const input = createReadStream(file)
  if (compressed) await pipeline(input, createZstdDecompress(), consume)
  else await pipeline(input, consume)
}
