import { formatBlockName, formatStacks, getBlockVisualSpec, normalizeBlockId } from './blockCatalog';

export const TAG_END = 0;
export const TAG_BYTE = 1;
export const TAG_SHORT = 2;
export const TAG_INT = 3;
export const TAG_LONG = 4;
export const TAG_FLOAT = 5;
export const TAG_DOUBLE = 6;
export const TAG_BYTE_ARRAY = 7;
export const TAG_STRING = 8;
export const TAG_LIST = 9;
export const TAG_COMPOUND = 10;
export const TAG_INT_ARRAY = 11;
export const TAG_LONG_ARRAY = 12;

export type NbtValue =
  | number
  | bigint
  | string
  | Int8Array
  | Int32Array
  | BigInt64Array
  | NbtValue[]
  | NbtCompound;

export interface NbtCompound {
  [key: string]: NbtValue;
}

class NbtReader {
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;
  private littleEndian: boolean;
  private decoder = new TextDecoder('utf-8');

  constructor(bytes: Uint8Array, littleEndian: boolean) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.littleEndian = littleEndian;
  }

  private ensure(length: number): void {
    if (this.offset + length > this.bytes.byteLength) {
      throw new Error(`Unexpected end of NBT buffer at offset ${this.offset}`);
    }
  }

  readByte(): number {
    this.ensure(1);
    const val = this.view.getInt8(this.offset);
    this.offset += 1;
    return val;
  }

  readUByte(): number {
    this.ensure(1);
    const val = this.view.getUint8(this.offset);
    this.offset += 1;
    return val;
  }

  readShort(): number {
    this.ensure(2);
    const val = this.view.getInt16(this.offset, this.littleEndian);
    this.offset += 2;
    return val;
  }

  readUShort(): number {
    this.ensure(2);
    const val = this.view.getUint16(this.offset, this.littleEndian);
    this.offset += 2;
    return val;
  }

  readInt(): number {
    this.ensure(4);
    const val = this.view.getInt32(this.offset, this.littleEndian);
    this.offset += 4;
    return val;
  }

  readLong(): bigint {
    this.ensure(8);
    const val = this.view.getBigInt64(this.offset, this.littleEndian);
    this.offset += 8;
    return val;
  }

  readFloat(): number {
    this.ensure(4);
    const val = this.view.getFloat32(this.offset, this.littleEndian);
    this.offset += 4;
    return val;
  }

  readDouble(): number {
    this.ensure(8);
    const val = this.view.getFloat64(this.offset, this.littleEndian);
    this.offset += 8;
    return val;
  }

  readString(): string {
    const length = this.readUShort();
    this.ensure(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return this.decoder.decode(slice);
  }

  readPayload(tagType: number): NbtValue {
    switch (tagType) {
      case TAG_BYTE:
        return this.readByte();
      case TAG_SHORT:
        return this.readShort();
      case TAG_INT:
        return this.readInt();
      case TAG_LONG:
        return this.readLong();
      case TAG_FLOAT:
        return this.readFloat();
      case TAG_DOUBLE:
        return this.readDouble();
      case TAG_BYTE_ARRAY: {
        const len = this.readInt();
        this.ensure(len);
        const arr = new Int8Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = this.view.getInt8(this.offset + i);
        }
        this.offset += len;
        return arr;
      }
      case TAG_STRING:
        return this.readString();
      case TAG_LIST: {
        const elementType = this.readUByte();
        const count = this.readInt();
        if (count < 0) {
          throw new Error(`Invalid NBT list length: ${count}`);
        }
        const list: NbtValue[] = new Array(count);
        for (let i = 0; i < count; i++) {
          list[i] = this.readPayload(elementType);
        }
        return list;
      }
      case TAG_COMPOUND: {
        const compound: NbtCompound = {};
        while (this.offset < this.bytes.byteLength) {
          const childType = this.readUByte();
          if (childType === TAG_END) break;
          const name = this.readString();
          compound[name] = this.readPayload(childType);
        }
        return compound;
      }
      case TAG_INT_ARRAY: {
        const len = this.readInt();
        this.ensure(len * 4);
        const arr = new Int32Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = this.readInt();
        }
        return arr;
      }
      case TAG_LONG_ARRAY: {
        const len = this.readInt();
        this.ensure(len * 8);
        const arr = new BigInt64Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = this.readLong();
        }
        return arr;
      }
      default:
        throw new Error(`Unsupported NBT tag type: ${tagType}`);
    }
  }

  parseRoot(): NbtCompound {
    const rootType = this.readUByte();
    if (rootType !== TAG_COMPOUND) {
      throw new Error(`Expected root TAG_Compound (10), got ${rootType}`);
    }
    this.readString(); // root name
    return this.readPayload(TAG_COMPOUND) as NbtCompound;
  }
}

