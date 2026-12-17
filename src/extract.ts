/**
 * Extraction pipeline: read the game → build calculator.json + icons → write the output folder
 * (ZIP, JSON, icons, change report).
 */
import fs from 'node:fs'
import path from 'node:path'
import { isSea } from 'node:sea'
import rawConfig from '../config.json' with { type: 'json' }
import bundledSnapshot from '../snapshot/calculator.json' with { type: 'json' }
import { buildCalculator, type BuildResult, type CalculatorJson, type Config } from './build.ts'
import { diffCalculators, renderMarkdown, type DiffSummary } from './diff.ts'
import { extractGameData } from './gamedata.ts'
import { PakReader } from './pak.ts'
import { encodePng } from './png.ts'
import { decodeTexture } from './texture.ts'
import { createZip } from './zip.ts'

/** The app's own folder: next to the .exe, or datos/ when run with node from the repo. */
export const DATA_DIR = isSea()
  ? path.join(path.dirname(process.execPath), 'Extractor Anvil - datos')
  : path.resolve(import.meta.dirname, '..', 'datos')
/** Last extraction of this PC; until the first one, the snapshot bundled in the app. */
export const DEFAULT_PREVIOUS = path.join(DATA_DIR, 'ultima-extraccion.json')
export const DEFAULT_OUT = path.join(DATA_DIR, 'salida')
const PAK_IN_GAME = 'Anvil/Content/Paks/Anvil-Windows.pak'
const GAME_FOLDERS = ['Anvil Empires', 'Anvil Playtest', 'Anvil']

export interface Extraction {
  gameDir: string
  /** Last modification of the game pak (≈ date of the patch). */
  gameDate: string
  previousPath: string
  previous: CalculatorJson | null
  json: CalculatorJson
  /** Icon file name → PNG. */
  pngs: Map<string, Buffer>
  info: BuildResult['info']
  warnings: string[]
  elapsedMs: number
}

export function runExtraction(options: { gameDir?: string; previousPath?: string } = {}): Extraction {
  const gameDir = options.gameDir ?? process.env.ANVIL_GAME_DIR ?? findGameDir()
  const pakPath = path.join(gameDir, PAK_IN_GAME)
  if (!fs.existsSync(pakPath)) throw new Error(`No se encuentra ${pakPath}. Indica la carpeta del juego con --game.`)
  const previousPath = options.previousPath ?? DEFAULT_PREVIOUS
  const previous = fs.existsSync(previousPath)
    ? (JSON.parse(fs.readFileSync(previousPath, 'utf8')) as CalculatorJson)
    : (bundledSnapshot as unknown as CalculatorJson)

  const t0 = Date.now()
  const config = loadConfig()
  const pak = new PakReader(pakPath)
  try {
    const game = extractGameData(pak, config)
    const texturePaths = new Map<string, string>()
    for (const f of pak.list()) {
      const m = f.match(/^Anvil\/Content\/Textures\/UI\/.*\/([^/]+)\.uexp$/)
      if (m) texturePaths.set(m[1], f.slice(0, -'.uexp'.length))
    }
    const { json, icons, info, warnings } = buildCalculator(game, config, previous, texturePaths)

    const pngs = new Map<string, Buffer>()
    for (const [file, texture] of icons) {
      const base = texturePaths.get(texture)!
      try {
        const ubulk = pak.has(base + '.ubulk') ? pak.read(base + '.ubulk') : null
        const img = decodeTexture(pak.read(base + '.uexp'), ubulk)
        pngs.set(file, encodePng(img.width, img.height, img.rgba))
      } catch (e) {
        warnings.push(`No se pudo convertir el icono ${texture}: ${(e as Error).message}`)
      }
    }
    // Drop references to icons that could not be converted, so the ZIP stays consistent.
    for (const x of [...json.items, ...json.stations]) if (x.icon && !pngs.has(x.icon)) delete x.icon

    return {
      gameDir,
      gameDate: fs.statSync(pakPath).mtime.toISOString(),
      previousPath,
      previous,
      json,
      pngs,
      info,
      warnings,
      elapsedMs: Date.now() - t0,
    }
  } finally {
    pak.close()
  }
}

export interface WrittenOutput {
  zipPath: string
  zipSize: number
  reportPath: string
  report: string
  diff: DiffSummary
  snapshotSaved: boolean
}

/** Writes `json` (the full extraction or a selection of it) and the icons it references to `outDir`. */
export function writeOutputs(
  extraction: Extraction,
  json: CalculatorJson,
  options: { outDir?: string; saveSnapshot: boolean },
): WrittenOutput {
  const outDir = options.outDir ?? DEFAULT_OUT
  const used = new Set([...json.items, ...json.stations].map((x) => x.icon).filter((x): x is string => !!x))
  const pngs = [...extraction.pngs].filter(([file]) => used.has(file)).sort(([a], [b]) => a.localeCompare(b))

  fs.rmSync(path.join(outDir, 'icons'), { recursive: true, force: true })
  fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true })
  const jsonText = JSON.stringify(json, null, 2) + '\n'
  fs.writeFileSync(path.join(outDir, 'calculator.json'), jsonText)
  for (const [file, png] of pngs) fs.writeFileSync(path.join(outDir, 'icons', file), png)
  const zip = createZip([
    { path: 'calculator.json', data: Buffer.from(jsonText) },
    ...pngs.map(([file, data]) => ({ path: `icons/${file}`, data })),
  ])
  const zipPath = path.join(outDir, 'calculator.zip')
  fs.writeFileSync(zipPath, zip)

  const diff = diffCalculators(extraction.previous, json)
  const report = renderMarkdown(diff, {
    previous: fs.existsSync(extraction.previousPath) ? extraction.previousPath : 'datos incluidos en la app',
    gameDate: extraction.gameDate,
    warnings: extraction.warnings,
  })
  const reportPath = path.join(outDir, 'CAMBIOS.md')
  fs.writeFileSync(reportPath, report)

  if (options.saveSnapshot) {
    fs.mkdirSync(path.dirname(extraction.previousPath), { recursive: true })
    fs.writeFileSync(extraction.previousPath, jsonText)
  }
  return { zipPath, zipSize: zip.length, reportPath, report, diff, snapshotSaved: options.saveSnapshot }
}

/** Looks for the game in every Steam library listed in libraryfolders.vdf. */
export function findGameDir(): string {
  const steamRoots = [
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Steam'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Steam'),
  ].filter(Boolean) as string[]
  const libraries = new Set<string>()
  for (const root of steamRoots) {
    libraries.add(root)
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf')
    if (fs.existsSync(vdf))
      for (const m of fs.readFileSync(vdf, 'utf8').matchAll(/"path"\s+"([^"]+)"/g)) libraries.add(m[1].replace(/\\\\/g, '\\'))
  }
  for (const lib of libraries)
    for (const name of GAME_FOLDERS) {
      const dir = path.join(lib, 'steamapps', 'common', name)
      if (fs.existsSync(path.join(dir, PAK_IN_GAME))) return dir
    }
  throw new Error('No encuentro el juego en las bibliotecas de Steam. Indica la carpeta con --game "<ruta>".')
}

/** config.json, ignoring the "$comment" keys. */
export function loadConfig(): Config {
  const raw: unknown = rawConfig
  const clean = (v: unknown): unknown =>
    Array.isArray(v)
      ? v
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('$')).map(([k, x]) => [k, clean(x)]))
        : v
  return clean(raw) as Config
}
