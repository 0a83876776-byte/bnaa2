import { unzipSync } from 'fflate';
import { ParsedStructure, parseMcStructure } from './nbtParser';
import { parseAnySchematicBytes } from './schematicParsers';
import { stripMinecraftFormatting } from './blockCatalog';
import { pngBytesToDataUrl, renderStructurePreviewPng } from './voxelPreviewRenderer';

export type BlueprintCategory =
  | 'Statues'
  | 'Castles'
  | 'Houses'
  | 'Ships'
  | 'Towers'
  | 'Cities'
  | 'Machines'
  | 'Decorations'
  | 'Other';

export const BLUEPRINT_CATEGORIES: BlueprintCategory[] = [
  'Statues',
  'Castles',
  'Houses',
  'Ships',
  'Towers',
  'Cities',
  'Machines',
  'Decorations',
  'Other',
];

export interface HoloprintMetadata {
  id: string;
  name: string;
  category: BlueprintCategory;
  fileName: string;
  version: string;
  authors: string[];
  creatorNote: string;
  description: string;
  generatedWith: string;
  packIconUrl: string | null;
  previewPngBytes: Uint8Array;
  previewDataUrl: string;
  sourceKind: 'mcpack' | 'mcstructure' | 'schem' | 'schematic' | 'litematic' | 'json';
  importedAt: string;
  isOriginalWarden?: boolean;
}

export interface BlueprintEntry {
  metadata: HoloprintMetadata;
  structure: ParsedStructure;
  /** Owned/collected counts per blockId for progress & inventory tracking */
  ownedMaterials: Record<string, number>;
  /** Placed blocks count tracked per build */
  placedBlocks: number;
}

export type HoloprintPackData = BlueprintEntry;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function parseLangFile(raw: string): Record<string, string> {
  const map: Record<string, string> = {};
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex > 0) {
      const key = trimmed.slice(0, eqIndex).trim();
      const val = trimmed.slice(eqIndex + 1).trim();
      map[key] = val;
    }
  }
  return map;
}

function extractDescriptionFromLang(langDesc: string): { description: string; creatorNote: string } {
  const cleaned = stripMinecraftFormatting(langDesc.replace(/\\n/g, '\n'));
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const creatorLine = lines.find((l) => /^structure made by/i.test(l)) ?? '';
  const narrativeLine =
    lines.find(
      (l) =>
        !/holoprint/i.test(l) &&
        !/developed by/i.test(l) &&
        !/structure made by/i.test(l) &&
        !/spawn animation/i.test(l) &&
        !/total block count/i.test(l) &&
        !/^\d+\s+[A-Z]/.test(l)
    ) ?? '';

  return {
    description: narrativeLine || 'Minecraft Bedrock HoloPrint schematic blueprint.',
    creatorNote: creatorLine,
  };
}

export function slugifyBlueprintId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || `blueprint_${Date.now()}`;
}

export function inferCategoryFromName(name: string): BlueprintCategory {
  const lower = name.toLowerCase();
  if (/warden|statue|dragon|golem|monument/.test(lower)) return 'Statues';
  if (/castle|fort|citadel|keep|palace/.test(lower)) return 'Castles';
  if (/house|villa|cabin|mansion|cottage|home/.test(lower)) return 'Houses';
  if (/ship|boat|galleon|pirate|yacht|vessel/.test(lower)) return 'Ships';
  if (/tower|lighthouse|spire|windmill/.test(lower)) return 'Towers';
  if (/city|town|village|district/.test(lower)) return 'Cities';
  if (/farm|machine|redstone|sorter|factory|engine/.test(lower)) return 'Machines';
  if (/fountain|garden|arch|bridge|decor|lamp|tree/.test(lower)) return 'Decorations';
  return 'Other';
}

function isZipMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

/**
 * Loads ANY supported Minecraft build file:
 * .holoprint.mcpack, .mcpack, .mcstructure, .schem, .schematic, .litematic, .json
 * Extracts structure, materials, metadata, and renders a genuine 3D isometric PNG preview.
 */