export function parseBedrockNbt(bytes: Uint8Array): NbtCompound {
  return new NbtReader(bytes, true).parseRoot();
}

export function parseJavaNbt(bytes: Uint8Array): NbtCompound {
  return new NbtReader(bytes, false).parseRoot();
}

/** Little-endian Bedrock NBT binary writer for exporting .mcstructure files */
class BedrockNbtWriter {
  private chunks: Uint8Array[] = [];
  private encoder = new TextEncoder();

  writeUByte(v: number): void {
    this.chunks.push(new Uint8Array([v & 0xff]));
  }

  writeUShort(v: number): void {
    const buf = new Uint8Array(2);
    new DataView(buf.buffer).setUint16(0, v, true);
    this.chunks.push(buf);
  }

  writeInt(v: number): void {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setInt32(0, v, true);
    this.chunks.push(buf);
  }

  writeString(str: string): void {
    const encoded = this.encoder.encode(str);
    this.writeUShort(encoded.length);
    this.chunks.push(encoded);
  }

  writeTagHeader(tagType: number, name: string): void {
    this.writeUByte(tagType);
    this.writeString(name);
  }

  toUint8Array(): Uint8Array {
    let total = 0;
    for (const c of this.chunks) total += c.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

export interface BlockMaterialEntry {
  blockId: string;
  displayName: string;
  variantKey: string;
  states: Record<string, string | number | boolean>;
  count: number;
  stacksLabel: string;
  color: string;
  percentage: number;
}

export interface VoxelBlock {
  x: number;
  y: number;
  z: number;
  blockId: string;
  variantKey: string;
  states: Record<string, string | number | boolean>;
  materialIndex: number;
}

export type StructureSourceFormat = 'mcstructure' | 'mcpack' | 'schem' | 'schematic' | 'litematic' | 'json';

export interface ParsedStructure {
  formatVersion: number;
  sourceFormat: StructureSourceFormat;
  size: [number, number, number];
  origin: [number, number, number];
  totalBlocks: number;
  materials: BlockMaterialEntry[];
  voxels: VoxelBlock[];
  layerCounts: number[];
  voxelIndexByCoord: Map<string, number>;
}

export const IGNORED_BLOCKS = new Set([
  'minecraft:air',
  'minecraft:cave_air',
  'minecraft:void_air',
  'minecraft:structure_void',
]);

export function formatStatesMap(states: Record<string, string | number | boolean>): string {
  const keys = Object.keys(states).sort();
  if (keys.length === 0) return '';
  return keys.map((k) => `${k}=${String(states[k])}`).join(', ');
}

export function extractStatesFromCompound(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as NbtCompound)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      result[k] = v;
    } else if (typeof v === 'bigint') {
      result[k] = Number(v);
    }
  }
  return result;
}

export interface RawVoxelInput {
  x: number;
  y: number;
  z: number;
  blockId: string;
  states?: Record<string, string | number | boolean>;
}

