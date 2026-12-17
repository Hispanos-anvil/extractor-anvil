/**
 * Minimal parser for cooked UE 5.5+ packages (.uasset header + .uexp data).
 * Only what the extractor needs: the name map, imports and exports.
 */
import { BufReader } from './pak.ts'

const PACKAGE_TAG = 0x9e2a83c1
const PKG_UNVERSIONED_PROPERTIES = 0x2000
const PKG_FILTER_EDITOR_ONLY = 0x80000000
const IMPORT_SIZE = 32
const EXPORT_SIZE = 96

export interface ObjectImport {
  classPackage: string
  className: string
  outerIndex: number
  objectName: string
}

export interface ObjectExport {
  classIndex: number
  superIndex: number
  outerIndex: number
  objectName: string
  serialSize: number
  /** Offset of the export data inside the .uexp file. */
  uexpOffset: number
}

export class Package {
  readonly name: string
  readonly names: string[] = []
  readonly imports: ObjectImport[] = []
  readonly exports: ObjectExport[] = []
  readonly uexp: Buffer

  constructor(header: Buffer, uexp: Buffer) {
    this.uexp = uexp
    const r = new BufReader(header)
    if (r.u32() !== PACKAGE_TAG) throw new Error('No es un .uasset')
    const legacyVersion = r.i32()
    if (legacyVersion !== -9) throw new Error(`Versión de paquete ${legacyVersion} no soportada (se esperaba -9, UE 5.5+)`)
    r.skip(4 * 4) // LegacyUE3Version, FileVersionUE4, FileVersionUE5, LicenseeVersion (all 0 when unversioned)
    r.skip(20) // SavedHash
    const totalHeaderSize = r.i32()
    const customVersions = r.i32()
    r.skip(customVersions * 20)
    this.name = r.fstring()
    const flags = r.u32()
    if (!(flags & PKG_UNVERSIONED_PROPERTIES) || !(flags & PKG_FILTER_EDITOR_ONLY))
      throw new Error(`${this.name}: se esperaba un paquete cocinado sin versión (flags ${flags.toString(16)})`)
    const nameCount = r.i32()
    const nameOffset = r.i32()
    r.skip(8) // SoftObjectPaths count/offset
    r.skip(8) // GatherableTextData count/offset
    const exportCount = r.i32()
    const exportOffset = r.i32()
    const importCount = r.i32()
    const importOffset = r.i32()

    r.pos = nameOffset
    for (let i = 0; i < nameCount; i++) {
      this.names.push(r.fstring())
      r.skip(4) // hashes
    }

    for (let i = 0; i < importCount; i++) {
      r.pos = importOffset + i * IMPORT_SIZE
      this.imports.push({
        classPackage: this.fname(r),
        className: this.fname(r),
        outerIndex: r.i32(),
        objectName: this.fname(r),
      })
    }

    for (let i = 0; i < exportCount; i++) {
      r.pos = exportOffset + i * EXPORT_SIZE
      const classIndex = r.i32()
      const superIndex = r.i32()
      r.skip(4) // TemplateIndex
      const outerIndex = r.i32()
      const objectName = this.fname(r)
      r.skip(4) // ObjectFlags
      const serialSize = r.i64()
      const serialOffset = r.i64()
      const uexpOffset = serialOffset - totalHeaderSize
      if (uexpOffset < 0 || uexpOffset + serialSize > uexp.length)
        throw new Error(`${this.name}: export ${objectName} fuera de rango; ¿cambió el formato del motor?`)
      this.exports.push({ classIndex, superIndex, outerIndex, objectName, serialSize, uexpOffset })
    }
  }

  /** FName = index into the name map + instance number. */
  fname(r: BufReader): string {
    const index = r.i32()
    const number = r.i32()
    const base = this.names[index]
    if (base === undefined) throw new Error(`${this.name}: FName ${index} fuera de rango en ${r.pos - 8}`)
    return number ? `${base}_${number - 1}` : base
  }

  /** Object name referenced by a package index (negative = import, positive = export). */
  objectName(index: number): string | null {
    if (index < 0) return this.imports[-index - 1]?.objectName ?? null
    if (index > 0) return this.exports[index - 1]?.objectName ?? null
    return null
  }

  /** Class name of the object referenced by a package index. */
  className(index: number): string | null {
    if (index < 0) return this.imports[-index - 1]?.className ?? null
    if (index > 0) return this.objectName(this.exports[index - 1].classIndex)
    return null
  }

  /** Full path of an import, e.g. `/Game/Textures/UI/Items/IconAnimalBoneSmall`. */
  importPath(index: number): string {
    const imp = this.imports[-index - 1]
    if (!imp) return ''
    return imp.outerIndex ? `${this.importPath(imp.outerIndex)}.${imp.objectName}` : imp.objectName
  }

  /** Reader positioned at the start of an export's serialized data. */
  exportReader(exp: ObjectExport): BufReader {
    return new BufReader(this.uexp.subarray(exp.uexpOffset, exp.uexpOffset + exp.serialSize))
  }

  /** Imports whose class is `className` (e.g. every Texture2D the package references). */
  importsOfClass(className: string): Array<{ index: number; path: string }> {
    return this.imports
      .map((imp, i) => ({ imp, index: -i - 1 }))
      .filter(({ imp }) => imp.className === className)
      .map(({ index }) => ({ index, path: this.importPath(index) }))
  }
}
