// Serves dist/ the way Vercel will: applies vercel.json "headers" and the SPA "rewrites". For local verification only.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve('dist')
const cfg = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
const re = (src) => new RegExp('^' + src.replace(/\(\.\*\)/g, '.*') + '$')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' }
const port = Number(process.env.PORT ?? 4173)

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x').pathname
  let file = path.join(root, path.normalize(url))
  if (!file.startsWith(root)) { res.writeHead(403).end(); return }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html') // rewrite: /(.*) -> /index.html
  for (const h of cfg.headers) if (re(h.source).test(url)) for (const { key, value } of h.headers) res.setHeader(key, value)
  res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream')
  fs.createReadStream(file).pipe(res)
}).listen(port, () => console.log(`serving dist on http://localhost:${port}`))