/** Builds a normalized ParsedStructure from raw voxel list while preserving block types & states */
export function buildParsedStructure(params: {
  size: [number, number, number];
  origin?: [number, number, number];
  rawVoxels: RawVoxelInput[];
  formatVersion?: number;
  sourceFormat: StructureSourceFormat;
  groupMaterialsByBlockId?: boolean;
}): ParsedStructure {
  const [sizeX, sizeY, sizeZ] = params.size;
  const origin: [number, number, number] = params.origin ?? [0, 0, 0];
  const groupByBase = params.groupMaterialsByBlockId ?? true;

  const counts = new Map<
    string,
    { blockId: string; variantKey: string; states: Record<string, string | number | boolean>; count: number }
  >();

  const cleanVoxels: Array<{
    x: number;
    y: number;
    z: number;
    blockId: string;
    variantKey: string;
    states: Record<string, string | number | boolean>;
    key: string;
  }> = [];

  for (const rv of params.rawVoxels) {
    const { blockId, stateSummary } = normalizeBlockId(rv.blockId);
    if (IGNORED_BLOCKS.has(blockId)) continue;
    if (rv.x < 0 || rv.y < 0 || rv.z < 0 || rv.x >= sizeX || rv.y >= sizeY || rv.z >= sizeZ) continue;

    const states: Record<string, string | number | boolean> = { ...(rv.states ?? {}) };
    if (stateSummary && Object.keys(states).length === 0) {
      for (const pair of stateSummary.split(',')) {
        const [k, v] = pair.split('=').map((s) => s.trim());
        if (k && v !== undefined) states[k] = v;
      }
    }

    const variantKey = formatStatesMap(states);
    // Keep distinct block types separate; optionally distinguish variants when non-directional
    const materialKey = groupByBase ? blockId : variantKey ? `${blockId}[${variantKey}]` : blockId;

    const existing = counts.get(materialKey);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(materialKey, { blockId, variantKey: groupByBase ? '' : variantKey, states: groupByBase ? {} : states, count: 1 });
    }

    cleanVoxels.push({ x: rv.x, y: rv.y, z: rv.z, blockId, variantKey, states, key: materialKey });
  }

  const totalBlocks = cleanVoxels.length;
  const sortedEntries = Array.from(counts.entries()).sort(
    (a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])
  );

  const materialIndexByKey = new Map<string, number>();
  const materials: BlockMaterialEntry[] = sortedEntries.map(([key, item], index) => {
    materialIndexByKey.set(key, index);
    return {
      blockId: item.blockId,
      displayName: formatBlockName(item.blockId),
      variantKey: item.variantKey,
      states: item.states,
      count: item.count,
      stacksLabel: formatStacks(item.count),
      color: getBlockVisualSpec(item.blockId).baseColor,
      percentage: totalBlocks > 0 ? (item.count / totalBlocks) * 100 : 0,
    };
  });

  const layerCounts = new Array<number>(sizeY).fill(0);
  const voxelIndexByCoord = new Map<string, number>();
  const voxels: VoxelBlock[] = new Array(cleanVoxels.length);

  for (let i = 0; i < cleanVoxels.length; i++) {
    const cv = cleanVoxels[i];
    layerCounts[cv.y] += 1;
    voxels[i] = {
      x: cv.x,
      y: cv.y,
      z: cv.z,
      blockId: cv.blockId,
      variantKey: cv.variantKey,
      states: cv.states,
      materialIndex: materialIndexByKey.get(cv.key) ?? 0,
    };
    voxelIndexByCoord.set(`${cv.x},${cv.y},${cv.z}`, i);
  }

  return {
    formatVersion: params.formatVersion ?? 1,
    sourceFormat: params.sourceFormat,
    size: [sizeX, sizeY, sizeZ],
    origin,
    totalBlocks,
    materials,
    voxels,
    layerCounts,
    voxelIndexByCoord,
  };
}

