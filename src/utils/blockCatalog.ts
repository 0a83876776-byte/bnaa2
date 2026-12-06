export interface BlockVisualSpec {
  id: string;
  baseColor: string;
  secondaryColor: string;
  accentColor: string;
  pattern:
    | 'concrete'
    | 'wool'
    | 'prismarine'
    | 'wart'
    | 'stripped_log'
    | 'end_stone'
    | 'clay'
    | 'sandstone'
    | 'bone'
    | 'obsidian'
    | 'stone'
    | 'metal'
    | 'wood'
    | 'glass';
  roughness: number;
  metalness: number;
  emissive?: string;
  emissiveIntensity?: number;
}

const KNOWN_BLOCKS: Record<string, Omit<BlockVisualSpec, 'id'>> = {
  'minecraft:black_concrete': {
    baseColor: '#13161b',
    secondaryColor: '#0e1015',
    accentColor: '#1b2028',
    pattern: 'concrete',
    roughness: 0.88,
    metalness: 0.04,
  },
  'minecraft:black_wool': {
    baseColor: '#1d1f26',
    secondaryColor: '#14161c',
    accentColor: '#282b34',
    pattern: 'wool',
    roughness: 0.96,
    metalness: 0.0,
  },
  'minecraft:dark_prismarine': {
    baseColor: '#2a584b',
    secondaryColor: '#1f4238',
    accentColor: '#3a7262',
    pattern: 'prismarine',
    roughness: 0.56,
    metalness: 0.14,
  },
  'minecraft:warped_wart_block': {
    baseColor: '#147775',
    secondaryColor: '#0e5d5e',
    accentColor: '#229a94',
    pattern: 'wart',
    roughness: 0.78,
    metalness: 0.05,
  },
  'minecraft:stripped_warped_stem': {
    baseColor: '#348982',
    secondaryColor: '#266d68',
    accentColor: '#48a59c',
    pattern: 'stripped_log',
    roughness: 0.72,
    metalness: 0.04,
  },
  'minecraft:end_stone': {
    baseColor: '#dcd9a4',
    secondaryColor: '#c8c387',
    accentColor: '#ece9bc',
    pattern: 'end_stone',
    roughness: 0.86,
    metalness: 0.02,
  },
  'minecraft:stripped_birch_log': {
    baseColor: '#c7b278',
    secondaryColor: '#b39d64',
    accentColor: '#d9c68d',
    pattern: 'stripped_log',
    roughness: 0.74,
    metalness: 0.02,
  },
  'minecraft:clay': {
    baseColor: '#9ca3b0',
    secondaryColor: '#88909e',
    accentColor: '#afb6c2',
    pattern: 'clay',
    roughness: 0.82,
    metalness: 0.04,
  },
  'minecraft:smooth_sandstone': {
    baseColor: '#e2d2a0',
    secondaryColor: '#d4c28d',
    accentColor: '#eee0b4',
    pattern: 'sandstone',
    roughness: 0.78,
    metalness: 0.02,
  },
  'minecraft:cyan_concrete': {
    baseColor: '#157788',
    secondaryColor: '#106373',
    accentColor: '#1d8fa2',
    pattern: 'concrete',
    roughness: 0.85,
    metalness: 0.06,
  },
  'minecraft:bone_block': {
    baseColor: '#e2dfd0',
    secondaryColor: '#cbc7b3',
    accentColor: '#f1efe3',
    pattern: 'bone',
    roughness: 0.7,
    metalness: 0.04,
  },
  'minecraft:obsidian': {
    baseColor: '#1b1429',
    secondaryColor: '#0e0a18',
    accentColor: '#3c2a63',
    pattern: 'obsidian',
    roughness: 0.34,
    metalness: 0.28,
  },
  'minecraft:light_blue_wool': {
    baseColor: '#40b5db',
    secondaryColor: '#2d9bc2',
    accentColor: '#69d0ef',
    pattern: 'wool',
    roughness: 0.62,
    metalness: 0.04,
    emissive: '#1d89ab',
    emissiveIntensity: 0.32,
  },
  'minecraft:sculk': {
    baseColor: '#0d2229',
    secondaryColor: '#08171d',
    accentColor: '#19b4b4',
    pattern: 'wart',
    roughness: 0.65,
    metalness: 0.12,
  },
  'minecraft:stone': {
    baseColor: '#7d8084',
    secondaryColor: '#696c70',
    accentColor: '#94979b',
    pattern: 'stone',
    roughness: 0.86,
    metalness: 0.03,
  },
  'minecraft:smooth_stone': {
    baseColor: '#a3a5a8',
    secondaryColor: '#8d9094',
    accentColor: '#b8babe',
    pattern: 'concrete',
    roughness: 0.72,
    metalness: 0.05,
  },
  'minecraft:polished_andesite': {
    baseColor: '#85888b',
    secondaryColor: '#707377',
    accentColor: '#9ca0a4',
    pattern: 'metal',
    roughness: 0.64,
    metalness: 0.08,
  },
  'minecraft:polished_diorite': {
    baseColor: '#c4c5c7',
    secondaryColor: '#a8aaae',
    accentColor: '#dcdddf',
    pattern: 'metal',
    roughness: 0.6,
    metalness: 0.08,
  },
  'minecraft:polished_blackstone': {
    baseColor: '#36333b',
    secondaryColor: '#25222a',
    accentColor: '#4a4652',
    pattern: 'metal',
    roughness: 0.54,
    metalness: 0.14,
  },
  'minecraft:polished_blackstone_bricks': {
    baseColor: '#2f2c34',
    secondaryColor: '#1f1c23',
    accentColor: '#443f4c',
    pattern: 'prismarine',
    roughness: 0.62,
    metalness: 0.12,
  },
  'minecraft:cracked_stone_bricks': {
    baseColor: '#76787c',
    secondaryColor: '#4e5054',
    accentColor: '#8f9296',
    pattern: 'prismarine',
    roughness: 0.88,
    metalness: 0.03,
  },
  'minecraft:basalt': {
    baseColor: '#525158',
    secondaryColor: '#3c3b42',
    accentColor: '#686770',
    pattern: 'stripped_log',
    roughness: 0.84,
    metalness: 0.06,
  },
  'minecraft:polished_basalt': {
    baseColor: '#616068',
    secondaryColor: '#47464e',
    accentColor: '#787780',
    pattern: 'stripped_log',
    roughness: 0.68,
    metalness: 0.1,
  },
  'minecraft:ochre_froglight': {
    baseColor: '#f5e19a',
    secondaryColor: '#dfc26b',
    accentColor: '#fff5cc',
    pattern: 'glass',
    roughness: 0.35,
    metalness: 0.05,
    emissive: '#f5b841',
    emissiveIntensity: 0.6,
  },
  'minecraft:stone_bricks': {
    baseColor: '#7a7d82',
    secondaryColor: '#5c5f65',
    accentColor: '#92959b',
    pattern: 'prismarine',
    roughness: 0.84,
    metalness: 0.04,
  },
  'minecraft:cobblestone': {
    baseColor: '#6f7276',
    secondaryColor: '#55585c',
    accentColor: '#8c8f94',
    pattern: 'end_stone',
    roughness: 0.9,
    metalness: 0.02,
  },
  'minecraft:deepslate': {
    baseColor: '#4c4f54',
    secondaryColor: '#3c3f44',
    accentColor: '#61656c',
    pattern: 'stone',
    roughness: 0.84,
    metalness: 0.06,
  },
  'minecraft:deepslate_bricks': {
    baseColor: '#44474d',
    secondaryColor: '#303338',
    accentColor: '#585c63',
    pattern: 'prismarine',
    roughness: 0.8,
    metalness: 0.06,
  },
  'minecraft:white_concrete': {
    baseColor: '#d4d8da',
    secondaryColor: '#c0c6c8',
    accentColor: '#e4e8e9',
    pattern: 'concrete',
    roughness: 0.86,
    metalness: 0.03,
  },
  'minecraft:gray_concrete': {
    baseColor: '#393d41',
    secondaryColor: '#2f3337',
    accentColor: '#4a4f54',
    pattern: 'concrete',
    roughness: 0.86,
    metalness: 0.04,
  },
  'minecraft:light_gray_concrete': {
    baseColor: '#828688',
    secondaryColor: '#717577',
    accentColor: '#95999b',
    pattern: 'concrete',
    roughness: 0.86,
    metalness: 0.03,
  },
  'minecraft:oak_planks': {
    baseColor: '#a6854d',
    secondaryColor: '#8d6f3d',
    accentColor: '#bd9a5e',
    pattern: 'wood',
    roughness: 0.78,
    metalness: 0.02,
  },
  'minecraft:spruce_planks': {
    baseColor: '#735332',
    secondaryColor: '#5c4125',
    accentColor: '#8a6641',
    pattern: 'wood',
    roughness: 0.78,
    metalness: 0.02,
  },
  'minecraft:dark_oak_planks': {
    baseColor: '#442c17',
    secondaryColor: '#34200f',
    accentColor: '#573a20',
    pattern: 'wood',
    roughness: 0.8,
    metalness: 0.02,
  },
  'minecraft:oak_log': {
    baseColor: '#6d5434',
    secondaryColor: '#523d23',
    accentColor: '#856944',
    pattern: 'stripped_log',
    roughness: 0.84,
    metalness: 0.02,
  },
  'minecraft:spruce_log': {
    baseColor: '#3f2c19',
    secondaryColor: '#2d1e10',
    accentColor: '#543b24',
    pattern: 'stripped_log',
    roughness: 0.84,
    metalness: 0.02,
  },
  'minecraft:oak_leaves': {
    baseColor: '#4b7d31',
    secondaryColor: '#376121',
    accentColor: '#629c43',
    pattern: 'wart',
    roughness: 0.88,
    metalness: 0.0,
  },
  'minecraft:grass_block': {
    baseColor: '#639c44',
    secondaryColor: '#4e7e34',
    accentColor: '#7cb859',
    pattern: 'wool',
    roughness: 0.9,
    metalness: 0.0,
  },
  'minecraft:dirt': {
    baseColor: '#855f42',
    secondaryColor: '#6c4b32',
    accentColor: '#9c7354',
    pattern: 'stone',
    roughness: 0.92,
    metalness: 0.0,
  },
  'minecraft:bricks': {
    baseColor: '#9b4f3d',
    secondaryColor: '#7e3b2c',
    accentColor: '#b96956',
    pattern: 'prismarine',
    roughness: 0.84,
    metalness: 0.02,
  },
  'minecraft:quartz_block': {
    baseColor: '#eae5da',
    secondaryColor: '#d9d3c6',
    accentColor: '#f6f3ec',
    pattern: 'sandstone',
    roughness: 0.62,
    metalness: 0.05,
  },
  'minecraft:iron_block': {
    baseColor: '#d8dadb',
    secondaryColor: '#c3c6c9',
    accentColor: '#eff1f2',
    pattern: 'metal',
    roughness: 0.3,
    metalness: 0.72,
  },
  'minecraft:gold_block': {
    baseColor: '#f2c849',
    secondaryColor: '#d4a62a',
    accentColor: '#ffdf78',
    pattern: 'metal',
    roughness: 0.26,
    metalness: 0.82,
  },
  'minecraft:glass': {
    baseColor: '#b9e3f0',
    secondaryColor: '#9bcfe0',
    accentColor: '#e2f6fc',
    pattern: 'glass',
    roughness: 0.14,
    metalness: 0.08,
  },
  'minecraft:glass_pane': {
    baseColor: '#b9e3f0',
    secondaryColor: '#9bcfe0',
    accentColor: '#e2f6fc',
    pattern: 'glass',
    roughness: 0.14,
    metalness: 0.08,
  },
  'minecraft:lantern': {
    baseColor: '#f5b841',
    secondaryColor: '#48505a',
    accentColor: '#ffe082',
    pattern: 'metal',
    roughness: 0.35,
    metalness: 0.4,
    emissive: '#f59e0b',
    emissiveIntensity: 0.55,
  },
  'minecraft:sea_lantern': {
    baseColor: '#a8e6e2',
    secondaryColor: '#7fc9c4',
    accentColor: '#e0fbf9',
    pattern: 'glass',
    roughness: 0.28,
    metalness: 0.1,
    emissive: '#5eead4',
    emissiveIntensity: 0.45,
  },
  'minecraft:glowstone': {
    baseColor: '#eab959',
    secondaryColor: '#c48f31',
    accentColor: '#ffe394',
    pattern: 'wart',
    roughness: 0.55,
    metalness: 0.05,
    emissive: '#d97706',
    emissiveIntensity: 0.45,
  },
  'minecraft:white_wool': {
    baseColor: '#e6e8ea',
    secondaryColor: '#cfd3d6',
    accentColor: '#f5f6f7',
    pattern: 'wool',
    roughness: 0.94,
    metalness: 0.0,
  },
  'minecraft:red_wool': {
    baseColor: '#a62a26',
    secondaryColor: '#861f1c',
    accentColor: '#c43b36',
    pattern: 'wool',
    roughness: 0.94,
    metalness: 0.0,
  },
  'minecraft:blue_wool': {
    baseColor: '#354399',
    secondaryColor: '#27337a',
    accentColor: '#4858b5',
    pattern: 'wool',
    roughness: 0.94,
    metalness: 0.0,
  },
};

