/** Compares two calculator.json files and renders the changes as Markdown. */
import type { CalculatorJson, JsonInput, JsonRecipe, JsonUpgrade } from './build.ts'

interface Change {
  kind: 'new' | 'removed' | 'changed'
  collection: 'items' | 'stations' | 'recipes'
  slug: string
  name: string
  details: string[]
}

export interface DiffSummary {
  changes: Change[]
  counts: Record<Change['collection'], Record<Change['kind'], number>>
}

const fmtInputs = (list: JsonInput[] | undefined) =>
  (list ?? []).length ? (list ?? []).map((i) => `${i.qty}× ${i.itemSlug}`).join(', ') : '—'
const fmtStations = (r: JsonRecipe) => r.stations.map((s) => `${s.slug} (${s.productionTime}s)`).join(', ')
const fmtVariants = (r: JsonRecipe) =>
  (r.variants ?? []).map((v) => `${v.outputQty} ← ${fmtInputs(v.inputs)}`).join(' · ') || '—'
const fmtUpgrades = (list: JsonUpgrade[] | undefined) =>
  (list ?? []).map((u) => `T${u.level} ${u.name} (${fmtInputs(sortInputs(u.cost))})`).join(' · ') || '—'
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const sortInputs = (l: JsonInput[] | undefined) => [...(l ?? [])].sort((a, b) => a.itemSlug.localeCompare(b.itemSlug))

export function diffCalculators(before: CalculatorJson | null, after: CalculatorJson): DiffSummary {
  const changes: Change[] = []
  const names = new Map([...after.items, ...after.stations, ...(before?.items ?? []), ...(before?.stations ?? [])].map((x) => [x.slug, x.name]))

  const compare = <T extends { slug?: string; itemSlug?: string }>(
    collection: Change['collection'],
    oldList: T[],
    newList: T[],
    fields: (a: T, b: T) => string[],
  ) => {
    const key = (x: T) => (x.slug ?? x.itemSlug)!
    const oldMap = new Map(oldList.map((x) => [key(x), x]))
    const newMap = new Map(newList.map((x) => [key(x), x]))
    for (const [slug, x] of newMap) {
      const prev = oldMap.get(slug)
      if (!prev) changes.push({ kind: 'new', collection, slug, name: names.get(slug) ?? slug, details: fields({} as T, x) })
      else {
        const details = fields(prev, x)
        if (details.length) changes.push({ kind: 'changed', collection, slug, name: names.get(slug) ?? slug, details })
      }
    }
    for (const slug of oldMap.keys())
      if (!newMap.has(slug)) changes.push({ kind: 'removed', collection, slug, name: names.get(slug) ?? slug, details: [] })
  }

  const field = (label: string, a: unknown, b: unknown, fmt = (v: unknown) => String(v ?? '—')) =>
    same(a, b) ? [] : [`${label}: ${fmt(a)} → ${fmt(b)}`]

  compare('items', before?.items ?? [], after.items, (a, b) => [
    ...field('nombre', a.name, b.name),
    ...field('tipo', a.type, b.type),
    ...field('categoría', a.category, b.category),
    ...field('herramienta para recoger', a.gatherTool, b.gatherTool),
    ...field('icono', a.icon, b.icon),
    ...field('comida', a.food, b.food, (v) => (v ? JSON.stringify(v) : '—')),
    ...field('armadura', a.armour, b.armour, (v) => (v ? JSON.stringify(v) : '—')),
    ...field('arma', a.weapon, b.weapon, (v) => (v ? JSON.stringify(v) : '—')),
    ...field('salud', a.health, b.health),
    ...field('decay (h)', a.decayHours, b.decayHours),
  ])
  compare('stations', before?.stations ?? [], after.stations, (a, b) => [
    ...field('nombre', a.name, b.name),
    ...field('tipo', a.kind, b.kind),
    ...field('icono', a.icon, b.icon),
    ...(same(sortInputs(a.buildCost), sortInputs(b.buildCost)) ? [] : [`coste: ${fmtInputs(a.buildCost)} → ${fmtInputs(b.buildCost)}`]),
    ...(same(fmtUpgrades(a.upgrades), fmtUpgrades(b.upgrades)) ? [] : [`mejoras: ${fmtUpgrades(a.upgrades)} → ${fmtUpgrades(b.upgrades)}`]),
    ...field('dónde se construye', a.placement, b.placement, (v) => (v ? JSON.stringify(v) : '—')),
    ...field('salud', a.health, b.health),
    ...field('decay (h)', a.decayHours, b.decayHours),
    ...field(
      'salud/decay por nivel',
      (a.upgrades ?? []).map((u) => [u.level, u.health, u.decayHours]),
      (b.upgrades ?? []).map((u) => [u.level, u.health, u.decayHours]),
      (v) => ((v as unknown[][]).length ? (v as unknown[][]).map(([l, h, d]) => `T${l} ${h ?? '—'}/${d ?? '—'}h`).join(' · ') : '—'),
    ),
  ])
  compare('recipes', before?.recipes ?? [], after.recipes, (a, b) => [
    ...field('cantidad', a.outputQty, b.outputQty),
    ...(same(a.stations, b.stations) ? [] : [`estaciones: ${a.stations ? fmtStations(a) : '—'} → ${fmtStations(b)}`]),
    ...(same(sortInputs(a.inputs), sortInputs(b.inputs)) ? [] : [`ingredientes: ${fmtInputs(a.inputs)} → ${fmtInputs(b.inputs)}`]),
    ...(same(a.variants, b.variants) ? [] : [`variantes: ${a.stations ? fmtVariants(a) : '—'} → ${fmtVariants(b)}`]),
  ])

  const counts = { items: {}, stations: {}, recipes: {} } as DiffSummary['counts']
  for (const c of ['items', 'stations', 'recipes'] as const)
    for (const k of ['new', 'changed', 'removed'] as const) counts[c][k] = changes.filter((x) => x.collection === c && x.kind === k).length
  return { changes, counts }
}