export function parseMcStructure(
  bytes: Uint8Array,
  sourceFormat: StructureSourceFormat = 'mcstructure'
): ParsedStructure {
  const root = parseBedrockNbt(bytes);
  const formatVersion = typeof root.format_version === 'number' ? root.format_version : 1;

  const rawSize = root.size as number[] | undefined;
  if (!Array.isArray(rawSize) || rawSize.length !== 3) {
    throw new Error('Invalid .mcstructure: missing 3D size array');
  }
  const [sizeX, sizeY, sizeZ] = rawSize.map((v) => Number(v)) as [number, number, number];
  if (sizeX <= 0 || sizeY <= 0 || sizeZ <= 0) {
    throw new Error(`Invalid .mcstructure dimensions: ${sizeX}x${sizeY}x${sizeZ}`);
  }

  const rawOrigin = root.structure_world_origin as number[] | undefined;
  const origin: [number, number, number] =
    Array.isArray(rawOrigin) && rawOrigin.length === 3
      ? [Number(rawOrigin[0]), Number(rawOrigin[1]), Number(rawOrigin[2])]
      : [0, 0, 0];

  const structure = root.structure as NbtCompound | undefined;
  if (!structure) {
    throw new Error('Invalid .mcstructure: missing structure compound');
  }

  const blockIndicesLayers = structure.block_indices as NbtValue[] | undefined;
  if (!Array.isArray(blockIndicesLayers) || blockIndicesLayers.length === 0) {
    throw new Error('Invalid .mcstructure: missing block_indices');
  }
  const primaryLayer = blockIndicesLayers[0] as number[];
  if (!Array.isArray(primaryLayer)) {
    throw new Error('Invalid .mcstructure: invalid primary block_indices layer');
  }

  const paletteRoot = structure.palette as NbtCompound | undefined;
  const defaultPalette = paletteRoot?.default as NbtCompound | undefined;
  const rawBlockPalette = defaultPalette?.block_palette as NbtCompound[] | undefined;
  if (!Array.isArray(rawBlockPalette)) {
    throw new Error('Invalid .mcstructure: missing block_palette');
  }

  const paletteEntries = rawBlockPalette.map((entry) => {
    const name = typeof entry?.name === 'string' ? entry.name.toLowerCase() : 'minecraft:air';
    const blockId = name.includes(':') ? name : `minecraft:${name}`;
    const states = extractStatesFromCompound(entry?.states);
    return { blockId, states };
  });

  const rawVoxels: RawVoxelInput[] = [];
  const yzStride = sizeY * sizeZ;
  const expectedCount = sizeX * yzStride;
  const totalEntries = Math.min(primaryLayer.length, expectedCount);

  for (let idx = 0; idx < totalEntries; idx++) {
    const paletteIdx = primaryLayer[idx];
    if (paletteIdx < 0 || paletteIdx >= paletteEntries.length) continue;
    const pe = paletteEntries[paletteIdx];
    if (IGNORED_BLOCKS.has(pe.blockId)) continue;

    const x = Math.floor(idx / yzStride);
    const rem = idx % yzStride;
    const y = Math.floor(rem / sizeZ);
    const z = rem % sizeZ;

    rawVoxels.push({ x, y, z, blockId: pe.blockId, states: pe.states });
  }

  return buildParsedStructure({
    size: [sizeX, sizeY, sizeZ],
    origin,
    rawVoxels,
    formatVersion,
    sourceFormat,
  });
}