/** Legacy MCEdit .schematic numeric ID + data -> Bedrock block ID */
export const LEGACY_BLOCK_ID_MAP: Record<number, (data: number) => string> = {
  0: () => 'minecraft:air',
  1: (d) => ['minecraft:stone', 'minecraft:granite', 'minecraft:polished_granite', 'minecraft:diorite', 'minecraft:polished_diorite', 'minecraft:andesite', 'minecraft:polished_andesite'][d] ?? 'minecraft:stone',
  2: () => 'minecraft:grass_block',
  3: () => 'minecraft:dirt',
  4: () => 'minecraft:cobblestone',
  5: (d) => ['minecraft:oak_planks', 'minecraft:spruce_planks', 'minecraft:birch_planks', 'minecraft:jungle_planks', 'minecraft:acacia_planks', 'minecraft:dark_oak_planks'][d] ?? 'minecraft:oak_planks',
  7: () => 'minecraft:bedrock',
  12: () => 'minecraft:sand',
  13: () => 'minecraft:gravel',
  17: (d) => ['minecraft:oak_log', 'minecraft:spruce_log', 'minecraft:birch_log', 'minecraft:jungle_log'][d & 3] ?? 'minecraft:oak_log',
  18: () => 'minecraft:oak_leaves',
  20: () => 'minecraft:glass',
  24: (d) => (d === 2 ? 'minecraft:smooth_sandstone' : 'minecraft:sandstone'),
  35: (d) => [
    'minecraft:white_wool', 'minecraft:orange_wool', 'minecraft:magenta_wool', 'minecraft:light_blue_wool',
    'minecraft:yellow_wool', 'minecraft:lime_wool', 'minecraft:pink_wool', 'minecraft:gray_wool',
    'minecraft:light_gray_wool', 'minecraft:cyan_wool', 'minecraft:purple_wool', 'minecraft:blue_wool',
    'minecraft:brown_wool', 'minecraft:green_wool', 'minecraft:red_wool', 'minecraft:black_wool',
  ][d & 15] ?? 'minecraft:white_wool',
  41: () => 'minecraft:gold_block',
  42: () => 'minecraft:iron_block',
  44: () => 'minecraft:stone_slab',
  45: () => 'minecraft:bricks',
  49: () => 'minecraft:obsidian',
  50: () => 'minecraft:torch',
  53: () => 'minecraft:oak_stairs',
  67: () => 'minecraft:stone_stairs',
  82: () => 'minecraft:clay',
  85: () => 'minecraft:oak_fence',
  89: () => 'minecraft:glowstone',
  95: () => 'minecraft:glass',
  98: () => 'minecraft:stone_bricks',
  102: () => 'minecraft:glass_pane',
  109: () => 'minecraft:stone_brick_stairs',
  121: () => 'minecraft:end_stone',
  155: () => 'minecraft:quartz_block',
  168: (d) => (d === 2 ? 'minecraft:dark_prismarine' : 'minecraft:prismarine'),
  169: () => 'minecraft:sea_lantern',
  216: () => 'minecraft:bone_block',
  251: (d) => [
    'minecraft:white_concrete', 'minecraft:orange_concrete', 'minecraft:magenta_concrete', 'minecraft:light_blue_concrete',
    'minecraft:yellow_concrete', 'minecraft:lime_concrete', 'minecraft:pink_concrete', 'minecraft:gray_concrete',
    'minecraft:light_gray_concrete', 'minecraft:cyan_concrete', 'minecraft:purple_concrete', 'minecraft:blue_concrete',
    'minecraft:brown_concrete', 'minecraft:green_concrete', 'minecraft:red_concrete', 'minecraft:black_concrete',
  ][d & 15] ?? 'minecraft:white_concrete',
};

