/**
 * Turns the neutral game model into the calculator.json contract used by the web importer
 * (apps/web/src/lib/wiki-import.ts): slugs, item types/categories, merged recipes and variants.
 */
import {
  BUILD_AREA_HOMESTEAD_TOWN, BUILD_AREA_HOMESTEAD_WILD, BUILD_TIER_HOMESTEAD,
  type GameData, type RawRecipe, type StationRef, type Template,
} from './gamedata.ts'

export interface JsonInput { itemSlug: string; qty: number }
export interface JsonItem {
  slug: string
  name: string
  type: 'raw' | 'processed' | 'crafted'
  category?: string | null
  icon?: string
  /** Slug de la estación-herramienta para recogerlo (axe, pickaxe_t2, knife…); ausente si basta con las manos. */
  gatherTool?: string
  /** Solo comidas: lo que da al comerla (BPFoodDataTable). */
  food?: JsonFood
  /** Solo armaduras: mitigación (BPArmourDataTable). */
  armour?: JsonArmour
  /** Solo armas y herramientas que hacen daño (BPEquipmentDataTable). */
  weapon?: JsonWeapon
  /** Solo vehículos: salud máxima (BPHealthDataTable). */
  health?: number
  /** Solo vehículos: horas que aguanta sin mantenimiento (BPDecayDataTable). */
  decayHours?: number
}
/** Armadura que da, % de estabilidad y % de protección contra la temperatura. */
export interface JsonArmour { armor: number; stabilityPercent: number; temperaturePercent: number }
/**
 * Daño de cada ataque (principal, secundario, terciario; sin los que son 0), eficacia como herramienta
 * (0–1, solo si es menor que 1), desgaste por uso y distancia mínima de los ataques a distancia.
 */
export interface JsonWeapon { damage: number[]; toolEffectiveness?: number; durabilityLossPerUse?: number; minRangedDistance?: number }
/** Vida regenerada por segundo durante `regenDuration` s, hambre que quita y grupo de comida del juego. */
export interface JsonFood {
  regenPerSec: number
  regenDuration: number
  hungerRestored: number
  /** EAnvilFoodType: Berries, Fish, Produce, Wheat, MeatDeer, MeatBoar, MeatCommon. */
  foodType?: string
}
export interface JsonStation {
  slug: string
  name: string
  /** `structure` = edificio sin recetas (suelos, muros, muebles, máquinas…), solo para planificar obras. */
  kind: 'workstation' | 'tool' | 'structure'
  /** Solo estructuras: grupo para el planificador (ver STRUCTURE_GROUPS). */
  group?: string
  icon?: string
  buildCost?: JsonInput[]
  /**
   * Mejoras de nivel, en orden: cada una es lo que cuesta pasar del nivel anterior a `level`.
   * El nivel que se construye es el 1 (o el que indique la plantilla: `…_T2` se construye ya en 2).
   */
  upgrades?: JsonUpgrade[]
  /** Dónde se puede construir, si tiene requisitos (sacado del juego; ausente = sin requisitos conocidos). */
  placement?: JsonPlacement
  /** Salud máxima del nivel con el que se construye (BPHealthDataTable). */
  health?: number
  /** Horas que aguanta sin mantenimiento en ese nivel (BPDecayDataTable); ausente si no se deteriora. */
  decayHours?: number
}
/**
 * Requisitos para construir: solo dentro de un homestead (del pueblo, salvaje o cualquiera) de cierto
 * nivel del Keystone, y/o dentro de un edificio (con muros y techo) o sobre cimientos.
 */
export interface JsonPlacement {
  homestead?: { area: 'town' | 'wild' | 'any'; tier: number }
  enclosure?: true
  foundation?: true
}
export interface JsonUpgrade { level: number; name: string; icon?: string; cost: JsonInput[]; health?: number; decayHours?: number }
export interface JsonRecipe {
  itemSlug: string
  outputQty: number
  stations: Array<{ slug: string; productionTime: number }>
  inputs: JsonInput[]
  variants?: Array<{ outputQty: number; inputs: JsonInput[] }>
}
export interface CalculatorJson { generatedAt: string; items: JsonItem[]; stations: JsonStation[]; recipes: JsonRecipe[] }

