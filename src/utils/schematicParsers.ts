import { gunzipSync } from 'fflate';
import {
  buildParsedStructure,
  extractStatesFromCompound,
  IGNORED_BLOCKS,
  NbtCompound,
  ParsedStructure,
  parseJavaNbt,
  parseMcStructure,
  RawVoxelInput,
} from './nbtParser';
import { LEGACY_BLOCK_ID_MAP, normalizeBlockId } from './blockCatalog';

function maybeGunzip(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return gunzipSync(bytes);
  }
  return bytes;
}

/** Decode VarInt array used in Sponge .schem v2/v3 BlockData */
function decodeVarInts(byteArray: Int8Array, expectedCount: number): Int32Array {
  const out = new Int32Array(expectedCount);
  let outIdx = 0;
  let i = 0;
  while (i < byteArray.length && outIdx < expectedCount) {
    let value = 0;
    let shift = 0;
    while (i < byteArray.length) {
      const b = byteArray[i++] & 0xff;
      value |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 35) throw new Error('Corrupt VarInt in .schem BlockData');
    }
    out[outIdx++] = value;
  }
  return out;
}

/** Parses Sponge Schematic (.schem v2 & v3, GZIP Big-Endian NBT) */
export function parseSpongeSchem(bytes: Uint8Array): ParsedStructure {
  const uncompressed = maybeGunzip(bytes);
  const root = parseJavaNbt(uncompressed);

  // Sponge v3 wraps everything inside a "Schematic" compound; v2 is at root
  const schem = (root.Schematic as NbtCompound | undefined) ?? root;

  const width = Number(schem.Width ?? 0);
  const height = Number(schem.Height ?? 0);
  const length = Number(schem.Length ?? 0);
  if (width <= 0 || height <= 0 || length <= 0) {
    throw new Error(`Invalid .schem dimensions: ${width}x${height}x${length}`);
  }

  // v3 places Palette & Data inside Blocks compound; v2 places Palette & BlockData at root
  const blocksCompound = schem.Blocks as NbtCompound | undefined;
  const paletteCompound =
    (blocksCompound?.Palette as NbtCompound | undefined) ??
    (schem.Palette as NbtCompound | undefined);
  const rawBlockData =
    (blocksCompound?.Data as Int8Array | undefined) ??
    (schem.BlockData as Int8Array | undefined);

  if (!paletteCompound || !rawBlockData) {
    throw new Error('Invalid .schem file: missing Palette or BlockData');
  }

  const idToBlock = new Map<number, string>();
  for (const [blockName, paletteId] of Object.entries(paletteCompound)) {
    idToBlock.set(Number(paletteId), blockName);
  }

  const total = width * height * length;
  const indices = decodeVarInts(rawBlockData, total);
  const rawVoxels: RawVoxelInput[] = [];

  // Sponge ordering: index = (y * length + z) * width + x
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * length + z) * width + x;
        const pId = indices[idx];
        const rawBlock = idToBlock.get(pId);
        if (!rawBlock) continue;
        const { blockId } = normalizeBlockId(rawBlock);
        if (IGNORED_BLOCKS.has(blockId)) continue;
        rawVoxels.push({ x, y, z, blockId: rawBlock });
      }
    }
  }

  return buildParsedStructure({
    size: [width, height, length],
    rawVoxels,
    sourceFormat: 'schem',
  });
}

