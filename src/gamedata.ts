/**
 * Reads the game's packages and returns a neutral model: templates, display info and every recipe
 * source, all keyed by blueprint template name (e.g. `ProcessedWood`). Slugs are assigned later.
 */
import { readDataTable } from './datatable.ts'
import type { PakReader } from './pak.ts'
import {
  AnvilProxyComponent,
  ArmourData,
  DecayData,
  EquipmentData,
  HealthData,
  BUILD_COST_COLUMNS,
  BuildSiteProxyComponent,
  BuildSiteCostData,
  CookingRecipeData,
  FOOD_TYPES,
  FoodData,
  FoodItemComponent,
  GrainMillProxyComponent,
  HitConverterProxyComponent,
  ResourceProxyComponent,
  ProducableItemData,
  TOOL_TYPES,
  UPGRADE_COST_COLUMNS,
  UpgradeCostData,
  UpgradeProxyComponent,
} from './schemas.ts'
import { Package } from './uasset.ts'
import { readStruct } from './unversioned.ts'

const CONTENT = 'Anvil/Content/'
const DATA_TABLES = 'Blueprints/Data/DataTables/'

export type TemplateKind = 'item' | 'vehicle' | 'structure' | 'other'

export interface Template {
  name: string
  /** Pak path without extension, e.g. `Anvil/Content/Blueprints/ItemTemplates/Resources/AnimalBones`. */
  path: string
  /** Folder relative to Blueprints, e.g. `ItemTemplates/Resources`. */
  folder: string
  kind: TemplateKind
}

export interface DisplayInfo {
  name: string
  description?: string
  /** Pak path of the icon texture, without extension. */
  iconPath?: string
}

export type StationRef = { type: 'structure'; template: string } | { type: 'tool'; tool: string } | { type: 'hand' }

export interface RawRecipe {
  source: string
  output: string
  outputQty: number
  inputs: Array<{ template: string; qty: number }>
  stations: Array<{ station: StationRef; time: number }>
}

export interface GameData {
  templates: Map<string, Template>
  display: Map<string, DisplayInfo>
  recipes: RawRecipe[]
  /** Build cost of structures and vehicles, keyed by the built template. */
  buildCosts: Map<string, Array<{ template: string; qty: number }>>
  /** Item template → tools (EAnvilToolType names) of every resource node that drops it. */
  gatherTools: Map<string, Set<string>>
  /**
   * Structure template → its next tier and what upgrading to it costs (BPUpgradeCostDataTable).
   * Following `to` from a built template gives the whole chain: KeystoneT1 → T2 → T3.
   */
  upgrades: Map<string, { to: string; cost: Array<{ template: string; qty: number }> }>
  /** Built template → where its build site can be placed (only build sites whose placement could be read). */
  placements: Map<string, Placement>
  /** Item template → what eating it gives (BPFoodDataTable + its BP…FoodItemComponent). */
  food: Map<string, FoodStats>
  /** Template → maximum health (BPHealthDataTable): structures, vehicles, animals. */
  health: Map<string, number>
  /** Template → hours it lasts without upkeep (BPDecayDataTable); absent if it does not decay. */
  decayHours: Map<string, number>
  /** Armour item template → mitigation (BPArmourDataTable). */
  armour: Map<string, ArmourStats>
  /** Hand-held item template → combat/tool stats (BPEquipmentDataTable); only rows that deal damage. */
  equipment: Map<string, EquipmentStats>
  warnings: string[]
}

export interface ArmourStats {
  armor: number
  stabilityPercent: number
  temperaturePercent: number
}

export interface EquipmentStats {
  /** Damage of each attack (primary, secondary, tertiary), without the zero ones. */
  damage: number[]
  /** Tool effectiveness, 0–1 (only when below 1). */
  toolEffectiveness?: number
  durabilityLossPerUse?: number
  /** Minimum distance for ranged attacks (bows, spears, javelins). */
  minRangedDistance?: number
}

export interface FoodStats {
  /** Health regenerated per second, during `regenDuration` seconds. */
  regenPerSec: number
  regenDuration: number
  hungerRestored: number
  /** EAnvilFoodType name (Berries, Fish…); absent when the item has no food component or it is None. */
  foodType?: string
}

