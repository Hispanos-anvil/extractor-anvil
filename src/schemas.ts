/**
 * Layouts of the game's native structs, as property index → field.
 *
 * Field names come from the reflection strings in Anvil-Win64-Shipping.exe (declaration order);
 * the ones marked "inferred" could not be named there and were deduced from the data.
 * Indices that are not listed must always be absent or zero — otherwise extraction aborts.
 */
import type { Schema } from './unversioned.ts'

/** `{ item, qty }` pair used by recipe inputs/outputs. */
export const ItemQuantity: Schema = {
  name: 'ItemQuantity',
  fields: {
    0: { name: 'item', type: 'object' },
    2: { name: 'quantity', type: 'int32' },
  },
}

/** Rows of BPProducableItemDataTable (workbenches, town workshop, …). */
export const ProducableItemData: Schema = {
  name: 'ProducableItemData',
  fields: {
    0: { name: 'producedItem', type: 'object' },
    1: { name: 'inputItems', type: { array: { struct: ItemQuantity } } },
    2: { name: 'allowPublicInputItems', type: 'bool' },
    3: { name: 'productionTime', type: 'float' },
    4: { name: 'outputCount', type: 'uint8' },
    5: { name: 'requiresResearch', type: 'bool' },
    6: { name: 'crateProducedItems', type: 'bool' },
    7: { name: 'makePublic', type: 'bool' },
    /** Known from the start: craftable from the inventory, without a station. */
    8: { name: 'isDefaultRecipe', type: 'bool' },
    10: { name: 'requiredStructures', type: { array: 'object' } },
  },
}

/** Rows of BPCookingRecipeDataTable (furnace, hearth, oven, heating vat…). */
export const CookingRecipeData: Schema = {
  name: 'CookingRecipeData',
  fields: {
    0: { name: 'inputItems', type: { array: { struct: ItemQuantity } } },
    1: { name: 'outputItems', type: { array: { struct: ItemQuantity } } },
    2: { name: 'cookDurationSec', type: 'float' },
    3: { name: 'targetNormalizedTemperature', type: 'float' },
    4: { name: 'requiredStructures', type: { array: 'object' } },
  },
}

/** Columns of BuildSiteCostData, in declaration order; each is a uint16 quantity of that item template. */
export const BUILD_COST_COLUMNS = [
  'RoadMaterial', 'ResourceBranches', 'ProcessedWood', 'ProcessedStone', 'ProcessedIron', 'ReinforcedWood',
  'ResourceFibre', 'AnimalFat', 'AnimalBones', 'ProcessedLeather', 'ResourceStoneFragments', 'ProcessedWoodHard',
  'ProcessedWoodLong', 'Nails', 'Mortar', 'Gravel', 'ProcessedSteel', 'ResourceFibreHeavy', 'ProcessedBronze',
  'ProcessedFlax', 'ProcessedLead', 'ProcessedResin', 'ProcessedThickLeather', 'AnimalRope',
]

export const BuildSiteCostData: Schema = {
  name: 'BuildSiteCostData',
  fields: Object.fromEntries(BUILD_COST_COLUMNS.map((name, i) => [i, { name, type: 'uint16' as const }])),
}

/**
 * Columns of UpgradeCostData (BPUpgradeCostDataTable): cost of upgrading a structure from the tier
 * named by the row to the next one. Order taken from the struct's property list in the executable
 * (the names are deduplicated there, so they do not appear next to the struct name).
 */
export const UPGRADE_COST_COLUMNS = [
  'ResourceBranches', 'ProcessedWood', 'ProcessedStone', 'ProcessedIron', 'Silver', 'ReinforcedWood',
  'AnimalFat', 'AnimalBones', 'ProcessedLeather', 'Mortar', 'Gravel', 'ResourceFibre', 'ResourceStoneFragments',
  'ProcessedWoodHard', 'Nails', 'ProcessedSteel', 'ResourceFibreHeavy', 'ProcessedBronze', 'ProcessedFlax',
  'ProcessedLead', 'ProcessedResin', 'ProcessedThickLeather',
]

export const UpgradeCostData: Schema = {
  name: 'UpgradeCostData',
  fields: Object.fromEntries(UPGRADE_COST_COLUMNS.map((name, i) => [i, { name, type: 'uint16' as const }])),
}

/** Flags or tiers per build area, one byte each (indices: see BUILD_AREA_* in gamedata.ts). */
const BuildAreaBytes: Schema = {
  name: 'BuildAreaBytes',
  fields: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, { name: `a${i}`, type: 'uint8' as const }])),
}

