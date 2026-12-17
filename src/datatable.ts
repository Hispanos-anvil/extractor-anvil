import type { Package } from './uasset.ts'
import { readStruct, SchemaError, type Schema } from './unversioned.ts'

/** Reads every row of a cooked UDataTable using the given row-struct schema. */
export function readDataTable(pkg: Package, schema: Schema): Map<string, Record<string, unknown>> {
  const exp = pkg.exports.find((e) => pkg.objectName(e.classIndex) === 'DataTable')
  if (!exp) throw new Error(`${pkg.name}: no contiene una DataTable`)
  const r = pkg.exportReader(exp)

  // UDataTable's own properties: only RowStruct (an object reference) is expected.
  const header = r.u16()
  if (header !== 0x0300) throw new SchemaError(`${pkg.name}: cabecera de DataTable inesperada (${header.toString(16)})`)
  const rowStruct = pkg.objectName(r.i32())
  if (rowStruct !== schema.name)
    throw new SchemaError(`${pkg.name}: la tabla usa ${rowStruct}, se esperaba ${schema.name}`)
  r.skip(4) // no object GUID

  const rows = new Map<string, Record<string, unknown>>()
  const count = r.i32()
  for (let i = 0; i < count; i++) {
    const rowName = pkg.fname(r)
    try {
      rows.set(rowName, readStruct(r, pkg, schema))
    } catch (e) {
      if (e instanceof SchemaError) e.message = `${pkg.name}, fila ${rowName}: ${e.message}`
      throw e
    }
  }
  if (r.remaining > 4) throw new SchemaError(`${pkg.name}: sobran ${r.remaining} bytes tras leer ${count} filas`)
  return rows
}
