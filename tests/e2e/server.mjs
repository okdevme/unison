// Static server for e2e fixtures with HTTP range support (needed for media seeking).
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures')
const types = { '.html': 'text/html', '.webm': 'video/webm', '.vtt': 'text/vtt' }
const port = Number(process.env.PORT ?? 4517)

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const file = path.join(root, url.pathname === '/'
    ? 'video.html'
    : path.normalize(url.pathname))
  if (!file.startsWith(root))
    return res.writeHead(403).end()
  let stat
  try {
    stat = statSync(file)
  }
  catch {
    return res.writeHead(404).end()
  }
  const type = types[path.extname(file)] ?? 'application/octet-stream'
  // ?cors=1: other origins may read the file.
  if (url.searchParams.has('cors')) {
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (req.method === 'OPTIONS') {
      return res.writeHead(204, {
        'Access-Control-Allow-Headers': 'Range',
        'Access-Control-Allow-Methods': 'GET',
      }).end()
    }
  }
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/)
  // ?slow=1 simulates a bad connection: delayed seeks and a throttled stream.
  const slow = url.searchParams.has('slow')
  if (range) {
    const start = range[1]
      ? Number(range[1])
      : 0
    const end = range[2]
      ? Number(range[2])
      : stat.size - 1
    const send = () => {
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Cache-Control': 'no-store',
      })
      const stream = createReadStream(file, { start, end, highWaterMark: 4096 })
      if (!slow)
        return stream.pipe(res)
      stream.on('data', (chunk) => {
        stream.pause()
        res.write(chunk)
        setTimeout(() => stream.resume(), 250)
      })
      stream.on('end', () => res.end())
    }
    return slow && start > 0
      ? setTimeout(send, 2500)
      : send()
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' })
  createReadStream(file).pipe(res)
}).listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`fixtures on http://localhost:${port}`)
})