/** Build area indices in BuildSiteProxyComponent (deduced from the wiki: Oven → Homestead (Town) Tier 2). */
export const BUILD_AREA_HOMESTEAD_TOWN = 5
export const BUILD_AREA_HOMESTEAD_WILD = 6
/** Index of the homestead tier in `requiredTiers`. */
export const BUILD_TIER_HOMESTEAD = 9

export interface Placement {
  /** EAnvilBuildLocationType names without the prefix: Foundation, Landscape, RequiresEnclosure… */
  locations: string[]
  /** Build areas where it can be placed (indices, see BUILD_AREA_*). */
  areas: number[]
  /** Build area index → minimum tier. */
  tiers: Record<number, number>
}

export interface ExtractOptions {
  /** BuildSiteCost row name → build-site template name, for rows whose names do not match. */
  costRowAliases: Record<string, string>
  /** BPUpgradeCostDataTable row → structure template, for misspelled rows; null ignores the row. */
  upgradeRowAliases: Record<string, string | null>
  /** Structure → template it upgrades to, when the game does not link them and the name has no T number. */
  upgradeTo: Record<string, string>
}

export function extractGameData(pak: PakReader, options: ExtractOptions): GameData {
  const warnings: string[] = []
  const load = (path: string) => new Package(pak.read(path + '.uasset'), pak.read(path + '.uexp'))
  const files = pak.list()

  // ── Templates ──────────────────────────────────────────────────────────────
  const templates = new Map<string, Template>()
  for (const f of files) {
    const m = f.match(/^Anvil\/Content\/Blueprints\/((?:ItemTemplates|EntityTemplates)(?:\/[^/]+)*)\/([^/]+)\.uasset$/)
    if (!m) continue
    const [, folder, name] = m
    const kind: TemplateKind = folder.startsWith('ItemTemplates')
      ? 'item'
      : /BuildSites|Buildsites|Footprint|Husks|ComponentEntity/.test(folder)
        ? 'other'
        : folder.startsWith('EntityTemplates/Vehicles')
          ? 'vehicle'
          : folder.startsWith('EntityTemplates/Structures')
            ? 'structure'
            : 'other'
    const prev = templates.get(name)
    if (prev && prev.kind !== 'other' && kind !== 'other')
      warnings.push(`Dos plantillas con el mismo nombre "${name}": ${prev.folder} y ${folder}; se usa la primera`)
    if (!prev || prev.kind === 'other') templates.set(name, { name, path: f.slice(0, -'.uasset'.length), folder, kind })
  }

  /** Resolves an object reference (a `X_C` class import) to its template name. */
  const templateOf = (pkg: Package, index: number): string => {
    const cls = pkg.objectName(index)
    if (!cls) throw new Error(`${pkg.name}: referencia a objeto vacía (${index})`)
    return cls.replace(/_C$/, '')
  }

  // ── Display names and icons ────────────────────────────────────────────────
  // VisItems are keyed by the item's code name, which the item template's CDO also stores
  // (usually equal to the template name, but not always: FlaxSeed → ResourceFlaxSeed).
  const byCodeName = new Map<string, DisplayInfo>()
  for (const f of files) {
    if (!/^Anvil\/Content\/Blueprints\/VisItems\/.*\.uasset$/.test(f)) continue
    const pkg = load(f.slice(0, -'.uasset'.length))
    const cdo = pkg.exports.find((e) => e.objectName.startsWith('Default__'))
    if (!cdo) continue
    const data = pkg.exportReader(cdo).buf
    const texts = readTexts(data)
    const codeName = firstIdentifier(data)
    if (!codeName || !texts.length) continue
    byCodeName.set(codeName, { name: texts[0], description: texts[1], iconPath: iconOf(pkg) })
  }

  const display = new Map<string, DisplayInfo>()
  for (const t of templates.values()) {
    if (t.kind !== 'item') continue
    const pkg = load(t.path)
    const cdo = pkg.exports.find((e) => e.objectName.startsWith('Default__'))
    const codeName = cdo ? firstIdentifier(pkg.exportReader(cdo).buf) : undefined
    const info = (codeName && byCodeName.get(codeName)) || byCodeName.get(t.name)
    if (info) display.set(t.name, info)
  }

  /** Structures and vehicles take their name and icon from the BPVis actor their template imports. */
  const entityDisplay = (template: Template): DisplayInfo | undefined => {
    const pkg = load(template.path)
    const candidates = pkg.imports.filter(
      (i) => /^BPVis.*_C$/.test(i.objectName) && !/BuildSite|Component/i.test(i.objectName),
    )
    const vis = candidates.find((i) => i.objectName === `BPVis${template.name}_C`) ?? candidates[0]
    if (!vis) return undefined
    const visPath = gameToPak(pkg.importPath(vis.outerIndex))
    if (!pak.has(visPath + '.uasset')) return undefined
    const visPkg = load(visPath)
    const texts = readTexts(visPkg.uexp)
    return texts.length ? { name: texts[0], description: texts[1], iconPath: iconOf(visPkg) } : undefined
  }
  for (const t of templates.values()) {
    if ((t.kind === 'structure' || t.kind === 'vehicle') && !display.has(t.name)) {
      const info = entityDisplay(t)
      if (info) display.set(t.name, info)
    }
  }

  // ── Recipes ────────────────────────────────────────────────────────────────
  const recipes: RawRecipe[] = []
  const structure = (template: string): StationRef => ({ type: 'structure', template })

  const producible = load(CONTENT + DATA_TABLES + 'BPProducableItemDataTable')
  for (const [row, r] of readDataTable(producible, ProducableItemData)) {
    const stations = (r.requiredStructures as number[]).map((s) => structure(templateOf(producible, s)))
    const time = r.productionTime as number
    recipes.push({
      source: `ProducableItemData/${row}`,
      output: templateOf(producible, r.producedItem as number),
      outputQty: r.outputCount as number,
      inputs: quantities(producible, r.inputItems, templateOf),
      stations: (stations.length ? stations : [{ type: 'hand' } as StationRef]).map((station) => ({ station, time })),
    })
  }

  const cooking = load(CONTENT + DATA_TABLES + 'BPCookingRecipeDataTable')
  for (const [row, r] of readDataTable(cooking, CookingRecipeData)) {
    const time = r.cookDurationSec as number
    const stations = (r.requiredStructures as number[]).map((s) => ({ station: structure(templateOf(cooking, s)), time }))
    for (const out of quantities(cooking, r.outputItems, templateOf)) {
      recipes.push({
        source: `CookingRecipeData/${row}`,
        output: out.template,
        outputQty: out.qty,
        inputs: quantities(cooking, r.inputItems, templateOf),
        stations,
      })
    }
  }

  const toolStation = (value: number): StationRef[] => {
    const tool = TOOL_TYPES[value]
    if (tool === undefined) throw new Error(`Herramienta desconocida (EAnvilToolType ${value})`)
    return tool === 'None' || tool === 'Hands' ? [] : [{ type: 'tool', tool }]
  }

  /** Structure template → the template it upgrades to (UpgradeProxyComponent). */
  const upgradeLinks = new Map<string, string>()
  for (const t of templates.values()) {
    if (t.kind !== 'structure') continue
    const pkg = load(t.path)
    for (const [i, exp] of pkg.exports.entries()) {
      const cls = pkg.className(i + 1)
      const station = structure(t.name)
      if (cls === 'HitConverterProxyComponent') {
        const c = readStruct(pkg.exportReader(exp), pkg, HitConverterProxyComponent)
        const stations = [station, ...toolStation(c.requiredTool as number)].map((s) => ({ station: s, time: 0 }))
        for (const out of c.outputs as Array<Record<string, unknown>>) {
          for (const input of out.inputList as Array<Record<string, number>>) {
            recipes.push({
              source: `HitConverter/${t.name}`,
              output: templateOf(pkg, out.outputItem as number),
              outputQty: Math.max(1, input.outputCount) * Math.max(1, input.outputStackSize),
              inputs: [{ template: templateOf(pkg, input.inputItem), qty: 1 }],
              stations,
            })
          }
        }
      } else if (cls === 'AnvilProxyComponent') {
        const c = readStruct(pkg.exportReader(exp), pkg, AnvilProxyComponent)
        const stations = [station, ...toolStation(c.requiredTool as number)].map((s) => ({ station: s, time: 0 }))
        for (const r of c.recipes as Array<Record<string, number>>) {
          recipes.push({
            source: `Anvil/${t.name}`,
            output: templateOf(pkg, r.outputItem),
            outputQty: 1,
            inputs: [{ template: templateOf(pkg, r.inputItem), qty: 1 }],
            stations,
          })
        }
      } else if (cls === 'UpgradeProxyComponent') {
        const c = readStruct(pkg.exportReader(exp), pkg, UpgradeProxyComponent, true)
        if (c.upgradeTo) upgradeLinks.set(t.name, templateOf(pkg, c.upgradeTo as number))
      } else if (cls === 'GrainMillProxyComponent') {
        const c = readStruct(pkg.exportReader(exp), pkg, GrainMillProxyComponent, true)
        for (const r of c.recipes as Array<Record<string, unknown>>) {
          const [out] = quantities(pkg, [r.outputItem], templateOf)
          recipes.push({
            source: `GrainMill/${t.name}`,
            output: out.template,
            outputQty: out.qty,
            inputs: quantities(pkg, r.inputItems, templateOf),
            stations: [{ station, time: r.productionDuration as number }],
          })
        }
      }
    }
  }

  // ── Build costs (structures and vehicles) ──────────────────────────────────
  const buildCosts = new Map<string, Array<{ template: string; qty: number }>>()
  const placements: GameData['placements'] = new Map()
  const costTable = load(CONTENT + DATA_TABLES + 'BPBuildSiteCostDataTable')
  const costRows = new Map<string, Record<string, unknown>>()
  for (const [row, r] of readDataTable(costTable, BuildSiteCostData)) {
    const target = options.costRowAliases[row] ?? row
    costRows.set(target.toLowerCase(), r)
  }
  /** Placement rules of a build site: surfaces, build areas and the tier each area needs. */
  function readPlacement(pkg: Package, siteName: string) {
    const exp = pkg.exports.find((e) => e.objectName === 'BuildSiteProxyComponent_0')
    if (!exp) return
    try {
      const c = readStruct(pkg.exportReader(exp), pkg, BuildSiteProxyComponent, true)
      const built = c.builtTemplate ? templateOf(pkg, c.builtTemplate as number) : null
      const flags = c.allowedAreas as Record<string, number>
      const tiers = c.requiredTiers as Record<string, number>
      if (!built || !Object.keys(flags).length) return
      placements.set(built, {
        locations: (c.buildLocations as string[]).map((n) => n.replace(/^EAnvilBuildLocationType::/, '')),
        areas: Object.entries(flags).filter(([, v]) => v).map(([k]) => Number(k.slice(1))),
        tiers: Object.fromEntries(Object.entries(tiers).filter(([, v]) => v).map(([k, v]) => [Number(k.slice(1)), v])),
      })
    } catch (err) {
      warnings.push(`${siteName}: no se pudo leer dónde se construye (${(err as Error).message.slice(0, 120)})`)
    }
  }

  for (const f of files) {
    const m = f.match(/^(Anvil\/Content\/Blueprints\/EntityTemplates\/.*\/Build[Ss]ites\/(?:.*\/)?([^/]+))\.uasset$/)
    if (!m) continue
    const [, path, siteName] = m
    const pkg = load(path)
    readPlacement(pkg, siteName)
    const target = pkg.imports.find(
      (i) =>
        i.objectName.endsWith('_C') &&
        !/^Default__|^BPVis|^BPBase|Footprint_C$|BuildSite_C$|Buildsite_C$|Component/.test(i.objectName),
    )
    const row = costRows.get(siteName.toLowerCase())
    if (!target || !row) continue
    const built = target.objectName.replace(/_C$/, '')
    const cost = BUILD_COST_COLUMNS.map((col) => ({ template: col, qty: row[col] as number })).filter((c) => c.qty > 0)
    buildCosts.set(built, cost)
  }

  // ── Gathering: which tool each resource node needs ─────────────────────────
  // The drops are the item classes the node's package imports (the drop list itself is not decoded).
  const gatherTools: GameData['gatherTools'] = new Map()
  for (const t of templates.values()) {
    if (t.kind !== 'other') continue
    const pkg = load(t.path)
    for (const [i, exp] of pkg.exports.entries()) {
      if (pkg.className(i + 1) !== 'ResourceProxyComponent') continue
      const c = readStruct(pkg.exportReader(exp), pkg, ResourceProxyComponent, true)
      const tool = TOOL_TYPES[c.requiredTool as number]
      if (tool === undefined) throw new Error(`${t.name}: herramienta desconocida (EAnvilToolType ${c.requiredTool})`)
      for (const imp of pkg.imports) {
        const drop = imp.objectName.replace(/_C$/, '')
        if (imp.objectName.endsWith('_C') && templates.get(drop)?.kind === 'item') {
          const set = gatherTools.get(drop) ?? new Set<string>()
          set.add(tool)
          gatherTools.set(drop, set)
        }
      }
    }
  }

  // ── Upgrades (structure tiers) ────────────────────────────────────────────
  // Rows are named after the tier being upgraded, written without the underscore some templates
  // have (FamilyCenterWallFlatStraight_T1 → row FamilyCenterWallFlatStraightT1).
  const flat = (name: string) => name.replace(/_/g, '').toLowerCase()
  const structureByFlat = new Map<string, string>()
  for (const t of templates.values()) if (t.kind === 'structure') structureByFlat.set(flat(t.name), t.name)
  const upgrades: GameData['upgrades'] = new Map()
  const upgradeTable = load(CONTENT + DATA_TABLES + 'BPUpgradeCostDataTable')
  for (const [row, r] of readDataTable(upgradeTable, UpgradeCostData)) {
    const alias = options.upgradeRowAliases[row]
    if (alias === null) continue // row for a structure that is not in the game
    const from = structureByFlat.get(flat(alias ?? row))
    if (!from) {
      warnings.push(`Mejora "${row}": no hay ninguna estructura con ese nombre`)
      continue
    }
    // The template says which tier it upgrades to; without that link, the next T number by name.
    const byName = (() => {
      const m = from.match(/^(.*?)(_?)T(\d)$/)
      return m ? structureByFlat.get(flat(`${m[1]}T${Number(m[3]) + 1}`)) : undefined
    })()
    const to = upgradeLinks.get(from) ?? options.upgradeTo[from] ?? byName
    if (!to) {
      warnings.push(`Mejora "${row}": no se sabe a qué estructura mejora`)
      continue
    }
    const cost = UPGRADE_COST_COLUMNS.map((col) => ({ template: col, qty: r[col] as number })).filter((c) => c.qty > 0)
    if (cost.length) upgrades.set(from, { to, cost })
  }

  // ── Food: health regeneration, hunger and food group ─────────────────────────
  const food: GameData['food'] = new Map()
  const foodTable = load(CONTENT + DATA_TABLES + 'BPFoodDataTable')
  for (const [row, r] of readDataTable(foodTable, FoodData)) {
    const t = templates.get(row)
    if (!t || t.kind !== 'item') {
      warnings.push(`Comida "${row}": no hay ningún item con ese nombre`)
      continue
    }
    const stats: FoodStats = {
      regenPerSec: r.regenPerSec as number,
      regenDuration: r.regenDuration as number,
      hungerRestored: r.hungerRestored as number,
    }
    // The food group lives in the CDO of the BP…FoodItemComponent the item template imports.
    const comp = load(t.path).imports.find((i) => /FoodItemComponent_C$/.test(i.objectName) && !i.objectName.startsWith('Default__'))
    const compPath = comp && CONTENT + 'Blueprints/ItemComponents/FoodItemComponent/' + comp.objectName.replace(/_C$/, '')
    if (compPath && pak.has(compPath + '.uasset')) {
      const pkg = load(compPath)
      const cdo = pkg.exports.find((e) => e.objectName === `Default__${comp!.objectName}`)
      if (cdo) {
        const c = readStruct(pkg.exportReader(cdo), pkg, FoodItemComponent)
        const type = FOOD_TYPES[c.foodType as number]
        if (type === undefined) throw new Error(`${comp!.objectName}: tipo de comida desconocido (EAnvilFoodType ${c.foodType})`)
        if (type !== 'None') stats.foodType = type
      }
    }
    food.set(row, stats)
  }

  // ── Combat and durability stats ──────────────────────────────────────────────
  const health: GameData['health'] = new Map()
  for (const [row, r] of readDataTable(load(CONTENT + DATA_TABLES + 'BPHealthDataTable'), HealthData))
    if ((r.maxHealth as number) > 0) health.set(row, Math.round(r.maxHealth as number))

  const decayHours: GameData['decayHours'] = new Map()
  for (const [row, r] of readDataTable(load(CONTENT + DATA_TABLES + 'BPDecayDataTable'), DecayData))
    if (r.decays && (r.decayHours as number) > 0) decayHours.set(row, r.decayHours as number)

  const armour: GameData['armour'] = new Map()
  for (const [row, r] of readDataTable(load(CONTENT + DATA_TABLES + 'BPArmourDataTable'), ArmourData))
    armour.set(row, {
      armor: r.armorMitigation as number,
      stabilityPercent: r.stabilityMitigationPercent as number,
      temperaturePercent: r.temperatureMitigationPercent as number,
    })

  const equipment: GameData['equipment'] = new Map()
  for (const [row, r] of readDataTable(load(CONTENT + DATA_TABLES + 'BPEquipmentDataTable'), EquipmentData)) {
    const damage = [r.damage, r.secondaryDamage, r.tertiaryDamage].map(Number).filter((d) => d > 0)
    if (!damage.length) continue
    const stats: EquipmentStats = { damage }
    const eff = r.toolEffectiveness as number
    if (eff > 0 && eff < 1) stats.toolEffectiveness = Math.round(eff * 100) / 100
    if ((r.durabilityLossPerUse as number) > 0) stats.durabilityLossPerUse = Math.round((r.durabilityLossPerUse as number) * 10000) / 10000
    if ((r.minRangedDistance as number) > 0) stats.minRangedDistance = Math.round(r.minRangedDistance as number)
    equipment.set(row, stats)
  }

  return {
    templates, display, recipes, buildCosts, gatherTools, upgrades, placements, food,
    health, decayHours, armour, equipment, warnings,
  }
}

