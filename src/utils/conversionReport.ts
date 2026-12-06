import { ParsedStructure } from './nbtParser';

export interface BlockCompatibilityItem {
  javaBlockId: string;
  bedrockBlockId: string;
  javaStates: Record<string, string | number | boolean>;
  bedrockStates: Record<string, string | number | boolean>;
  count: number;
  status: 'exact' | 'state_mapped' | 'id_mapped' | 'fallback';
  note: string;
}

export interface ConversionCompatibilityReport {
  sourceFileName: string;
  sourceFormat: string;
  totalBlocks: number;
  enclosingSize?: [number, number, number];
  occupiedSize: [number, number, number];
  exactMatchBlocks: number;
  stateMappedBlocks: number;
  idMappedBlocks: number;
  fallbackBlocks: number;
  entitiesCount: number;
  tileEntitiesCount: number;
  airHandlingNote: string;
  entries: BlockCompatibilityItem[];
}

const BEDROCK_NATIVE_121_BLOCKS = new Set([
  'minecraft:smooth_stone',
  'minecraft:polished_andesite',
  'minecraft:polished_diorite',
  'minecraft:polished_granite',
  'minecraft:polished_blackstone',
  'minecraft:polished_blackstone_bricks',
  'minecraft:cracked_stone_bricks',
  'minecraft:stone_bricks',
  'minecraft:basalt',
  'minecraft:polished_basalt',
  'minecraft:ochre_froglight',
  'minecraft:verdant_froglight',
  'minecraft:pearlescent_froglight',
  'minecraft:black_concrete',
  'minecraft:black_wool',
  'minecraft:dark_prismarine',
  'minecraft:warped_wart_block',
  'minecraft:stripped_warped_stem',
  'minecraft:end_stone',
  'minecraft:stripped_birch_log',
  'minecraft:clay',
  'minecraft:smooth_sandstone',
  'minecraft:cyan_concrete',
  'minecraft:bone_block',
  'minecraft:obsidian',
  'minecraft:light_blue_wool',
  'minecraft:stone',
  'minecraft:cobblestone',
  'minecraft:oak_planks',
  'minecraft:spruce_planks',
  'minecraft:dark_oak_planks',
  'minecraft:oak_log',
  'minecraft:spruce_log',
  'minecraft:glass',
  'minecraft:glass_pane',
  'minecraft:lantern',
  'minecraft:sea_lantern',
  'minecraft:glowstone',
  'minecraft:quartz_block',
  'minecraft:iron_block',
  'minecraft:gold_block',
  'minecraft:white_concrete',
  'minecraft:gray_concrete',
  'minecraft:white_wool',
  'minecraft:red_wool',
  'minecraft:blue_wool',
  'minecraft:deepslate',
  'minecraft:deepslate_bricks',
]);

const EXPLICIT_JAVA_TO_BEDROCK: Record<string, { bedrockId: string; note: string }> = {
  'minecraft:bricks': {
    bedrockId: 'minecraft:brick_block',
    note: 'Java minecraft:bricks mapped to Bedrock minecraft:brick_block.',
  },
  'minecraft:terracotta': {
    bedrockId: 'minecraft:hardened_clay',
    note: 'Java minecraft:terracotta mapped to Bedrock minecraft:hardened_clay.',
  },
  'minecraft:nether_bricks': {
    bedrockId: 'minecraft:nether_brick',
    note: 'Java minecraft:nether_bricks mapped to Bedrock minecraft:nether_brick.',
  },
  'minecraft:note_block': {
    bedrockId: 'minecraft:noteblock',
    note: 'Java minecraft:note_block mapped to Bedrock minecraft:noteblock.',
  },
};

/** Maps Java Edition block states to Minecraft Bedrock Edition 1.21+ states */
export function mapJavaStatesToBedrock(
  javaStates: Record<string, string | number | boolean>
): { bedrockStates: Record<string, string | number | boolean>; mappedNotes: string[] } {
  const bedrockStates: Record<string, string | number | boolean> = {};
  const mappedNotes: string[] = [];

  for (const [k, v] of Object.entries(javaStates)) {
    if (k === 'axis') {
      bedrockStates['pillar_axis'] = String(v);
      mappedNotes.push(`axis=${v} → pillar_axis=${v}`);
    } else if (k === 'facing') {
      bedrockStates['minecraft:cardinal_direction'] = String(v);
      mappedNotes.push(`facing=${v} → minecraft:cardinal_direction=${v}`);
    } else if (k === 'half') {
      bedrockStates['upside_down_bit'] = v === 'top' || v === 'upper';
      mappedNotes.push(`half=${v} → upside_down_bit=${v === 'top' || v === 'upper'}`);
    } else {
      bedrockStates[k] = v;
    }
  }

  return { bedrockStates, mappedNotes };
}