/**
 * Where a build site can be placed. Read with `partial`: only the leading properties are needed.
 * Field names are deduced by comparing with the wiki (Oven: "Homestead (Town) Tier 2", inside a building).
 */
export const BuildSiteProxyComponent: Schema = {
  name: 'BuildSiteProxyComponent',
  fields: {
    0: { name: 'builtTemplate', type: 'object' },
    /** EAnvilBuildLocationType names: Foundation, Landscape, RequiresEnclosure… */
    1: { name: 'buildLocations', type: { array: 'name' } },
    3: { name: 'allowedAreas', type: { struct: BuildAreaBytes } }, // inferred
    4: { name: 'requiredTiers', type: { struct: BuildAreaBytes } }, // inferred
  },
}

/** Read with `partial`: only the next-tier template (property 0) is needed. */
export const UpgradeProxyComponent: Schema = {
  name: 'UpgradeProxyComponent',
  fields: {
    0: { name: 'upgradeTo', type: 'object' },
  },
}

/** One accepted input of a hit converter (smashing plate, sawbuck, carving station). */
const HitConverterInput: Schema = {
  name: 'HitConverterInput',
  fields: {
    0: { name: 'inputItem', type: 'object' },
    2: { name: 'outputCount', type: 'int32' }, // inferred
    3: { name: 'outputStackSize', type: 'int32' }, // inferred
    4: { name: 'hitsRequired', type: 'int32' }, // inferred
    5: { name: 'outputScalesWithInputStackSize', type: 'bool' },
  },
}

const HitConverterOutput: Schema = {
  name: 'HitConverterOutput',
  fields: {
    0: { name: 'outputItem', type: 'object' },
    2: { name: 'inputList', type: { array: { struct: HitConverterInput } } },
    3: { name: 'inputListVisVar', type: 'int32' },
  },
}

export const HitConverterProxyComponent: Schema = {
  name: 'HitConverterProxyComponent',
  fields: {
    0: { name: 'outputs', type: { array: { struct: HitConverterOutput } } },
    1: { name: 'requiredTool', type: 'int32' }, // EAnvilToolType
  },
}

/** Anvil (heated ingots) and stone anvil (cold ingots). */
const AnvilRecipe: Schema = {
  name: 'AnvilRecipe',
  fields: {
    0: { name: 'inputItem', type: 'object' },
    2: { name: 'outputItem', type: 'object' },
    4: { name: 'hitsRequired', type: 'int32' }, // inferred
    5: { name: 'unknownFloat', type: 'float' }, // inferred: only on the iron anvil
  },
}

export const AnvilProxyComponent: Schema = {
  name: 'AnvilProxyComponent',
  fields: {
    0: { name: 'requiresHeatedInput', type: 'bool' }, // inferred
    1: { name: 'recipes', type: { array: { struct: AnvilRecipe } } },
    2: { name: 'requiredTool', type: 'int32' }, // EAnvilToolType
  },
}

const GrainMillRecipe: Schema = {
  name: 'GrainMillRecipe',
  fields: {
    0: { name: 'inputItems', type: { array: { struct: ItemQuantity } } },
    1: { name: 'outputItem', type: { struct: ItemQuantity } }, // a single struct, not an array
    2: { name: 'productionDuration', type: 'float' },
    3: { name: 'targetCoarseness', type: 'float' },
  },
}

/** Read with `partial`: only the recipe list (property 0) is needed. */
export const GrainMillProxyComponent: Schema = {
  name: 'GrainMillProxyComponent',
  fields: {
    0: { name: 'recipes', type: { array: { struct: GrainMillRecipe } } },
  },
}

/**
 * Resource nodes (trees, rocks, ore veins, animal carcasses, fishing spots…). Read with `partial`:
 * only the required tool is needed; the drop list (#8 onwards) is taken from the package imports.
 * #0–#2 are small enums of unknown meaning (deduced: always single bytes).
 */
export const ResourceProxyComponent: Schema = {
  name: 'ResourceProxyComponent',
  fields: {
    0: { name: 'unknown0', type: 'uint8' },
    1: { name: 'unknown1', type: 'uint8' },
    2: { name: 'unknown2', type: 'uint8' },
    3: { name: 'requiredTool', type: 'uint8' }, // EAnvilToolType
  },
}