/** Parses Legacy MCEdit Alpha Schematic (.schematic, GZIP Big-Endian NBT) */
export function parseLegacySchematic(bytes: Uint8Array): ParsedStructure {
  const uncompressed = maybeGunzip(bytes);
  const root = parseJavaNbt(uncompressed);

  const width = Number(root.Width ?? 0);
  const height = Number(root.Height ?? 0);
  const length = Number(root.Length ?? 0);
  if (width <= 0 || height <= 0 || length <= 0) {
    throw new Error(`Invalid .schematic dimensions: ${width}x${height}x${length}`);
  }

  const blocks = root.Blocks as Int8Array | undefined;
  const data = root.Data as Int8Array | undefined;
  if (!blocks) {
    throw new Error('Invalid .schematic file: missing Blocks array');
  }

  const rawVoxels: RawVoxelInput[] = [];
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * length + z) * width + x;
        if (idx >= blocks.length) continue;
        const numericId = blocks[idx] & 0xff;
        if (numericId === 0) continue;
        const meta = data && idx < data.length ? data[idx] & 0x0f : 0;
        const mapper = LEGACY_BLOCK_ID_MAP[numericId];
        const blockId = mapper ? mapper(meta) : `minecraft:stone`;
        if (IGNORED_BLOCKS.has(blockId)) continue;
        rawVoxels.push({ x, y, z, blockId, states: meta > 0 ? { legacy_data: meta } : undefined });
      }
    }
  }

  return buildParsedStructure({
    size: [width, height, length],
    rawVoxels,
    sourceFormat: 'schematic',
  });
}

