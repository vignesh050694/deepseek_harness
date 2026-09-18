const { readFileSync } = require('node:fs')
const { zstdDecompressSync } = require('node:zlib')
const buf = readFileSync(process.argv[2])
const MAGIC = Buffer.from([0x28,0xb5,0x2f,0xfd])
const starts = []
for (let i = 0; i + 4 <= buf.length; i++) if (buf.compare(MAGIC,0,4,i,i+4) === 0) starts.push(i)
let out = ''
for (let k = 0; k < starts.length; k++) {
  try { out += zstdDecompressSync(buf.subarray(starts[k], starts[k+1] ?? buf.length)).toString('utf8') } catch {}
}
const lines = out.split('\n').filter(Boolean)
console.log('frames', starts.length, 'lines', lines.length)
const kinds = new Map()
const objs = []
for (const l of lines) { try { const o = JSON.parse(l); objs.push(o); const k = o.type ?? o.kind ?? 'other'; kinds.set(k,(kinds.get(k)??0)+1) } catch {} }
console.log([...kinds].map(([k,v])=>`${k}:${v}`).join(' '))
require('node:fs').writeFileSync(process.argv[3], objs.map(o=>JSON.stringify(o)).join('\n'))