export function parseHoloprintBytes(
  bytes: Uint8Array,
  fileName = 'structure.mcpack',
  options?: {
    customName?: string;
    category?: BlueprintCategory;
    isOriginalWarden?: boolean;
  }
): BlueprintEntry {
  const lower = fileName.toLowerCase();

  // Check if ZIP archive (.mcpack / .holoprint.mcpack / .zip)
  if (isZipMagic(bytes) || lower.endsWith('.mcpack') || lower.endsWith('.zip')) {
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes);
    } catch {
      throw new Error('Could not unzip .mcpack archive. Please verify the file is not corrupted.');
    }

    const entryNames = Object.keys(entries);
    const mcstructureKey = entryNames.find((name) => name.toLowerCase().endsWith('.mcstructure'));
    if (!mcstructureKey) {
      throw new Error('No .mcstructure blueprint was found inside this resource pack.');
    }

    const structure = parseMcStructure(entries[mcstructureKey], 'mcpack');
    const decoder = new TextDecoder('utf-8');
    let name = options?.customName?.trim() || fileName.replace(/(\.holoprint)?\.(mcpack|zip)$/i, '');
    let version = '1.0.0';
    let authors: string[] = [];
    let generatedWith = 'HoloPrint';

    const manifestKey = entryNames.find(
      (n) => n.toLowerCase() === 'manifest.json' || n.toLowerCase().endsWith('/manifest.json')
    );
    if (manifestKey) {
      try {
        const manifest = JSON.parse(decoder.decode(entries[manifestKey]));
        if (!options?.customName && typeof manifest?.header?.name === 'string' && manifest.header.name.trim()) {
          name = stripMinecraftFormatting(manifest.header.name);
        }
        if (Array.isArray(manifest?.header?.version)) {
          version = manifest.header.version.join('.');
        }
        if (Array.isArray(manifest?.metadata?.authors)) {
          authors = manifest.metadata.authors.map(String);
        }
        if (manifest?.metadata?.generated_with?.holoprint) {
          const hpVer = Array.isArray(manifest.metadata.generated_with.holoprint)
            ? manifest.metadata.generated_with.holoprint.join('.')
            : String(manifest.metadata.generated_with.holoprint);
          generatedWith = `HoloPrint ${hpVer}`;
        }
      } catch {
        // Keep fallback name
      }
    }

    let description = 'Interactive 3D Minecraft Bedrock HoloPrint schematic.';
    let creatorNote = '';
    const langKey = entryNames.find((n) => n.toLowerCase().endsWith('texts/en_us.lang'));
    if (langKey) {
      const langMap = parseLangFile(decoder.decode(entries[langKey]));
      if (langMap['pack.description']) {
        const parsed = extractDescriptionFromLang(langMap['pack.description']);
        description = parsed.description;
        creatorNote = parsed.creatorNote;
      }
    }

    let packIconUrl: string | null = null;
    const iconKey = entryNames.find(
      (n) => n.toLowerCase() === 'pack_icon.png' || n.toLowerCase().endsWith('/pack_icon.png')
    );
    if (iconKey && entries[iconKey].byteLength > 0) {
      packIconUrl = `data:image/png;base64,${uint8ToBase64(entries[iconKey])}`;
    }

    // Always render an authentic 3D isometric voxel preview from the parsed structure
    const previewPngBytes = renderStructurePreviewPng(structure, 256);
    const previewDataUrl = pngBytesToDataUrl(previewPngBytes);

    return {
      metadata: {
        id: slugifyBlueprintId(name),
        name,
        category: options?.category ?? inferCategoryFromName(name),
        fileName,
        version,
        authors,
        creatorNote,
        description,
        generatedWith,
        packIconUrl,
        previewPngBytes,
        previewDataUrl,
        sourceKind: 'mcpack',
        importedAt: new Date().toISOString(),
        isOriginalWarden: options?.isOriginalWarden,
      },
      structure,
      ownedMaterials: {},
      placedBlocks: 0,
    };
  }

  // Otherwise parse via multi-format schematic parser (.mcstructure, .schem, .schematic, .litematic, .json)
  const structure = parseAnySchematicBytes(bytes, fileName);
  const cleanTitle =
    options?.customName?.trim() ||
    fileName
      .replace(/\.(mcstructure|schem|schematic|litematic|json|nbt)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim() ||
    'Custom Blueprint';

  const previewPngBytes = renderStructurePreviewPng(structure, 256);
  const previewDataUrl = pngBytesToDataUrl(previewPngBytes);

  return {
    metadata: {
      id: slugifyBlueprintId(cleanTitle),
      name: cleanTitle,
      category: options?.category ?? inferCategoryFromName(cleanTitle),
      fileName,
      version: '1.0.0',
      authors: [],
      creatorNote: `Imported from .${structure.sourceFormat}`,
      description: `${structure.size[0]}×${structure.size[1]}×${structure.size[2]} Minecraft blueprint with ${structure.totalBlocks.toLocaleString()} blocks across ${structure.materials.length} block types.`,
      generatedWith: `Universal Blueprint Importer (${structure.sourceFormat})`,
      packIconUrl: null,
      previewPngBytes,
      previewDataUrl,
      sourceKind: structure.sourceFormat,
      importedAt: new Date().toISOString(),
      isOriginalWarden: options?.isOriginalWarden,
    },
    structure,
    ownedMaterials: {},
    placedBlocks: 0,
  };
}
