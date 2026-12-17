/**
 * Decoder for UE5 "unversioned" property serialization.
 *
 * Cooked packages store struct properties without names or types: a header says which property
 * indices are present (and which of them are zero), then the values follow in declaration order.
 * The layout of the game's native structs is not shipped, so each struct we read is described by a
 * hand-written schema (see schemas.ts), deduced from the data and validated against known recipes.
 * Any property the schema does not know that carries a value aborts the extraction: after a game
 * patch it is better to fail loudly than to produce wrong recipes.
 */
import type { BufReader } from './pak.ts'
import type { Package } from './uasset.ts'

export type FieldType =
  | 'object' // FObjectPtr / TSubclassOf: int32 package index
  | 'int32'
  | 'float'
  | 'uint8' // ByteProperty / enum as byte
  | 'uint16'
  | 'bool'
  | 'name' // FName
  | { array: FieldType }
  | { struct: Schema }

export interface Field {
  name: string
  type: FieldType
}

/** Property index → field. Indices missing from the schema must always be absent or zero. */
export type Schema = { name: string; fields: Record<number, Field> }

export type Value = number | boolean | string | null | Value[] | Record<string, unknown>

export class SchemaError extends Error {}

/**
 * With `partial`, reading stops at the first property the schema does not know (its size is unknown),
 * so only the leading properties are decoded. Use it when the trailing ones are not needed.
 */
export function readStruct(r: BufReader, pkg: Package, schema: Schema, partial = false): Record<string, unknown> {
  const present = readHeader(r)
  const out: Record<string, unknown> = {}
  for (const { index, zero } of present) {
    const field = schema.fields[index]
    if (!field) {
      if (zero) continue
      if (partial) break
      throw new SchemaError(
        `${schema.name}: la propiedad #${index} tiene datos pero no está en el esquema ` +
          `(offset ${r.pos}; bytes: ${hex(r.buf.subarray(r.pos, r.pos + 24))}). ` +
          'Probablemente un parche del juego ha cambiado la estructura.',
      )
    }
    out[field.name] = zero ? zeroValue(field.type) : readValue(r, pkg, field.type)
  }
  // Absent (default) fields get their zero value so callers always see every key.
  for (const field of Object.values(schema.fields)) if (!(field.name in out)) out[field.name] = zeroValue(field.type)
  return out
}

function readValue(r: BufReader, pkg: Package, type: FieldType): Value {
  if (type === 'object') return r.i32()
  if (type === 'int32') return r.i32()
  if (type === 'float') return r.f32()
  if (type === 'uint8') return r.u8()
  if (type === 'uint16') return r.u16()
  if (type === 'bool') return r.u8() !== 0
  if (type === 'name') return pkg.fname(r)
  if ('array' in type) {
    const n = r.i32()
    if (n < 0 || n > 10000) throw new SchemaError(`Tamaño de array inválido (${n}) en offset ${r.pos - 4}`)
    return Array.from({ length: n }, () => readValue(r, pkg, type.array))
  }
  return readStruct(r, pkg, type.struct) as Record<string, unknown>
}

function zeroValue(type: FieldType): Value {
  if (type === 'bool') return false
  if (type === 'name') return null
  if (typeof type === 'object') return 'array' in type ? [] : {}
  return 0
}

/** Parses the fragment header and zero mask; returns present property indices in order. */
function readHeader(r: BufReader): Array<{ index: number; zero: boolean }> {
  const fragments: Array<{ skip: number; hasZeroes: boolean; count: number }> = []
  let zeroMaskBits = 0
  for (;;) {
    const packed = r.u16()
    const frag = { skip: packed & 0x7f, hasZeroes: (packed & 0x80) !== 0, count: packed >> 9 }
    fragments.push(frag)
    if (frag.hasZeroes) zeroMaskBits += frag.count
    if (packed & 0x100) break
  }

  const zeroMask: boolean[] = []
  if (zeroMaskBits > 0) {
    if (zeroMaskBits <= 8) pushBits(zeroMask, r.u8(), 8)
    else if (zeroMaskBits <= 16) pushBits(zeroMask, r.u16(), 16)
    else for (let w = 0; w < Math.ceil(zeroMaskBits / 32); w++) pushBits(zeroMask, r.u32(), 32)
  }

  const present: Array<{ index: number; zero: boolean }> = []
  let index = 0
  let maskPos = 0
  for (const frag of fragments) {
    index += frag.skip
    for (let i = 0; i < frag.count; i++) {
      present.push({ index, zero: frag.hasZeroes ? zeroMask[maskPos++] : false })
      index++
    }
  }
  return present
}

function pushBits(out: boolean[], word: number, bits: number) {
  for (let i = 0; i < bits; i++) out.push(((word >>> i) & 1) === 1)
}

export function hex(buf: Buffer): string {
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join(' ')
}