/** EAnvilToolType, in declaration order (from the executable). */
export const TOOL_TYPES = [
  'None', 'Hands', 'Hammer', 'Axe', 'AxeT2', 'AxeT3', 'Hoe', 'Scythe', 'Pickaxe', 'PickaxeT2',
  'FishingPole', 'WeakAxe', 'WeakPickAxe', 'Knife', 'KnifeT2', 'KnifeT3',
]

/**
 * Rows of BPFoodDataTable (row = item template): what eating it gives.
 * `regenPerSec` is health regenerated per second during `regenDuration` seconds.
 */
export const FoodData: Schema = {
  name: 'FoodData',
  fields: {
    0: { name: 'regenDuration', type: 'float' },
    1: { name: 'regenPerSec', type: 'float' },
    2: { name: 'hungerRestored', type: 'float' },
  },
}

/** CDO of the item's `BP…FoodItemComponent`: food group (shares the eating cooldown) and spoilage. */
export const FoodItemComponent: Schema = {
  name: 'FoodItemComponent',
  fields: {
    0: { name: 'foodType', type: 'uint8' }, // EAnvilFoodType
    1: { name: 'doesSpoil', type: 'bool' },
    2: { name: 'spoilagePerSec', type: 'float' },
  },
}

/** EAnvilFoodType, in declaration order (from the reflection strings of the executable). */
export const FOOD_TYPES = ['None', 'Berries', 'Fish', 'Produce', 'Wheat', 'MeatDeer', 'MeatBoar', 'MeatCommon'] as const

/** Rows of BPHealthDataTable (row = template, also build sites and animals): maximum health. */
export const HealthData: Schema = {
  name: 'HealthData',
  fields: {
    0: { name: 'maxHealth', type: 'float' }, // inferred: the only field; Homestead Keystone T1/T2/T3 = 300/500/800
  },
}

/**
 * Rows of BPDecayDataTable (row = template): how long a structure or vehicle lasts without upkeep.
 * Field names inferred from the data (the struct's names are deduplicated in the executable).
 */
export const DecayData: Schema = {
  name: 'DecayData',
  fields: {
    0: { name: 'decays', type: 'bool' }, // inferred: 0 only in two rows
    1: { name: 'rate', type: 'float' }, // inferred: 1 almost everywhere; meaning unknown, not exported
    2: { name: 'decayHours', type: 'float' }, // inferred: 24/48/72 h, matches the wiki's "Decay (hours)"
  },
}

/** Rows of BPArmourDataTable (row = armour item template). Names from the executable. */
export const ArmourData: Schema = {
  name: 'ArmourData',
  fields: {
    0: { name: 'armorMitigation', type: 'uint8' },
    1: { name: 'stabilityMitigationPercent', type: 'uint8' },
    2: { name: 'temperatureMitigationPercent', type: 'uint8' },
  },
}

/**
 * Rows of BPEquipmentDataTable (row = item template held in hand: weapons, tools, resources…).
 * Several names are deduplicated in the executable, so only the fields that could be identified are
 * named; the rest keep a placeholder name and are not exported. Indices 10 and 11 are always zero.
 */
export const EquipmentData: Schema = {
  name: 'EquipmentData',
  fields: {
    0: { name: 'durabilityLossPerUse', type: 'float' },
    1: { name: 'minRangedDistance', type: 'float' }, // bows 300, spears/javelin 450
    2: { name: 'unknown2', type: 'float' },
    3: { name: 'unknown3', type: 'float' },
    4: { name: 'unknown4', type: 'float' },
    5: { name: 'unknown5', type: 'float' },
    6: { name: 'damage', type: 'uint8' }, // inferred: Iron Short Sword 35, Iron Knife 25 (as in the wiki)
    7: { name: 'secondaryDamage', type: 'uint8' },
    8: { name: 'tertiaryDamage', type: 'uint8' },
    9: { name: 'unknown9', type: 'float' },
    12: { name: 'unknown12', type: 'float' },
    13: { name: 'toolEffectiveness', type: 'float' }, // inferred: 0.5/0.66/0.75/0.8/1, the wiki's "Effectiveness"
    14: { name: 'unknown14', type: 'float' },
    15: { name: 'unknown15', type: 'float' },
    16: { name: 'unknown16', type: 'float' },
    17: { name: 'unknown17', type: 'float' },
    18: { name: 'unknown18', type: 'float' },
    19: { name: 'unknown19', type: 'float' },
    20: { name: 'unknown20', type: 'float' },
  },
}