export interface Config {
  slugOverrides: Record<string, string>
  costRowAliases: Record<string, string>
  buildCostFrom: Record<string, string>
  iconOverrides: Record<string, string>
  extraStations: Record<string, string[]>
  /** Tipo de herramienta (EAnvilToolType) → plantilla de la herramienta más básica que lo cumple (su icono). */
  toolIcons: Record<string, string>
  upgradeRowAliases: Record<string, string | null>
  upgradeTo: Record<string, string>
  exclude: { slugs: string[] }
}

/** Where each exported entity comes from in the game files (shown in the UI, not exported). */
export interface EntityInfo {
  template?: string
  folder?: string
  description?: string
  /** Recipes only: every game record merged into this recipe, e.g. `CookingRecipeData/FoodBread`. */
  sources?: string[]
}

export interface BuildResult {
  json: CalculatorJson
  /** Icon file name (e.g. `IconWorkbench.png`) → texture name in the pak (without extension). */
  icons: Map<string, string>
  info: { items: Record<string, EntityInfo>; stations: Record<string, EntityInfo>; recipes: Record<string, EntityInfo> }
  warnings: string[]
}

const BY_HAND = { slug: 'by_hand', name: 'By Hand' }
/** Recipe sources in order of preference for the primary recipe of an item. */
const SOURCE_ORDER = ['ProducableItemData', 'CookingRecipeData', 'GrainMill', 'HitConverter', 'Anvil', 'BuildSite']

/** Structures that are not exported: town and debug props, placeholders. */
const STRUCTURE_SKIP = /^(Town|Debug|MagicBox|MarketplaceProp|SiegeWorkshop|Trebuchet|DeployedTrap|RoadBody|Campsite|CampTent|Firepit$)/
/** Group of each exported structure, by template name (first match wins; the rest go to `other`). */
const STRUCTURE_GROUPS: Array<[string, RegExp]> = [
  ['homestead', /^Family(Center|Bed)|^BPHomestead/],
  ['power', /^(PowerMill|PowerRope|RopeConnector|WaterWheel|WindMill|HandcrankAdapter|WoodSaw|TripHammer|StoneTripHammer|Bellow)/],
  ['water', /^(Aqueduct|Canal|Well|WaterStorage)/],
  ['farm', /^(Farm|Henhouse|SmallBarn|FoodTrough)/],
  ['furniture', /^(FoodTable|Pantry|StorageChest|LiquidBarrel|MeatRack|CabinDryingRack|DryingRack|QuenchingStation|Cosmetic|SignPost|TorchStatic|ArmourStockpile|WeaponStockpile|ResourceStockpile|FoundationBed)/],
  ['fort', /^(GridFoundation|Gate|WallT|Fort|Camp|Mantlet|BeaconTower|Tower|SmallCamp)/],
]

export function snakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}

function humanize(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ')
}