const TITLES = { items: 'Items', stations: 'Estaciones', recipes: 'Recetas' }
const KINDS = { new: 'Nuevos', changed: 'Modificados', removed: 'Eliminados' }

export function renderMarkdown(diff: DiffSummary, meta: { previous: string; gameDate: string; warnings: string[] }): string {
  const lines = [
    `# Cambios en los datos de Anvil Empires`,
    '',
    `- Generado: ${new Date().toISOString()}`,
    `- Datos del juego: ${meta.gameDate}`,
    `- Comparado con: \`${meta.previous}\``,
    '',
    '| | Nuevos | Modificados | Eliminados |',
    '|---|---:|---:|---:|',
    ...(['items', 'stations', 'recipes'] as const).map(
      (c) => `| ${TITLES[c]} | ${diff.counts[c].new} | ${diff.counts[c].changed} | ${diff.counts[c].removed} |`,
    ),
    '',
  ]
  if (!diff.changes.length) lines.push('Sin cambios respecto a la extracción anterior.', '')

  for (const c of ['items', 'stations', 'recipes'] as const) {
    for (const k of ['new', 'changed', 'removed'] as const) {
      const list = diff.changes.filter((x) => x.collection === c && x.kind === k)
      if (!list.length) continue
      lines.push(`## ${TITLES[c]} — ${KINDS[k].toLowerCase()} (${list.length})`, '')
      for (const x of list) {
        lines.push(`- **${x.name}** \`${x.slug}\``)
        if (k !== 'new' || c === 'recipes') for (const d of x.details) lines.push(`  - ${d.replace(/^(.*?): — → /, '$1: ')}`)
      }
      lines.push('')
    }
  }

  if (meta.warnings.length) {
    lines.push(`## Avisos (${meta.warnings.length})`, '', ...meta.warnings.map((w) => `- ${w}`), '')
  }
  return lines.join('\n')
}