/**
 * Produces a transparent, lossless compatibility report for converting a parsed structure
 * into Minecraft Bedrock Edition 1.21+ .mcstructure format.
 */
export function analyzeBedrockCompatibility(
  structure: ParsedStructure,
  sourceFileName: string,
  extra?: {
    enclosingSize?: [number, number, number];
    entitiesCount?: number;
    tileEntitiesCount?: number;
  }
): ConversionCompatibilityReport {
  // Collect distinct (blockId + raw states) counts directly from voxels so state mappings are exact
  const buckets = new Map<
    string,
    {
      javaBlockId: string;
      javaStates: Record<string, string | number | boolean>;
      count: number;
    }
  >();

  for (const v of structure.voxels) {
    const key = v.variantKey ? `${v.blockId}[${v.variantKey}]` : v.blockId;
    const b = buckets.get(key);
    if (b) {
      b.count += 1;
    } else {
      buckets.set(key, {
        javaBlockId: v.blockId,
        javaStates: { ...v.states },
        count: 1,
      });
    }
  }

  let exactMatchBlocks = 0;
  let stateMappedBlocks = 0;
  let idMappedBlocks = 0;
  let fallbackBlocks = 0;

  const entries: BlockCompatibilityItem[] = Array.from(buckets.values())
    .sort((a, b) => b.count - a.count || a.javaBlockId.localeCompare(b.javaBlockId))
    .map((item) => {
      const explicit = EXPLICIT_JAVA_TO_BEDROCK[item.javaBlockId];
      const { bedrockStates, mappedNotes } = mapJavaStatesToBedrock(item.javaStates);

      if (explicit) {
        idMappedBlocks += item.count;
        return {
          javaBlockId: item.javaBlockId,
          bedrockBlockId: explicit.bedrockId,
          javaStates: item.javaStates,
          bedrockStates,
          count: item.count,
          status: 'id_mapped',
          note: mappedNotes.length ? `${explicit.note} States: ${mappedNotes.join('; ')}` : explicit.note,
        };
      }

      if (BEDROCK_NATIVE_121_BLOCKS.has(item.javaBlockId)) {
        if (mappedNotes.length > 0) {
          stateMappedBlocks += item.count;
          return {
            javaBlockId: item.javaBlockId,
            bedrockBlockId: item.javaBlockId,
            javaStates: item.javaStates,
            bedrockStates,
            count: item.count,
            status: 'state_mapped',
            note: `Native Bedrock 1.21+ block ID; converted Java state (${mappedNotes.join('; ')}).`,
          };
        }
        exactMatchBlocks += item.count;
        return {
          javaBlockId: item.javaBlockId,
          bedrockBlockId: item.javaBlockId,
          javaStates: item.javaStates,
          bedrockStates,
          count: item.count,
          status: 'exact',
          note: 'Direct 1:1 native match in Minecraft Bedrock 1.21+.',
        };
      }

      // Unknown or Java-only block: keep ID explicitly flagged rather than silently replacing
      fallbackBlocks += item.count;
      return {
        javaBlockId: item.javaBlockId,
        bedrockBlockId: item.javaBlockId,
        javaStates: item.javaStates,
        bedrockStates,
        count: item.count,
        status: 'fallback',
        note: 'Block ID preserved verbatim; verify Bedrock Edition version support or substitute if Java-exclusive.',
      };
    });

  return {
    sourceFileName,
    sourceFormat: structure.sourceFormat,
    totalBlocks: structure.totalBlocks,
    enclosingSize: extra?.enclosingSize,
    occupiedSize: structure.size,
    exactMatchBlocks,
    stateMappedBlocks,
    idMappedBlocks,
    fallbackBlocks,
    entitiesCount: extra?.entitiesCount ?? 0,
    tileEntitiesCount: extra?.tileEntitiesCount ?? 0,
    airHandlingNote:
      'minecraft:air, cave_air, void_air, and structure_void are excluded from required material counts and encoded as -1 empty slots in Bedrock .mcstructure.',
    entries,
  };
}

/** Returns a new ParsedStructure whose voxels have Bedrock-normalized block IDs and Bedrock states applied */
export function convertStructureToBedrockStates(structure: ParsedStructure): ParsedStructure {
  const newVoxels = structure.voxels.map((v) => {
    const explicit = EXPLICIT_JAVA_TO_BEDROCK[v.blockId];
    const { bedrockStates } = mapJavaStatesToBedrock(v.states);
    return {
      ...v,
      blockId: explicit ? explicit.bedrockId : v.blockId,
      states: bedrockStates,
    };
  });
  return {
    ...structure,
    voxels: newVoxels,
  };
}