const JAVA_TO_BEDROCK_ALIASES: Record<string, string> = {
  'minecraft:grass_block': 'minecraft:grass_block',
  'minecraft:bricks': 'minecraft:brick_block',
  'minecraft:oak_planks': 'minecraft:oak_planks',
  'minecraft:spruce_planks': 'minecraft:spruce_planks',
  'minecraft:birch_planks': 'minecraft:birch_planks',
  'minecraft:dark_oak_planks': 'minecraft:dark_oak_planks',
  'minecraft:stone_bricks': 'minecraft:stone_bricks',
  'minecraft:note_block': 'minecraft:noteblock',
  'minecraft:powered_rail': 'minecraft:golden_rail',
  'minecraft:terracotta': 'minecraft:hardened_clay',
  'minecraft:nether_bricks': 'minecraft:nether_brick',
};

export function normalizeBlockId(rawId: string): { blockId: string; stateSummary: string } {
  const trimmed = rawId.trim();
  const bracketIdx = trimmed.indexOf('[');
  let base = bracketIdx >= 0 ? trimmed.slice(0, bracketIdx) : trimmed;
  const stateRaw = bracketIdx >= 0 ? trimmed.slice(bracketIdx + 1, trimmed.endsWith(']') ? -1 : undefined) : '';

  base = base.toLowerCase();
  if (!base.includes(':')) {
    base = `minecraft:${base}`;
  }
  if (JAVA_TO_BEDROCK_ALIASES[base]) {
    // Keep readable modern name unless explicitly aliased for legacy Bedrock
    base = base === 'minecraft:bricks' ? 'minecraft:bricks' : JAVA_TO_BEDROCK_ALIASES[base];
  }
  return {
    blockId: base,
    stateSummary: stateRaw.trim(),
  };
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hslToHex(h: number, s: number, l: number): string {
  const sNorm = s / 100;
  const lNorm = l / 100;
  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lNorm - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function getBlockVisualSpec(blockId: string): BlockVisualSpec {
  const { blockId: normalized } = normalizeBlockId(blockId);
  const known = KNOWN_BLOCKS[normalized];
  if (known) {
    return { id: normalized, ...known };
  }

  const hash = hashString(normalized);
  const hue = hash % 360;
  const sat = normalized.includes('stone') || normalized.includes('slate') || normalized.includes('iron') ? 12 : 42;
  const light = normalized.includes('dark') || normalized.includes('black') || normalized.includes('deep') ? 26 : 52;

  let pattern: BlockVisualSpec['pattern'] = 'stone';
  if (normalized.includes('wool')) pattern = 'wool';
  else if (normalized.includes('concrete')) pattern = 'concrete';
  else if (normalized.includes('log') || normalized.includes('stem')) pattern = 'stripped_log';
  else if (normalized.includes('plank') || normalized.includes('wood') || normalized.includes('fence') || normalized.includes('stair')) pattern = 'wood';
  else if (normalized.includes('sand') || normalized.includes('quartz')) pattern = 'sandstone';
  else if (normalized.includes('glass')) pattern = 'glass';
  else if (normalized.includes('brick') || normalized.includes('prismarine')) pattern = 'prismarine';
  else if (normalized.includes('iron') || normalized.includes('copper') || normalized.includes('gold') || normalized.includes('lantern')) pattern = 'metal';

  return {
    id: normalized,
    baseColor: hslToHex(hue, sat, light),
    secondaryColor: hslToHex(hue, sat, Math.max(12, light - 10)),
    accentColor: hslToHex(hue, Math.min(80, sat + 6), Math.min(85, light + 10)),
    pattern,
    roughness: pattern === 'metal' ? 0.34 : pattern === 'wool' ? 0.94 : 0.8,
    metalness: pattern === 'metal' ? 0.7 : 0.04,
  };
}

export function formatBlockName(blockId: string): string {
  const { blockId: base } = normalizeBlockId(blockId);
  const raw = base.includes(':') ? base.split(':')[1] : base;
  return raw
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatStacks(count: number): string {
  if (count <= 0) return '0';
  const stacks = Math.floor(count / 64);
  const remainder = count % 64;
  if (stacks === 0) return `${remainder}`;
  if (remainder === 0) return `${stacks} st`;
  return `${stacks} st + ${remainder}`;
}

export function stripMinecraftFormatting(text: string): string {
  return text.replace(/§[0-9a-zA-Z]/g, '').trim();
}

const VANILLA_BEDROCK_BLOCK_TEXTURES: Record<string, string> = {
  // Fallen Angel Statue (all 9 materials — exact vanilla Bedrock textures/blocks/* paths)
  'minecraft:smooth_stone': 'textures/blocks/stone_slab_top',
  'minecraft:polished_andesite': 'textures/blocks/stone_andesite_smooth',
  'minecraft:polished_blackstone': 'textures/blocks/polished_blackstone',
  'minecraft:polished_blackstone_bricks': 'textures/blocks/polished_blackstone_bricks',
  'minecraft:cracked_stone_bricks': 'textures/blocks/stonebrick_cracked',
  'minecraft:polished_diorite': 'textures/blocks/stone_diorite_smooth',
  'minecraft:basalt': 'textures/blocks/basalt_side',
  'minecraft:polished_basalt': 'textures/blocks/polished_basalt_side',
  'minecraft:ochre_froglight': 'textures/blocks/ochre_froglight_side',

  // THE GIANT WARDEN (all 13 materials — exact vanilla Bedrock textures/blocks/* paths)
  'minecraft:black_concrete': 'textures/blocks/concrete_black',
  'minecraft:black_wool': 'textures/blocks/wool_colored_black',
  'minecraft:dark_prismarine': 'textures/blocks/prismarine_dark',
  'minecraft:warped_wart_block': 'textures/blocks/warped_wart_block',
  'minecraft:stripped_warped_stem': 'textures/blocks/huge_fungus/stripped_warped_stem_side',
  'minecraft:end_stone': 'textures/blocks/end_stone',
  'minecraft:stripped_birch_log': 'textures/blocks/stripped_birch_log',
  'minecraft:clay': 'textures/blocks/clay',
  'minecraft:smooth_sandstone': 'textures/blocks/sandstone_top',
  'minecraft:cyan_concrete': 'textures/blocks/concrete_cyan',
  'minecraft:bone_block': 'textures/blocks/bone_block_side',
  'minecraft:obsidian': 'textures/blocks/obsidian',
  'minecraft:light_blue_wool': 'textures/blocks/wool_colored_light_blue',

  // Common architectural blocks for future imports
  'minecraft:stone': 'textures/blocks/stone',
  'minecraft:cobblestone': 'textures/blocks/cobblestone',
  'minecraft:stone_bricks': 'textures/blocks/stonebrick',
  'minecraft:mossy_stone_bricks': 'textures/blocks/stonebrick_mossy',
  'minecraft:chiseled_stone_bricks': 'textures/blocks/stonebrick_carved',
  'minecraft:oak_planks': 'textures/blocks/planks_oak',
  'minecraft:spruce_planks': 'textures/blocks/planks_spruce',
  'minecraft:birch_planks': 'textures/blocks/planks_birch',
  'minecraft:dark_oak_planks': 'textures/blocks/planks_big_oak',
  'minecraft:oak_log': 'textures/blocks/log_oak',
  'minecraft:spruce_log': 'textures/blocks/log_spruce',
  'minecraft:glass': 'textures/blocks/glass',
  'minecraft:white_concrete': 'textures/blocks/concrete_white',
  'minecraft:gray_concrete': 'textures/blocks/concrete_gray',
  'minecraft:light_gray_concrete': 'textures/blocks/concrete_silver',
  'minecraft:deepslate': 'textures/blocks/deepslate/deepslate',
  'minecraft:deepslate_bricks': 'textures/blocks/deepslate/deepslate_bricks',
  'minecraft:deepslate_tiles': 'textures/blocks/deepslate/deepslate_tiles',
  'minecraft:cobbled_deepslate': 'textures/blocks/deepslate/cobbled_deepslate',
  'minecraft:polished_deepslate': 'textures/blocks/deepslate/polished_deepslate',
  'minecraft:quartz_block': 'textures/blocks/quartz_block_side',
  'minecraft:bricks': 'textures/blocks/brick',
  'minecraft:glowstone': 'textures/blocks/glowstone',
  'minecraft:sea_lantern': 'textures/blocks/sea_lantern',
  'minecraft:iron_block': 'textures/blocks/iron_block',
  'minecraft:gold_block': 'textures/blocks/gold_block',
  'minecraft:diamond_block': 'textures/blocks/diamond_block',
  'minecraft:emerald_block': 'textures/blocks/emerald_block',
  'minecraft:blackstone': 'textures/blocks/blackstone',
  'minecraft:granite': 'textures/blocks/stone_granite',
  'minecraft:polished_granite': 'textures/blocks/stone_granite_smooth',
  'minecraft:andesite': 'textures/blocks/stone_andesite',
  'minecraft:diorite': 'textures/blocks/stone_diorite',
};

/** Returns the real vanilla Minecraft Bedrock `textures/blocks/*` path for a given block ID */
export function getVanillaBedrockBlockTexturePath(blockId: string): string {
  const { blockId: base } = normalizeBlockId(blockId);
  if (VANILLA_BEDROCK_BLOCK_TEXTURES[base]) {
    return VANILLA_BEDROCK_BLOCK_TEXTURES[base];
  }
  const short = base.includes(':') ? base.split(':')[1] : base;
  if (short.endsWith('_concrete')) {
    const color = short.replace('_concrete', '');
    return `textures/blocks/concrete_${color === 'light_gray' ? 'silver' : color}`;
  }
  if (short.endsWith('_wool')) {
    const color = short.replace('_wool', '');
    return `textures/blocks/wool_colored_${color === 'light_gray' ? 'silver' : color}`;
  }
  if (short.endsWith('_planks')) {
    const wood = short.replace('_planks', '');
    return `textures/blocks/planks_${wood === 'dark_oak' ? 'big_oak' : wood}`;
  }
  return `textures/blocks/${short}`;
}