export function buildCalculator(game: GameData, config: Config, previous: CalculatorJson | null, texturePaths: Map<string, string>): BuildResult {
  const warnings = [...game.warnings]
  const warn = (msg: string) => warnings.includes(msg) || warnings.push(msg)
  const excluded = new Set(config.exclude.slugs)
  const prevItems = new Map((previous?.items ?? []).map((i) => [i.slug, i]))
  const prevStations = new Map((previous?.stations ?? []).map((s) => [s.slug, s]))

  const slugOf = (template: string) => config.slugOverrides[template] ?? snakeCase(template)

  /** Heated ingots (anvil input) are the same item as the cold ingot for planning purposes. */
  const canonical = (template: string) => {
    const base = template.replace(/Heated$/, '')
    return base !== template && game.templates.has(base) ? base : template
  }

  // ── Recipes: one per output item, with vehicle build costs as by-hand recipes ──
  const raw: RawRecipe[] = [...game.recipes]
  for (const t of game.templates.values()) {
    const cost = game.buildCosts.get(t.name)
    if (t.kind === 'vehicle' && cost)
      raw.push({ source: 'BuildSite', output: t.name, outputQty: 1, inputs: cost, stations: [{ station: { type: 'hand' }, time: 0 }] })
  }
  // Primary recipe = what a player crafts; town services paid in silver become variants.
  const rank = (r: RawRecipe) =>
    (r.inputs.some((i) => i.template === 'Silver') ? 100 : 0) + SOURCE_ORDER.indexOf(r.source.split('/')[0])
  raw.sort((a, b) => rank(a) - rank(b))

  const stationSlug = (s: StationRef) =>
    s.type === 'hand' ? BY_HAND.slug : s.type === 'tool' ? snakeCase(s.tool) : slugOf(s.template)
  const usedStations = new Map<string, StationRef>()
  const toInputs = (list: Array<{ template: string; qty: number }>): JsonInput[] =>
    list.map((i) => ({ itemSlug: slugOf(canonical(i.template)), qty: i.qty }))
  const signature = (outputQty: number, inputs: JsonInput[]) =>
    `${outputQty}|${[...inputs].sort((a, b) => a.itemSlug.localeCompare(b.itemSlug)).map((i) => `${i.itemSlug}:${i.qty}`).join(',')}`

  const recipes = new Map<string, JsonRecipe & { seen: Set<string> }>()
  const itemTemplates = new Map<string, string>() // slug → template
  const noteItem = (template: string) => itemTemplates.set(slugOf(canonical(template)), canonical(template))

  const info: BuildResult['info'] = { items: {}, stations: {}, recipes: {} }

  for (const r of raw) {
    const slug = slugOf(canonical(r.output))
    if (excluded.has(slug)) continue
    ;(info.recipes[slug] ??= { sources: [] }).sources!.push(r.source)
    noteItem(r.output)
    r.inputs.forEach((i) => noteItem(i.template))
    const inputs = toInputs(r.inputs)
    const stations = r.stations.map((s) => {
      const st = stationSlug(s.station)
      usedStations.set(st, s.station)
      return { slug: st, productionTime: round(s.time) }
    })
    const sig = signature(r.outputQty, inputs)

    const existing = recipes.get(slug)
    if (!existing) {
      recipes.set(slug, { itemSlug: slug, outputQty: r.outputQty, stations, inputs, seen: new Set([sig]) })
      continue
    }
    for (const s of stations) if (!existing.stations.some((e) => e.slug === s.slug)) existing.stations.push(s)
    if (!existing.seen.has(sig)) {
      existing.seen.add(sig)
      ;(existing.variants ??= []).push({ outputQty: r.outputQty, inputs })
    }
  }

  // Specialised town workshops refine in code, not in the data (see config.extraStations).
  for (const [itemSlug, extra] of Object.entries(config.extraStations)) {
    const recipe = recipes.get(itemSlug)
    if (!recipe) {
      warn(`extraStations: no hay receta para "${itemSlug}"`)
      continue
    }
    // Same time as the town workshop they specialise, when it produces this item.
    const town = recipe.stations.find((s) => s.slug === slugOf('TownCraftingArea'))
    const time = (town ?? recipe.stations[0])?.productionTime ?? 0
    for (const st of extra) {
      if (recipe.stations.some((s) => s.slug === st)) continue
      recipe.stations.push({ slug: st, productionTime: time })
      info.recipes[itemSlug]?.sources?.push(`config.json/extraStations → ${st}`)
      const template = [...game.templates.values()].find((t) => t.kind === 'structure' && slugOf(t.name) === st)
      if (template) usedStations.set(st, { type: 'structure', template: template.name })
      else warn(`extraStations: no existe la estación "${st}"`)
    }
  }

  // Gathering tools are tool stations too, so items can point at them (Items.gatherTool).
  const gatherToolOf = new Map<string, string>() // item template → EAnvilToolType
  for (const [template, tools] of game.gatherTools) {
    const tool = easiestTool(tools)
    if (!tool) continue
    gatherToolOf.set(template, tool)
    usedStations.set(snakeCase(tool), { type: 'tool', tool })
  }

  // ── Stations ───────────────────────────────────────────────────────────────
  const icons = new Map<string, string>()
  const iconFor = (template: string): string | undefined => {
    const override = config.iconOverrides[template]
    const texture = override ?? game.display.get(template)?.iconPath?.split('/').pop()
    if (!texture) return undefined
    if (!texturePaths.has(texture)) {
      warn(`Icono "${texture}" de ${template} no encontrado en el pak`)
      return undefined
    }
    icons.set(`${texture}.png`, texture)
    return `${texture}.png`
  }

  const nameOfTemplate = (template: string) => {
    const n = game.display.get(template)?.name
    // A few pieces carry a placeholder sentence instead of a name.
    return n && n.length <= 40 ? n : humanize(template.replace(/^BP/, '').replace(/_?T\d$/, ''))
  }

  // Some build sites build a footprint template (Gate) whose first tier is a separate one (GateT1).
  const firstTierOf = (built: string) => (!game.upgrades.has(built) && game.upgrades.has(`${built}T1`) ? `${built}T1` : built)

  // Las filas de salud y decay se escriben sin el guion bajo de algunas plantillas
  // (FamilyCenterWallFlatStraight_T1 → fila FamilyCenterWallFlatStraightT1).
  const flatKey = (name: string) => name.replace(/_/g, '').toLowerCase()
  const healthByFlat = new Map([...game.health].map(([k, v]) => [flatKey(k), v]))
  const decayByFlat = new Map([...game.decayHours].map(([k, v]) => [flatKey(k), v]))

  /** Salud y decay de un template (el primero que los tenga de la lista). */
  const statsOf = (...candidates: Array<string | undefined>): { health?: number; decayHours?: number } => {
    const out: { health?: number; decayHours?: number } = {}
    for (const t of candidates) if (t && out.health === undefined) out.health = healthByFlat.get(flatKey(t))
    for (const t of candidates) if (t && out.decayHours === undefined) out.decayHours = decayByFlat.get(flatKey(t))
    if (out.health === undefined) delete out.health
    if (out.decayHours === undefined) delete out.decayHours
    return out
  }

  /** Tier chain of a built template (KeystoneT1 → T2 → T3) as upgrades, each with its own cost. */
  const upgradesOf = (built: string): JsonUpgrade[] | undefined => {
    const template = firstTierOf(built)
    const list: JsonUpgrade[] = []
    let level = Number(template.match(/T(\d)$/)?.[1] ?? 1)
    const seen = new Set([template])
    for (let u = game.upgrades.get(template); u && !seen.has(u.to); u = game.upgrades.get(u.to)) {
      seen.add(u.to)
      level++
      const upgrade: JsonUpgrade = {
        level,
        name: nameOfTemplate(u.to),
        cost: toInputs(u.cost),
      }
      const icon = iconFor(u.to)
      if (icon) upgrade.icon = icon
      Object.assign(upgrade, statsOf(u.to))
      u.cost.forEach((c) => noteItem(c.template))
      list.push(upgrade)
    }
    return list.length ? list : undefined
  }

  /** Requisitos de un template construido: homestead (si solo se puede en uno), edificio y cimientos. */
  const placementOf = (built: string): JsonPlacement | undefined => {
    const p = game.placements.get(built)
    if (!p) return undefined
    const out: JsonPlacement = {}
    const town = p.areas.includes(BUILD_AREA_HOMESTEAD_TOWN)
    const wild = p.areas.includes(BUILD_AREA_HOMESTEAD_WILD)
    if ((town || wild) && p.areas.every((a) => a === BUILD_AREA_HOMESTEAD_TOWN || a === BUILD_AREA_HOMESTEAD_WILD))
      out.homestead = { area: town && wild ? 'any' : town ? 'town' : 'wild', tier: Math.max(1, p.tiers[BUILD_TIER_HOMESTEAD] ?? 1) }
    if (p.locations.includes('RequiresEnclosure')) out.enclosure = true
    if (!p.locations.some((l) => l !== 'Foundation' && l !== 'RequiresEnclosure')) out.foundation = true
    return Object.keys(out).length ? out : undefined
  }

  const stations: JsonStation[] = []
  for (const [slug, ref] of usedStations) {
    if (ref.type === 'hand') {
      stations.push({ slug, name: BY_HAND.name, kind: 'workstation' })
      info.stations[slug] = { description: 'Estación sintética: recetas sin estación y vehículos.' }
    } else if (ref.type === 'tool') {
      const station: JsonStation = { slug, name: humanize(ref.tool), kind: 'tool' }
      const iconFrom = config.toolIcons[ref.tool]
      const icon = iconFrom ? iconFor(iconFrom) : undefined
      if (icon) station.icon = icon
      else warn(`Herramienta ${ref.tool}: sin icono (añádela a toolIcons en config.json)`)
      stations.push(station)
      info.stations[slug] = {
        template: `EAnvilToolType::${ref.tool}`,
        description: `Herramienta (para fabricar sobre una estación o para recoger recursos). Icono: ${iconFrom ?? '—'}.`,
      }
    } else {
      const display = game.display.get(ref.template)
      const t = game.templates.get(ref.template)
      info.stations[slug] = { template: ref.template, folder: t?.folder, description: display?.description }
      if (!display) warn(`Estación ${ref.template}: sin nombre en el juego`)
      const cost = game.buildCosts.get(config.buildCostFrom[ref.template] ?? ref.template)
      const station: JsonStation = {
        slug,
        name: display?.name ?? prevStations.get(slug)?.name ?? humanize(ref.template),
        kind: 'workstation',
      }
      const icon = iconFor(ref.template)
      if (icon) station.icon = icon
      if (cost?.length) {
        station.buildCost = toInputs(cost)
        cost.forEach((c) => noteItem(c.template))
      }
      const upgrades = upgradesOf(ref.template)
      if (upgrades) station.upgrades = upgrades
      const placement = placementOf(ref.template) ?? placementOf(config.buildCostFrom[ref.template] ?? '')
      if (placement) station.placement = placement
      Object.assign(station, statsOf(firstTierOf(ref.template), ref.template, config.buildCostFrom[ref.template]))
      stations.push(station)
    }
  }

  // ── Structures: everything else that can be built, for the base planner ───
  // The game has a Straight and a Diagonal version of most building pieces with the same cost:
  // only one is exported. Unnamed pieces, town/debug props and pieces without cost are skipped.
  const stationSlugs = new Set(stations.map((s) => s.slug))
  const pieces = new Map<string, Template>()
  for (const t of [...game.templates.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    if (t.kind !== 'structure' && t.kind !== 'other') continue
    if (!game.buildCosts.get(t.name)?.length || STRUCTURE_SKIP.test(t.name)) continue
    const slug = slugOf(t.name)
    if (stationSlugs.has(slug) || excluded.has(slug)) continue
    const key = t.name.replace(/Straight|Diagonal/, '')
    const prev = pieces.get(key)
    if (!prev || (/Straight/.test(t.name) && !/Straight/.test(prev.name))) pieces.set(key, t)
  }
  const nameOf = (t: Template) => nameOfTemplate(t.name)
  const nameCount = new Map<string, number>()
  for (const t of pieces.values()) nameCount.set(nameOf(t), (nameCount.get(nameOf(t)) ?? 0) + 1)
  for (const t of pieces.values()) {
    const slug = slugOf(t.name)
    const cost = game.buildCosts.get(t.name)!
    const base = nameOf(t)
    const station: JsonStation = {
      slug,
      name: nameCount.get(base)! > 1 ? `${base} (${humanize(t.name.replace(/Straight|Diagonal|_?T\d$/g, ''))})` : base,
      kind: 'structure',
      group: STRUCTURE_GROUPS.find(([, re]) => re.test(t.name))?.[0] ?? 'other',
      buildCost: toInputs(cost),
    }
    cost.forEach((c) => noteItem(c.template))
    const icon = iconFor(t.name)
    if (icon) station.icon = icon
    const upgrades = upgradesOf(t.name)
    if (upgrades) station.upgrades = upgrades
    const placement = placementOf(t.name)
    if (placement) station.placement = placement
    Object.assign(station, statsOf(firstTierOf(t.name), t.name))
    info.stations[slug] = { template: t.name, folder: t.folder, description: game.display.get(t.name)?.description }
    stations.push(station)
  }

  // ── Items ──────────────────────────────────────────────────────────────────
  // Keep every previous item that still exists in the game, even if no recipe uses it anymore.
  const bySlug = new Map([...game.templates.values()].filter((t) => t.kind === 'item' || t.kind === 'vehicle').map((t) => [slugOf(t.name), t]))
  for (const slug of prevItems.keys()) {
    const t = bySlug.get(slug)
    if (t && !itemTemplates.has(slug)) itemTemplates.set(slug, t.name)
  }

  const produced = new Set(recipes.keys())
  const items: JsonItem[] = []
  for (const [slug, templateName] of itemTemplates) {
    if (excluded.has(slug)) continue
    const template = game.templates.get(templateName)
    if (!template) {
      warn(`Item "${templateName}" referenciado en una receta pero sin plantilla en el juego`)
      continue
    }
    const display = game.display.get(templateName)
    info.items[slug] = { template: templateName, folder: template.folder, description: display?.description }
    if (!display) warn(`Item ${templateName}: sin nombre ni icono en el juego (se usa ${prevItems.get(slug)?.name ?? humanize(templateName)})`)
    const prev = prevItems.get(slug)
    // type/category of existing items are kept: they are curated by hand in the previous JSON.
    const { type, category } = prev ? { type: prev.type, category: prev.category } : classify(template, produced.has(slug))
    const item: JsonItem = { slug, name: display?.name ?? prev?.name ?? humanize(templateName), type, category }
    const gatherTool = gatherToolOf.get(templateName)
    if (gatherTool) item.gatherTool = snakeCase(gatherTool)
    const icon = iconFor(templateName)
    if (icon) item.icon = icon
    const food = game.food.get(templateName)
    if (food && (food.regenPerSec > 0 || food.hungerRestored > 0)) item.food = { ...food }
    const armour = game.armour.get(templateName)
    if (armour && (armour.armor > 0 || armour.stabilityPercent > 0 || armour.temperaturePercent > 0)) item.armour = { ...armour }
    const weapon = game.equipment.get(templateName)
    if (weapon) item.weapon = { ...weapon }
    if (template.kind === 'vehicle') Object.assign(item, statsOf(templateName))
    items.push(item)
  }

  // Every recipe needs its item and at least one station (the importer rejects them otherwise).
  const itemSlugs = new Set(items.map((i) => i.slug))
  for (const [slug, r] of recipes) {
    if (!itemSlugs.has(slug)) recipes.delete(slug)
    for (const i of [...r.inputs, ...(r.variants ?? []).flatMap((v) => v.inputs)])
      if (!itemSlugs.has(i.itemSlug)) warn(`Receta ${slug}: ingrediente "${i.itemSlug}" sin item`)
  }

  const json: CalculatorJson = {
    generatedAt: new Date().toISOString(),
    items: stableOrder(items, (i) => i.slug, previous?.items.map((i) => i.slug)),
    stations: stableOrder(stations, (s) => s.slug, previous?.stations.map((s) => s.slug)),
    recipes: stableOrder(
      [...recipes.values()].map(({ seen: _seen, ...r }) => r),
      (r) => r.itemSlug,
      previous?.recipes.map((r) => r.itemSlug),
    ),
  }
  return { json, icons, info, warnings }
}

/**
 * Least demanding tool among the resource nodes that drop an item: if any node can be gathered
 * by hand, none is needed; otherwise the lowest tier (Pickaxe before PickaxeT2…).
 */
function easiestTool(tools: Set<string> | undefined): string | undefined {
  if (!tools?.size) return undefined
  const usable = [...tools].filter((t) => t !== 'None')
  if (!usable.length || usable.includes('Hands')) return undefined
  const tier = (t: string) => Number(t.match(/T(\d)$/)?.[1] ?? 1)
  return usable.sort((a, b) => tier(a) - tier(b) || a.localeCompare(b))[0]
}

/** Rules for items that did not exist in the previous JSON, based on the template folder. */
function classify(t: Template, produced: boolean): Pick<JsonItem, 'type' | 'category'> {
  const f = t.folder
  if (t.kind === 'vehicle') return { type: 'crafted', category: 'vehicle' }
  if (/\/(Armour|Clothing)/.test(f)) return { type: 'crafted', category: 'armour' }
  if (/Equipment\/Weapons/.test(f)) return { type: 'crafted', category: 'weapon' }
  if (/Equipment\/Tools/.test(f)) return { type: 'crafted', category: 'tool' }
  if (/Consumables/.test(f)) return /^Food/.test(t.name) ? { type: 'processed', category: 'food' } : { type: 'crafted', category: 'tool' }
  if (/Resources/.test(f)) {
    if (!produced) return { type: 'raw', category: 'resource' }
    if (/Arrows|Ammo/.test(t.name)) return { type: 'processed', category: 'ammo' }
    return { type: 'processed', category: 'processed' }
  }
  return { type: produced ? 'crafted' : 'raw', category: produced ? 'processed' : 'resource' }
}

/** Previous order for known keys, then new ones alphabetically — keeps diffs of the JSON small. */
function stableOrder<T>(list: T[], key: (x: T) => string, previousOrder: string[] | undefined): T[] {
  const rank = new Map((previousOrder ?? []).map((k, i) => [k, i]))
  return [...list].sort((a, b) => {
    const ra = rank.get(key(a)) ?? Infinity
    const rb = rank.get(key(b)) ?? Infinity
    return ra !== rb ? ra - rb : key(a).localeCompare(key(b))
  })
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}
