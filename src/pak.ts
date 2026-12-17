/**
 * Read-only reader for Unreal Engine .pak files (version 11, unencrypted, uncompressed).
 * Only the index and the requested entries are read, so a 38 GB pak opens in well under a second.
 */
import fs from 'node:fs'

const PAK_MAGIC = 0x5a6f12e1
const FOOTER_SIZE = 221 // guid 16 + encrypted 1 + magic 4 + version 4 + offset 8 + size 8 + hash 20 + 5×32 compression names
/** Serialized FPakEntry header that precedes each uncompressed file's data. */
const ENTRY_HEADER_SIZE = 53

interface PakEntry {
  offset: number
  size: number
}

export class PakReader {
  readonly path: string
  private fd: number
  private entries = new Map<string, PakEntry>()

  constructor(path: string) {
    this.path = path
    this.fd = fs.openSync(path, 'r')
    const fileSize = fs.fstatSync(this.fd).size
    const footer = this.readAt(fileSize - FOOTER_SIZE, FOOTER_SIZE)

    const magic = footer.readUInt32LE(17)
    const version = footer.readUInt32LE(21)
    if (magic !== PAK_MAGIC) throw new Error(`${path}: no es un .pak de Unreal (magic ${magic.toString(16)})`)
    if (version !== 11) throw new Error(`${path}: versión de pak ${version} no soportada (se esperaba 11)`)
    if (footer[16] !== 0) throw new Error(`${path}: el índice del pak está cifrado; no se puede leer`)
    const compression = footer.subarray(61).toString('latin1').replace(/\0/g, '')
    if (compression) throw new Error(`${path}: el pak usa compresión (${compression}); no soportado`)

    const indexOffset = Number(footer.readBigUInt64LE(25))
    const indexSize = Number(footer.readBigUInt64LE(33))
    this.parseIndex(this.readAt(indexOffset, indexSize))
  }

  private readAt(pos: number, len: number): Buffer {
    const buf = Buffer.alloc(len)
    fs.readSync(this.fd, buf, 0, len, pos)
    return buf
  }

  private parseIndex(index: Buffer) {
    const r = new BufReader(index)
    const mountPoint = r.fstring()
    r.i32() // NumEntries
    r.skip(8) // PathHashSeed
    if (r.u32()) r.skip(8 + 8 + 20) // path hash index
    if (!r.u32()) throw new Error('El pak no tiene Full Directory Index')
    const fdiOffset = r.i64()
    const fdiSize = r.i64()
    r.skip(20)
    const encodedSize = r.i32()
    const encoded = r.bytes(encodedSize)

    const dir = new BufReader(this.readAt(fdiOffset, fdiSize))
    const dirCount = dir.i32()
    const root = mountPoint.replace(/^(\.\.\/)+/, '')
    for (let d = 0; d < dirCount; d++) {
      const dirName = dir.fstring()
      const fileCount = dir.i32()
      for (let f = 0; f < fileCount; f++) {
        const fileName = dir.fstring()
        const entryOffset = dir.i32()
        this.entries.set((root + dirName + fileName).replace(/^\//, ''), decodeEntry(encoded, entryOffset))
      }
    }
  }

  /** All file paths, e.g. `Anvil/Content/Textures/UI/Items/IconAnimalBoneSmall.uasset`. */
  list(): string[] {
    return [...this.entries.keys()]
  }

  has(path: string): boolean {
    return this.entries.has(path)
  }

  read(path: string): Buffer {
    const e = this.entries.get(path)
    if (!e) throw new Error(`No existe en el pak: ${path}`)
    return this.readAt(e.offset + ENTRY_HEADER_SIZE, e.size)
  }

  close() {
    fs.closeSync(this.fd)
  }
}

/** Decodes a bit-packed FPakEntry from the encoded entries blob. */
function decodeEntry(buf: Buffer, pos: number): PakEntry {
  const bits = buf.readUInt32LE(pos)
  pos += 4
  const compressionMethod = (bits >>> 23) & 0x3f
  const encrypted = (bits >>> 22) & 1
  if (compressionMethod || encrypted) throw new Error('Entrada comprimida o cifrada: no soportado')
  const read = (is32: number) => {
    const v = is32 ? buf.readUInt32LE(pos) : Number(buf.readBigUInt64LE(pos))
    pos += is32 ? 4 : 8
    return v
  }
  const offset = read(bits & (1 << 31))
  const size = read(bits & (1 << 30))
  return { offset, size }
}

/** Little-endian cursor over a Buffer with Unreal's serialization primitives. */
export class BufReader {
  readonly buf: Buffer
  pos: number

  constructor(buf: Buffer, pos = 0) {
    this.buf = buf
    this.pos = pos
  }

  get remaining() {
    return this.buf.length - this.pos
  }
  skip(n: number) {
    this.pos += n
  }
  u8() {
    return this.buf[this.pos++]
  }
  u16() {
    const v = this.buf.readUInt16LE(this.pos)
    this.pos += 2
    return v
  }
  i32() {
    const v = this.buf.readInt32LE(this.pos)
    this.pos += 4
    return v
  }
  u32() {
    const v = this.buf.readUInt32LE(this.pos)
    this.pos += 4
    return v
  }
  i64() {
    const v = Number(this.buf.readBigInt64LE(this.pos))
    this.pos += 8
    return v
  }
  f32() {
    const v = this.buf.readFloatLE(this.pos)
    this.pos += 4
    return v
  }
  bytes(n: number) {
    const v = this.buf.subarray(this.pos, this.pos + n)
    this.pos += n
    return v
  }
  /** FString: int32 length (negative = UTF-16), null-terminated. */
  fstring(): string {
    const n = this.i32()
    if (n === 0) return ''
    if (n > 0) {
      if (n > this.remaining) throw new Error(`FString inválido (len ${n}) en ${this.pos - 4}`)
      return this.bytes(n).toString('latin1').replace(/\0$/, '')
    }
    if (-n * 2 > this.remaining) throw new Error(`FString inválido (len ${n}) en ${this.pos - 4}`)
    return this.bytes(-n * 2).toString('utf16le').replace(/\0$/, '')
  }
}
