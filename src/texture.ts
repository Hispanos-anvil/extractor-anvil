/**
 * Decodes the pixels of a cooked Texture2D (formats used by the game's UI icons:
 * B8G8R8A8, DXT1, DXT5, G8). Returns the largest mip whose data is available.
 */

export interface Image {
  width: number
  height: number
  rgba: Buffer
}

const BLOCK_BYTES: Record<string, number> = { PF_DXT1: 8, PF_DXT5: 16 }

function mipSize(format: string, w: number, h: number): number {
  if (format === 'PF_B8G8R8A8') return w * h * 4
  if (format === 'PF_G8') return w * h
  const block = BLOCK_BYTES[format]
  if (block) return Math.ceil(w / 4) * Math.ceil(h / 4) * block
  throw new Error(`Formato de textura no soportado: ${format}`)
}

/**
 * `uexp` is the texture's .uexp; `ubulk` its optional .ubulk (mips stored outside the export).
 * The platform data is located by its pixel-format FString, which is preceded by SizeX/SizeY/PackedData.
 */
export function decodeTexture(uexp: Buffer, ubulk: Buffer | null): Image {
  const pfPos = uexp.indexOf('PF_')
  if (pfPos < 16) throw new Error('No se encontró el formato de píxel en la textura')
  const format = uexp.toString('latin1', pfPos, uexp.indexOf(0, pfPos))
  if (uexp.readInt32LE(pfPos - 4) !== format.length + 1) throw new Error('Cabecera de textura inesperada')
  const packed = uexp.readUInt32LE(pfPos - 8)
  if (packed & 0x40000000) throw new Error('Textura con datos opcionales: no soportado')

  let pos = pfPos + format.length + 1
  pos += 4 // FirstMipToSerialize
  const mipCount = uexp.readInt32LE(pos)
  pos += 4

  const width = uexp.readInt32LE(pfPos - 16)
  const height = uexp.readInt32LE(pfPos - 12)
  let ubulkOffset = 0
  for (let m = 0; m < mipCount; m++) {
    const w = Math.max(1, width >> m)
    const h = Math.max(1, height >> m)
    const size = mipSize(format, w, h)
    pos += 4 // bulk data resource index
    // Inline pixel data is followed by the mip's SizeX, SizeY, SizeZ=1.
    if (hasDims(uexp, pos + size, w, h)) return { width: w, height: h, rgba: toRgba(format, w, h, uexp.subarray(pos, pos + size)) }
    if (!hasDims(uexp, pos, w, h)) throw new Error(`Mip ${m} de la textura con formato inesperado`)
    // Not inline: the data lives in .ubulk, stored in mip order.
    if (ubulk && ubulkOffset + size <= ubulk.length)
      return { width: w, height: h, rgba: toRgba(format, w, h, ubulk.subarray(ubulkOffset, ubulkOffset + size)) }
    ubulkOffset += size
    pos += 12
  }
  throw new Error('La textura no tiene ningún mip legible')
}

function hasDims(buf: Buffer, pos: number, w: number, h: number): boolean {
  return pos + 12 <= buf.length && buf.readInt32LE(pos) === w && buf.readInt32LE(pos + 4) === h && buf.readInt32LE(pos + 8) === 1
}

function toRgba(format: string, w: number, h: number, data: Buffer): Buffer {
  const out = Buffer.alloc(w * h * 4)
  if (format === 'PF_B8G8R8A8') {
    for (let i = 0; i < w * h; i++) {
      out[i * 4] = data[i * 4 + 2]
      out[i * 4 + 1] = data[i * 4 + 1]
      out[i * 4 + 2] = data[i * 4]
      out[i * 4 + 3] = data[i * 4 + 3]
    }
    return out
  }
  if (format === 'PF_G8') {
    for (let i = 0; i < w * h; i++) out.fill(data[i], i * 4, i * 4 + 3), (out[i * 4 + 3] = 255)
    return out
  }

  const dxt5 = format === 'PF_DXT5'
  const blockBytes = BLOCK_BYTES[format]
  const bw = Math.ceil(w / 4)
  const bh = Math.ceil(h / 4)
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const b = (by * bw + bx) * blockBytes
      const alpha = dxt5 ? decodeAlphaBlock(data, b) : null
      const colors = decodeColorBlock(data, dxt5 ? b + 8 : b, !dxt5)
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px
          const y = by * 4 + py
          if (x >= w || y >= h) continue
          const c = colors[py * 4 + px]
          const o = (y * w + x) * 4
          out[o] = c[0]
          out[o + 1] = c[1]
          out[o + 2] = c[2]
          out[o + 3] = alpha ? alpha[py * 4 + px] : c[3]
        }
      }
    }
  }
  return out
}

function rgb565(v: number): [number, number, number] {
  const r = (v >> 11) & 0x1f
  const g = (v >> 5) & 0x3f
  const b = v & 0x1f
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]
}

function decodeColorBlock(data: Buffer, pos: number, allowTransparent: boolean): number[][] {
  const c0 = data.readUInt16LE(pos)
  const c1 = data.readUInt16LE(pos + 2)
  const a = rgb565(c0)
  const b = rgb565(c1)
  const palette: number[][] = [
    [...a, 255],
    [...b, 255],
  ]
  if (c0 > c1 || !allowTransparent) {
    palette.push([0, 1, 2].map((i) => Math.round((2 * a[i] + b[i]) / 3)).concat(255))
    palette.push([0, 1, 2].map((i) => Math.round((a[i] + 2 * b[i]) / 3)).concat(255))
  } else {
    palette.push([0, 1, 2].map((i) => Math.round((a[i] + b[i]) / 2)).concat(255))
    palette.push([0, 0, 0, 0])
  }
  const bits = data.readUInt32LE(pos + 4)
  return Array.from({ length: 16 }, (_, i) => palette[(bits >>> (i * 2)) & 3])
}

function decodeAlphaBlock(data: Buffer, pos: number): number[] {
  const a0 = data[pos]
  const a1 = data[pos + 1]
  const table = [a0, a1]
  if (a0 > a1) for (let i = 1; i < 7; i++) table.push(Math.round(((7 - i) * a0 + i * a1) / 7))
  else {
    for (let i = 1; i < 5; i++) table.push(Math.round(((5 - i) * a0 + i * a1) / 5))
    table.push(0, 255)
  }
  // 16 × 3-bit indices packed in 6 bytes.
  let bits = 0n
  for (let i = 0; i < 6; i++) bits |= BigInt(data[pos + 2 + i]) << BigInt(8 * i)
  return Array.from({ length: 16 }, (_, i) => table[Number((bits >> BigInt(3 * i)) & 7n)])
}
