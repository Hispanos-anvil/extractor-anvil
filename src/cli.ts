/**
 * Extractor de Anvil (Hispanos): reads the installed Anvil Empires game files, builds the
 * calculator.zip the web imports and uploads it to clanhispanos.com with the user's Discord login.
 * Read-only: it never modifies the game files.
 *
 *   ExtractorAnvil.exe [--game <carpeta del juego>] [--no-upload]
 */
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { DEFAULT_PREVIOUS, findGameDir, runExtraction, writeOutputs } from './extract.ts'
import { IMPORTER_URL, publish, WEB_URL } from './publish.ts'
import { SchemaError } from './unversioned.ts'

const { values: args } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    game: { type: 'string' },
    'no-upload': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

const ask = async (question: string) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await rl.question(question)
  } finally {
    rl.close()
  }
}

async function main() {
  if (args.help) {
    console.log(`Uso: ExtractorAnvil.exe [opciones]

  --game <carpeta>   Carpeta de instalación del juego (por defecto se busca en las bibliotecas de Steam)
  --no-upload        Solo genera el ZIP, sin subirlo a la web`)
    return
  }
  console.log('Extractor de datos de Anvil Empires · Clan Hispanos\n')

  let gameDir = args.game
  if (!gameDir) {
    try {
      gameDir = findGameDir()
    } catch {
      const answer = await ask('No encuentro Anvil Empires en Steam. Pega la carpeta del juego y pulsa Enter:\n> ')
      gameDir = answer.trim().replace(/^"|"$/g, '')
    }
  }

  console.log('Leyendo los archivos del juego (puede tardar un minuto)…')
  const x = runExtraction({ gameDir, previousPath: DEFAULT_PREVIOUS })
  console.log(`Juego: ${x.gameDir}\nParche: ${x.gameDate}`)

  const out = writeOutputs(x, x.json, { saveSnapshot: true })
  const { json } = x
  console.log(
    `\nExtraído en ${(x.elapsedMs / 1000).toFixed(1)} s: ${json.items.length} items, ` +
      `${json.stations.length} estaciones, ${json.recipes.length} recetas, ${x.pngs.size} iconos.`,
  )
  console.log('\nCambios respecto a la extracción anterior:')
  for (const [c, label] of [['items', 'Items'], ['stations', 'Estaciones'], ['recipes', 'Recetas']] as const) {
    const n = out.diff.counts[c]
    console.log(`  ${label.padEnd(11)} +${n.new} nuevos  ~${n.changed} modificados  -${n.removed} eliminados`)
  }
  if (x.warnings.length) console.log(`\n${x.warnings.length} avisos (ver CAMBIOS.md).`)
  console.log(`\nZIP:     ${out.zipPath}  (${(out.zipSize / 1024).toFixed(0)} KB)`)
  console.log(`Informe: ${out.reportPath}`)

  if (args['no-upload']) return
  console.log(`\nSubiendo a ${WEB_URL}…`)
  const counts = { items: json.items.length, stations: json.stations.length, recipes: json.recipes.length }
  try {
    const r = await publish(out, { gameDate: x.gameDate, counts })
    console.log(`✔ Subido (${r.items} items, ${r.stations} estaciones, ${r.recipes} recetas, ${r.icons} iconos).`)
    console.log('  Un oficial lo revisará y lo aplicará en la web.')
    if (r.notified) console.log('✔ Aviso publicado en Discord.')
  } catch (e) {
    console.error(`✖ No se ha podido subir: ${(e as Error).message}`)
    console.error(`  El ZIP está en ${out.zipPath}: pásaselo a un oficial (se sube en ${IMPORTER_URL}).`)
    process.exitCode = 1
  }
}

main()
  .catch((e) => {
    if (e instanceof SchemaError) {
      console.error('\n✖ El juego ha cambiado el formato de sus datos y esta versión del extractor no lo entiende.')
      console.error(`  Avisa a un oficial: hace falta una versión nueva de la app.\n  (${e.message})`)
    } else console.error(`\n✖ ${(e as Error).message}`)
    process.exitCode = 1
  })
  .finally(async () => {
    // Double-clicked: keep the window open so the result can be read.
    if (process.stdin.isTTY && !args.help) await ask('\nPulsa Enter para cerrar.')
  })