/** Encodes any ParsedStructure back into a valid Minecraft Bedrock .mcstructure binary file */
export function encodeMcStructure(structure: ParsedStructure): Uint8Array {
  const [sizeX, sizeY, sizeZ] = structure.size;
  const totalSlots = sizeX * sizeY * sizeZ;
  const yzStride = sizeY * sizeZ;

  // Build deduplicated block palette (preserving blockId + states)
  const paletteKeyToIndex = new Map<string, number>();
  const palette: Array<{ blockId: string; states: Record<string, string | number | boolean> }> = [];

  const indices = new Int32Array(totalSlots);
  indices.fill(-1);

  for (const v of structure.voxels) {
    const key = v.variantKey ? `${v.blockId}[${v.variantKey}]` : v.blockId;
    let pIdx = paletteKeyToIndex.get(key);
    if (pIdx === undefined) {
      pIdx = palette.length;
      paletteKeyToIndex.set(key, pIdx);
      palette.push({ blockId: v.blockId, states: v.states });
    }
    const linear = v.x * yzStride + v.y * sizeZ + v.z;
    if (linear >= 0 && linear < totalSlots) {
      indices[linear] = pIdx;
    }
  }

  const w = new BedrockNbtWriter();
  // Root compound
  w.writeTagHeader(TAG_COMPOUND, '');

  // format_version
  w.writeTagHeader(TAG_INT, 'format_version');
  w.writeInt(1);

  // size: List<Int>[3]
  w.writeTagHeader(TAG_LIST, 'size');
  w.writeUByte(TAG_INT);
  w.writeInt(3);
  w.writeInt(sizeX);
  w.writeInt(sizeY);
  w.writeInt(sizeZ);

  // structure compound
  w.writeTagHeader(TAG_COMPOUND, 'structure');

  // block_indices: List<List<Int>>[2]
  w.writeTagHeader(TAG_LIST, 'block_indices');
  w.writeUByte(TAG_LIST);
  w.writeInt(2);

  // Layer 0 (primary blocks)
  w.writeUByte(TAG_INT);
  w.writeInt(totalSlots);
  for (let i = 0; i < totalSlots; i++) {
    w.writeInt(indices[i]);
  }
  // Layer 1 (waterlogging / secondary layer, all -1)
  w.writeUByte(TAG_INT);
  w.writeInt(totalSlots);
  for (let i = 0; i < totalSlots; i++) {
    w.writeInt(-1);
  }

  // entities: empty List<Compound>
  w.writeTagHeader(TAG_LIST, 'entities');
  w.writeUByte(TAG_COMPOUND);
  w.writeInt(0);

  // palette compound
  w.writeTagHeader(TAG_COMPOUND, 'palette');
  w.writeTagHeader(TAG_COMPOUND, 'default');

  // block_palette: List<Compound>
  w.writeTagHeader(TAG_LIST, 'block_palette');
  w.writeUByte(TAG_COMPOUND);
  w.writeInt(palette.length);
  for (const entry of palette) {
    w.writeTagHeader(TAG_STRING, 'name');
    w.writeString(entry.blockId);

    w.writeTagHeader(TAG_COMPOUND, 'states');
    for (const [sk, sv] of Object.entries(entry.states)) {
      if (typeof sv === 'number') {
        w.writeTagHeader(TAG_INT, sk);
        w.writeInt(sv);
      } else if (typeof sv === 'boolean') {
        w.writeTagHeader(TAG_BYTE, sk);
        w.writeUByte(sv ? 1 : 0);
      } else {
        w.writeTagHeader(TAG_STRING, sk);
        w.writeString(String(sv));
      }
    }
    w.writeUByte(TAG_END); // end states

    w.writeTagHeader(TAG_INT, 'version');
    w.writeInt(18163713);
    w.writeUByte(TAG_END); // end palette entry
  }

  // block_position_data: empty Compound
  w.writeTagHeader(TAG_COMPOUND, 'block_position_data');
  w.writeUByte(TAG_END);

  w.writeUByte(TAG_END); // end default
  w.writeUByte(TAG_END); // end palette
  w.writeUByte(TAG_END); // end structure

  // structure_world_origin
  w.writeTagHeader(TAG_LIST, 'structure_world_origin');
  w.writeUByte(TAG_INT);
  w.writeInt(3);
  w.writeInt(structure.origin[0]);
  w.writeInt(structure.origin[1]);
  w.writeInt(structure.origin[2]);

  w.writeUByte(TAG_END); // end root
  return w.toUint8Array();
}

export type LayerMode = 'full' | 'cumulative' | 'single';

export function filterVoxels(
  voxels: VoxelBlock[],
  layerMode: LayerMode,
  activeLayer: number,
  selectedMaterialId: string | null
): VoxelBlock[] {
  return voxels.filter((v) => {
    if (layerMode === 'single' && v.y !== activeLayer) return false;
    if (layerMode === 'cumulative' && v.y > activeLayer) return false;
    if (selectedMaterialId && v.blockId !== selectedMaterialId) return false;
    return true;
  });
}

export function buildMaterialsCsv(materials: BlockMaterialEntry[]): string {
  const header = 'Block Name,Block ID,Count,Stacks,Share (%)';
  const rows = materials.map(
    (m) =>
      `"${m.displayName.replace(/"/g, '""')}","${m.blockId}",${m.count},"${m.stacksLabel}",${m.percentage.toFixed(1)}`
  );
  return [header, ...rows].join('\n');
}
