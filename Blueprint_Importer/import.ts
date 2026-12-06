#!/usr/bin/env npx tsx
/**
 * Universal Blueprint Importer & Bedrock Pack Compiler CLI
 *
 * Usage:
 *   npx tsx Blueprint_Importer/import.ts <filePath> [--name "Build Name"] [--category "Castles"]
 *   npx tsx Blueprint_Importer/import.ts --rebuild
 *
 * Supported input formats:
 *   .mcstructure | .holoprint.mcpack | .mcpack | .schem | .schematic | .litematic | .json
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { gunzipSync } from 'fflate';
import {
  BLUEPRINT_CATEGORIES,
  BlueprintCategory,
  BlueprintEntry,
  inferCategoryFromName,
  parseHoloprintBytes,
  slugifyBlueprintId,
} from '../src/utils/holoprintLoader';
import { encodeMcStructure, parseJavaNbt } from '../src/utils/nbtParser';
import {
  analyzeBedrockCompatibility,
  ConversionCompatibilityReport,
  convertStructureToBedrockStates,
} from '../src/utils/conversionReport';
import { compileUniversalBedrockPacks, formatMaterialsMarkdown } from '../src/utils/bedrockPackBuilder';

const ROOT_DIR = process.cwd();
const ORIGINAL_MCPACK_PATH = resolve(ROOT_DIR, 'backup/THE GIANT WARDEN.holoprint.mcpack');
const FALLBACK_MCPACK_PATH = resolve(ROOT_DIR, 'THE GIANT WARDEN.holoprint.mcpack');
const LIBRARY_DIR = resolve(ROOT_DIR, 'Blueprint_Library');

export interface SavedLibraryManifest {
  index: number;
  id: string;
  name: string;
  category: BlueprintCategory;
  fileName: string;
  sourceFormat: string;
  size: [number, number, number];
  enclosingSize?: [number, number, number];
  totalBlocks: number;
  uniqueMaterials: number;
  description: string;
  importedAt: string;
  isOriginalWarden?: boolean;
}

function getOriginalMcpackBytes(): Uint8Array {
  const path = existsSync(ORIGINAL_MCPACK_PATH) ? ORIGINAL_MCPACK_PATH : FALLBACK_MCPACK_PATH;
  return new Uint8Array(readFileSync(path));
}

function inspectLitematicExtras(bytes: Uint8Array): {
  enclosingSize?: [number, number, number];
  entitiesCount: number;
  tileEntitiesCount: number;
} {
  try {
    const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
    const root = parseJavaNbt(raw) as Record<string, any>;
    const enc = root.Metadata?.EnclosingSize;
    let entitiesCount = 0;
    let tileEntitiesCount = 0;
    if (root.Regions && typeof root.Regions === 'object') {
      for (const reg of Object.values(root.Regions) as any[]) {
        if (Array.isArray(reg?.Entities)) entitiesCount += reg.Entities.length;
        if (Array.isArray(reg?.TileEntities)) tileEntitiesCount += reg.TileEntities.length;
      }
    }
    return {
      enclosingSize: enc ? [Number(enc.x), Number(enc.y), Number(enc.z)] : undefined,
      entitiesCount,
      tileEntitiesCount,
    };
  } catch {
    return { entitiesCount: 0, tileEntitiesCount: 0 };
  }
}

export function saveBlueprintToLibraryFolder(
  entry: BlueprintEntry,
  index: number,
  compatReport?: ConversionCompatibilityReport
): string {
  mkdirSync(LIBRARY_DIR, { recursive: true });
  const folderName = `${String(index + 1).padStart(2, '0')}_${entry.metadata.id}`;
  const folderPath = resolve(LIBRARY_DIR, folderName);
  mkdirSync(folderPath, { recursive: true });

  const bedrockStructure = convertStructureToBedrockStates(entry.structure);
  const mcstructureBytes = encodeMcStructure(bedrockStructure);

  const manifest: SavedLibraryManifest = {
    index,
    id: entry.metadata.id,
    name: entry.metadata.name,
    category: entry.metadata.category,
    fileName: entry.metadata.fileName,
    sourceFormat: entry.metadata.sourceKind,
    size: entry.structure.size,
    enclosingSize: compatReport?.enclosingSize,
    totalBlocks: entry.structure.totalBlocks,
    uniqueMaterials: entry.structure.materials.length,
    description: entry.metadata.description,
    importedAt: entry.metadata.importedAt,
    isOriginalWarden: entry.metadata.isOriginalWarden,
  };

  writeFileSync(resolve(folderPath, 'manifest.json'), JSON.stringify(manifest, null, 2));
  writeFileSync(resolve(folderPath, 'structure.mcstructure'), mcstructureBytes);
  writeFileSync(
    resolve(folderPath, 'materials.json'),
    JSON.stringify(
      {
        blueprintId: entry.metadata.id,
        name: entry.metadata.name,
        totalBlocks: entry.structure.totalBlocks,
        materials: entry.structure.materials,
      },
      null,
      2
    )
  );
  writeFileSync(resolve(folderPath, 'preview.png'), entry.metadata.previewPngBytes);
  if (compatReport) {
    writeFileSync(resolve(folderPath, 'conversion_report.json'), JSON.stringify(compatReport, null, 2));
  }

  return folderPath;
}

export function loadAllLibraryEntries(): BlueprintEntry[] {
  if (!existsSync(LIBRARY_DIR)) return [];
  const subdirs = readdirSync(LIBRARY_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const entries: BlueprintEntry[] = [];
  for (const dir of subdirs) {
    const manifestPath = resolve(LIBRARY_DIR, dir, 'manifest.json');
    const structPath = resolve(LIBRARY_DIR, dir, 'structure.mcstructure');
    if (!existsSync(manifestPath) || !existsSync(structPath)) continue;

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as SavedLibraryManifest;
    const structBytes = new Uint8Array(readFileSync(structPath));
    const parsed = parseHoloprintBytes(structBytes, `${manifest.id}.mcstructure`, {
      customName: manifest.name,
      category: manifest.category,
      isOriginalWarden: manifest.isOriginalWarden,
    });
    parsed.metadata.fileName = manifest.fileName || `${manifest.id}.mcstructure`;
    parsed.metadata.id = manifest.id;
    parsed.metadata.description = manifest.description;
    parsed.metadata.sourceKind = manifest.sourceFormat as any;
    parsed.metadata.importedAt = manifest.importedAt;
    entries.push(parsed);
  }
  return entries;
}

export function rebuildUniversalDeliverables(entries: BlueprintEntry[]): void {
  mkdirSync(LIBRARY_DIR, { recursive: true });
  const registry = {
    schemaVersion: '2.0.0',
    engine: 'Universal Blueprint Builder (HoloPrint 1.2.5 Extended)',
    updatedAt: new Date().toISOString(),
    blueprintCount: entries.length,
    blueprints: entries.map((e, i) => ({
      index: i,
      id: e.metadata.id,
      name: e.metadata.name,
      category: e.metadata.category,
      size: e.structure.size,
      totalBlocks: e.structure.totalBlocks,
      uniqueMaterials: e.structure.materials.length,
      sourceFormat: e.metadata.sourceKind,
      folder: `${String(i + 1).padStart(2, '0')}_${e.metadata.id}`,
    })),
  };
  writeFileSync(resolve(LIBRARY_DIR, 'registry.json'), JSON.stringify(registry, null, 2));

  const originalBytes = getOriginalMcpackBytes();
  const compiled = compileUniversalBedrockPacks(originalBytes, entries);

  writeFileSync(resolve(ROOT_DIR, 'THE_GIANT_WARDEN_UNIVERSAL.mcpack'), compiled.mcpackBytes);
  writeFileSync(resolve(ROOT_DIR, 'THE_GIANT_WARDEN_UNIVERSAL.mcaddon'), compiled.mcaddonBytes);

  // Sync to public/ for instant download inside the Web Studio
  mkdirSync(resolve(ROOT_DIR, 'public'), { recursive: true });
  writeFileSync(resolve(ROOT_DIR, 'public/THE_GIANT_WARDEN_UNIVERSAL.mcpack'), compiled.mcpackBytes);
  writeFileSync(resolve(ROOT_DIR, 'public/THE_GIANT_WARDEN_UNIVERSAL.mcaddon'), compiled.mcaddonBytes);

  console.log(
    `Compiled Universal Packs: ${compiled.summary.structureCount} builds, ${compiled.summary.totalBlocksAllBuilds.toLocaleString()} total blocks, maxHeight=${compiled.summary.maxHeight}`
  );
  console.log(`  -> THE_GIANT_WARDEN_UNIVERSAL.mcpack (${(compiled.mcpackBytes.byteLength / 1024).toFixed(1)} KB)`);
  console.log(`  -> THE_GIANT_WARDEN_UNIVERSAL.mcaddon (${(compiled.mcaddonBytes.byteLength / 1024).toFixed(1)} KB)`);
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help')) {
    console.log('Usage: npx tsx Blueprint_Importer/import.ts <file> [--name "Name"] [--category "Statues"] | --bootstrap');
    return;
  }

  // Ensure Build #1 (THE GIANT WARDEN) always exists in Blueprint_Library
  let entries = loadAllLibraryEntries();
  if (entries.length === 0 || args.includes('--bootstrap')) {
    const wardenBytes = getOriginalMcpackBytes();
    const warden = parseHoloprintBytes(wardenBytes, 'THE GIANT WARDEN.holoprint.mcpack', {
      customName: 'THE GIANT WARDEN',
      category: 'Statues',
      isOriginalWarden: true,
    });
    warden.metadata.id = 'the_giant_warden';
    saveBlueprintToLibraryFolder(warden, 0);
    entries = [warden];
  }

  if (args.includes('--rebuild')) {
    rebuildUniversalDeliverables(entries);
    return;
  }

  const fileArg = args.find((a) => !a.startsWith('--'));
  if (!fileArg) {
    rebuildUniversalDeliverables(entries);
    return;
  }

  const nameIdx = args.indexOf('--name');
  const customName = nameIdx >= 0 ? args[nameIdx + 1] : undefined;
  const catIdx = args.indexOf('--category');
  const rawCat = catIdx >= 0 ? args[catIdx + 1] : undefined;
  const category = (BLUEPRINT_CATEGORIES.includes(rawCat as BlueprintCategory)
    ? rawCat
    : undefined) as BlueprintCategory | undefined;

  const absPath = resolve(ROOT_DIR, fileArg);
  if (!existsSync(absPath)) {
    throw new Error(`Input file not found: ${absPath}`);
  }

  const fileBytes = new Uint8Array(readFileSync(absPath));
  const fileName = basename(absPath);
  const imported = parseHoloprintBytes(fileBytes, fileName, {
    customName,
    category: category ?? (customName ? inferCategoryFromName(customName) : undefined),
  });
  imported.metadata.id = slugifyBlueprintId(imported.metadata.name);

  const litematicExtras = fileName.toLowerCase().endsWith('.litematic')
    ? inspectLitematicExtras(fileBytes)
    : undefined;
  const compatReport = analyzeBedrockCompatibility(imported.structure, fileName, litematicExtras);

  // Replace existing blueprint with same id or append cleanly
  const existingIdx = entries.findIndex((e) => e.metadata.id === imported.metadata.id);
  const targetIdx = existingIdx >= 0 ? existingIdx : entries.length;
  saveBlueprintToLibraryFolder(imported, targetIdx, compatReport);

  if (existingIdx >= 0) {
    entries[existingIdx] = imported;
  } else {
    entries.push(imported);
  }

  rebuildUniversalDeliverables(entries);

  // Also emit markdown materials summary to stdout
  console.log(`\nImported "${imported.metadata.name}" (${imported.structure.size.join('x')}, ${imported.structure.totalBlocks} blocks):`);
  console.log(formatMaterialsMarkdown(imported));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli();
}