function quantities(pkg: Package, list: unknown, templateOf: (p: Package, i: number) => string) {
  return (list as Array<{ item: number; quantity: number }>).map((q) => ({ template: templateOf(pkg, q.item), qty: q.quantity }))
}

/** `/Game/Foo/Bar` → `Anvil/Content/Foo/Bar`. */
function gameToPak(path: string): string {
  return path.replace(/^\/Game\//, CONTENT)
}

/** Icon texture referenced by a Vis package: the first Texture2D import under /Game/Textures/UI. */
function iconOf(pkg: Package): string | undefined {
  const textures = pkg.importsOfClass('Texture2D').map((t) => t.path.split('.')[0])
  const ui = textures.filter((t) => t.startsWith('/Game/Textures/UI/'))
  const pick = ui.find((t) => /\/Icon[^/]*$/.test(t)) ?? ui[0]
  return pick ? gameToPak(pick) : undefined
}

/**
 * Source strings of every FText in a buffer. Cooked FTexts carry a 32-hex-digit key followed by
 * the source string: `int32 33, "<key>\0", FString source`.
 */
function readTexts(buf: Buffer): string[] {
  const texts: string[] = []
  for (let i = 0; i + 41 < buf.length; i++) {
    if (buf.readInt32LE(i) !== 33 || buf[i + 36] !== 0) continue
    if (!/^[0-9A-F]{32}$/.test(buf.toString('latin1', i + 4, i + 36))) continue
    const len = buf.readInt32LE(i + 37)
    const start = i + 41
    let text: string
    if (len > 0 && start + len <= buf.length) text = buf.toString('utf8', start, start + len - 1)
    else if (len < 0 && start - len * 2 <= buf.length) text = buf.toString('utf16le', start, start - len * 2 - 2)
    else continue
    if (text.trim()) texts.push(text.trim())
    i = start + Math.abs(len) * (len < 0 ? 2 : 1) - 1
  }
  return texts
}

/** First FString in the buffer that looks like an identifier (the VisItem's item code name). */
function firstIdentifier(buf: Buffer): string | undefined {
  for (let i = 0; i + 5 < buf.length; i++) {
    const len = buf.readInt32LE(i)
    if (len < 3 || len > 64 || i + 4 + len > buf.length || buf[i + 3 + len] !== 0) continue
    const s = buf.toString('latin1', i + 4, i + 3 + len)
    if (/^[A-Z][A-Za-z0-9_]+$/.test(s)) return s
  }
  return undefined
}