/** Parses Litematica (.litematic, GZIP Big-Endian NBT with bit-packed 64-bit BlockStates) */
export function parseLitematic(bytes: Uint8Array): ParsedStructure {
  const uncompressed = maybeGunzip(bytes);
  const root = parseJavaNbt(uncompressed);

  const regions = root.Regions as NbtCompound | undefined;
  if (!regions || Object.keys(regions).length === 0) {
    throw new Error('Invalid .litematic file: missing Regions compound');
  }

  const rawVoxels: RawVoxelInput[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const tempVoxels: RawVoxelInput[] = [];

  for (const regionObj of Object.values(regions)) {
    const region = regionObj as NbtCompound;
    const sizeComp = region.Size as NbtCompound | undefined;
    const posComp = region.Position as NbtCompound | undefined;
    const paletteList = region.BlockStatePalette as NbtCompound[] | undefined;
    const blockStates = region.BlockStates as BigInt64Array | undefined;

    if (!sizeComp || !paletteList || !blockStates) continue;

    const sx = Number(sizeComp.x ?? 0);
    const sy = Number(sizeComp.y ?? 0);
    const sz = Number(sizeComp.z ?? 0);
    const absX = Math.abs(sx);
    const absY = Math.abs(sy);
    const absZ = Math.abs(sz);
    if (absX === 0 || absY === 0 || absZ === 0) continue;

    const px = Number(posComp?.x ?? 0) + (sx < 0 ? sx + 1 : 0);
    const py = Number(posComp?.y ?? 0) + (sy < 0 ? sy + 1 : 0);
    const pz = Number(posComp?.z ?? 0) + (sz < 0 ? sz + 1 : 0);

    const bitsPerEntry = Math.max(2, Math.ceil(Math.log2(Math.max(2, paletteList.length))));
    const mask = (1n << BigInt(bitsPerEntry)) - 1n;

    const paletteEntries = paletteList.map((p) => {
      const name = typeof p.Name === 'string' ? p.Name : 'minecraft:air';
      const states = extractStatesFromCompound(p.Properties);
      return { blockId: normalizeBlockId(name).blockId, states };
    });

    const volume = absX * absY * absZ;
    for (let idx = 0; idx < volume; idx++) {
      const bitIndex = idx * bitsPerEntry;
      const startLong = Math.floor(bitIndex / 64);
      const startOffset = bitIndex % 64;
      if (startLong >= blockStates.length) break;

      let rawBits = BigInt.asUintN(64, blockStates[startLong]) >> BigInt(startOffset);
      if (startOffset + bitsPerEntry > 64 && startLong + 1 < blockStates.length) {
        const remaining = 64 - startOffset;
        rawBits |= BigInt.asUintN(64, blockStates[startLong + 1]) << BigInt(remaining);
      }
      const paletteIdx = Number(rawBits & mask);
      if (paletteIdx < 0 || paletteIdx >= paletteEntries.length) continue;

      const pe = paletteEntries[paletteIdx];
      if (IGNORED_BLOCKS.has(pe.blockId)) continue;

      // Litematica region ordering: (y * absZ + z) * absX + x
      const x = idx % absX;
      const z = Math.floor(idx / absX) % absZ;
      const y = Math.floor(idx / (absX * absZ));

      const wx = px + x;
      const wy = py + y;
      const wz = pz + z;

      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
      if (wz > maxZ) maxZ = wz;

      tempVoxels.push({ x: wx, y: wy, z: wz, blockId: pe.blockId, states: pe.states });
    }
  }

  if (tempVoxels.length === 0) {
    throw new Error('No non-air blocks found in .litematic file');
  }

  const sizeX = maxX - minX + 1;
  const sizeY = maxY - minY + 1;
  const sizeZ = maxZ - minZ + 1;

  for (const v of tempVoxels) {
    rawVoxels.push({
      x: v.x - minX,
      y: v.y - minY,
      z: v.z - minZ,
      blockId: v.blockId,
      states: v.states,
    });
  }

  return buildParsedStructure({
    size: [sizeX, sizeY, sizeZ],
    rawVoxels,
    sourceFormat: 'litematic',
  });
}

/** Parses Universal Blueprint JSON format */
export function parseBlueprintJson(bytes: Uint8Array): ParsedStructure {
  const text = new TextDecoder('utf-8').decode(bytes);
  const data = JSON.parse(text) as {
    size?: [number, number, number];
    blocks?: Array<{ x: number; y: number; z: number; id?: string; blockId?: string; states?: Record<string, string | number | boolean> }>;
  };

  if (!Array.isArray(data.blocks) || data.blocks.length === 0) {
    throw new Error('Invalid Blueprint JSON: missing blocks array');
  }

  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  const rawVoxels: RawVoxelInput[] = [];
  for (const b of data.blocks) {
    const id = b.blockId ?? b.id;
    if (!id) continue;
    const x = Math.max(0, Math.floor(Number(b.x)));
    const y = Math.max(0, Math.floor(Number(b.y)));
    const z = Math.max(0, Math.floor(Number(b.z)));
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
    rawVoxels.push({ x, y, z, blockId: id, states: b.states });
  }

  const size: [number, number, number] =
    Array.isArray(data.size) && data.size.length === 3
      ? [Number(data.size[0]), Number(data.size[1]), Number(data.size[2])]
      : [maxX + 1, maxY + 1, maxZ + 1];

  return buildParsedStructure({
    size,
    rawVoxels,
    sourceFormat: 'json',
  });
}

/** Auto-detects format by extension and binary header and parses into a unified ParsedStructure */
export function parseAnySchematicBytes(bytes: Uint8Array, fileName: string): ParsedStructure {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.json')) {
    return parseBlueprintJson(bytes);
  }
  if (lower.endsWith('.litematic')) {
    return parseLitematic(bytes);
  }
  if (lower.endsWith('.schem')) {
    return parseSpongeSchem(bytes);
  }
  if (lower.endsWith('.schematic')) {
    return parseLegacySchematic(bytes);
  }
  if (lower.endsWith('.mcstructure')) {
    return parseMcStructure(bytes, 'mcstructure');
  }

  // Fallback sniffing by magic bytes
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const uncompressed = maybeGunzip(bytes);
    const root = parseJavaNbt(uncompressed);
    if (root.Regions) return parseLitematic(bytes);
    if (root.Schematic || root.Palette || root.BlockData) return parseSpongeSchem(bytes);
    if (root.Blocks) return parseLegacySchematic(bytes);
  }

  if (bytes.length > 4 && bytes[0] === 0x0a) {
    return parseMcStructure(bytes, 'mcstructure');
  }

  throw new Error(
    `Unsupported build format for "${fileName}". Supported formats: .mcstructure, .holoprint.mcpack, .mcpack, .schem, .schematic, .litematic, .json.`
  );
}
