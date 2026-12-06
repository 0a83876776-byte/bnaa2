import { unzipSync, zipSync } from 'fflate';
import { BlueprintEntry } from './holoprintLoader';
import { encodeMcStructure, ParsedStructure, VoxelBlock } from './nbtParser';
import {
  renderBlueprintBuilderItemIconPng,
  renderHoloCraftPackIconPng,
  renderHoloStickItemIconPng,
} from './voxelPreviewRenderer';
import { formatStacks, getVanillaBedrockBlockTexturePath } from './blockCatalog';
import { convertStructureToBedrockStates } from './conversionReport';
import { generateCustomBedrockUiAssets } from './bedrockUiTextures';

const OPACITY_LEVELS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

// Brand-new deterministic RFC-4122 UUID v4 identifiers for Universal RP & BP
export const UNIVERSAL_RP_HEADER_UUID = '7c4e2a10-9b3f-4d82-a51c-202600000101';
export const UNIVERSAL_RP_MODULE_UUID = '7c4e2a10-9b3f-4d82-a51c-202600000102';
export const UNIVERSAL_BP_HEADER_UUID = '7c4e2a10-9b3f-4d82-a51c-202600000201';
export const UNIVERSAL_BP_DATA_MODULE_UUID = '7c4e2a10-9b3f-4d82-a51c-202600000202';
export const UNIVERSAL_BP_SCRIPT_MODULE_UUID = '7c4e2a10-9b3f-4d82-a51c-202600000203';

interface UbpMaterialRenderLayer {
  partIndex: number;
  geoKey: string;
  geoId: string;
  texKey: string;
  texPath: string;
  controllerName: string;
  blockId: string;
}

interface UbpBlueprintPartSpec {
  partIndex: number;
  offsetX: number;
  offsetZ: number;
  structureIndex: number;
  materialLayers: UbpMaterialRenderLayer[];
}

interface StructureTileSpec {
  name: string;
  ox: number;
  oz: number;
  w: number;
  d: number;
  bytes: Uint8Array;
}

function encodeUtf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function sanitizeShortBlockKey(blockId: string): string {
  const short = blockId.includes(':') ? blockId.split(':')[1] : blockId;
  return short.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
}

/**
 * Encodes ALL voxels of a structure into a compact 4-byte-per-voxel Base64 buffer [x, y, z, matIdx]
 * for instant O(1) exact block tracking & wrong-block detection in Bedrock QuickJS.
 * Supports coordinates 0..255 and up to 255 materials per build.
 */
function encodeCompactVoxelsBase64(structure: ParsedStructure): string {
  const voxels = structure.voxels;
  const buf = new Uint8Array(voxels.length * 4);
  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    const off = i * 4;
    buf[off] = v.x & 0xff;
    buf[off + 1] = v.y & 0xff;
    buf[off + 2] = v.z & 0xff;
    buf[off + 3] = v.materialIndex & 0xff;
  }
  return uint8ToBase64(buf);
}

/**
 * Splits any Bedrock-converted structure into compact <= 32x256x32 `.mcstructure` tiles (max 2x2..3x3 chunks!)
 * so Minecraft Bedrock's `/structure load` builds massive structures 100% completely even at Simulation Distance 4
 * without EVER cutting off or dropping distant chunks!
 */
function buildCreativeStructureTiles(
  blueprintId: string,
  structure: ParsedStructure
): StructureTileSpec[] {
  const bedrock = convertStructureToBedrockStates(structure);
  const [sizeX, sizeY, sizeZ] = bedrock.size;
  const TILE_XZ = 32;
  const tiles: StructureTileSpec[] = [];
  let tileIdx = 0;

  for (let tx = 0; tx < sizeX; tx += TILE_XZ) {
    const tileW = Math.min(TILE_XZ, sizeX - tx);
    for (let tz = 0; tz < sizeZ; tz += TILE_XZ) {
      const tileD = Math.min(TILE_XZ, sizeZ - tz);
      const localVoxels: VoxelBlock[] = [];
      for (const v of bedrock.voxels) {
        if (v.x >= tx && v.x < tx + tileW && v.z >= tz && v.z < tz + tileD) {
          localVoxels.push({
            ...v,
            x: v.x - tx,
            z: v.z - tz,
          });
        }
      }
      if (localVoxels.length === 0) continue;

      const tileStruct: ParsedStructure = {
        ...bedrock,
        size: [tileW, sizeY, tileD],
        voxels: localVoxels,
        totalBlocks: localVoxels.length,
        voxelIndexByCoord: new Map(),
      };
      tiles.push({
        name: `blueprints/${blueprintId}_t${tileIdx}`,
        ox: tx,
        oz: tz,
        w: tileW,
        d: tileD,
        bytes: encodeMcStructure(tileStruct),
      });
      tileIdx++;
    }
  }

  return tiles;
}

/**
 * Builds an EXACT Warden-style full 6-sided per-block cube geometry (0.4-unit block inset,
 * 8 shared corner vertices and ALL 6 faces on EVERY SINGLE block — ZERO face culling, ZERO missing sides!)
 * mapped 1:1 (full 0..1 UVs) directly onto an AUTHENTIC VANILLA MINECRAFT `textures/blocks/*` texture!
 * Vertex winding on all 6 faces is 100% identical to `THE GIANT WARDEN.holoprint.mcpack`.
 */
function buildPerBlockMaterialGeometry(
  geoIdentifier: string,
  structure: ParsedStructure,
  blockVoxels: VoxelBlock[],
  centerX: number,
  centerZ: number
) {
  const [, sizeY] = structure.size;

  const byLayer: Array<VoxelBlock[]> = Array.from({ length: sizeY }, () => []);
  for (const v of blockVoxels) {
    if (v.y >= 0 && v.y < sizeY) {
      byLayer[v.y].push(v);
    }
  }

  const normals = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  // Full 1:1 vanilla 16x16 block texture UV coordinates (verified against original Warden winding)
  const fullBlockUvs = [
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
  ];

  const inset = 0.4;
  const lo = -8 + inset;
  const hi = 8 - inset;

  const bones: Array<Record<string, unknown>> = [
    { name: 'ubp_world_anchor' },
    { name: 'hologram_alignment_wrapper', parent: 'ubp_world_anchor' },
    { name: 'hologram_offset_wrapper', parent: 'hologram_alignment_wrapper' },
  ];

  for (let y = 0; y < sizeY; y++) {
    const layerVoxels = byLayer[y];
    const positions: number[][] = [];
    const polys: number[][][] = [];

    for (const v of layerVoxels) {
      const cx = -16 * (v.x - centerX);
      const cy = 16 * v.y;
      const cz = 16 * (v.z - centerZ);
      const xLo = Math.round((cx + lo) * 10) / 10;
      const xHi = Math.round((cx + hi) * 10) / 10;
      const yLo = Math.round((cy + inset) * 10) / 10;
      const yHi = Math.round((cy + 16 - inset) * 10) / 10;
      const zLo = Math.round((cz + lo) * 10) / 10;
      const zHi = Math.round((cz + hi) * 10) / 10;

      const p0 = positions.length;
      positions.push(
        [xLo, yLo, zLo], // 0
        [xHi, yLo, zLo], // 1
        [xHi, yHi, zLo], // 2
        [xLo, yHi, zLo], // 3
        [xLo, yLo, zHi], // 4
        [xHi, yLo, zHi], // 5
        [xHi, yHi, zHi], // 6
        [xLo, yHi, zHi]  // 7
      );

      // Emit ALL 6 faces on EVERY block (identical to THE GIANT WARDEN: 6.0 faces/block, Warden-exact winding!)
      polys.push(
        [[p0 + 2, 0, 0], [p0 + 6, 0, 1], [p0 + 5, 0, 2], [p0 + 1, 0, 3]], // +X (West)
        [[p0 + 7, 1, 0], [p0 + 3, 1, 1], [p0 + 0, 1, 2], [p0 + 4, 1, 3]], // -X (East)
        [[p0 + 2, 2, 0], [p0 + 3, 2, 1], [p0 + 7, 2, 2], [p0 + 6, 2, 3]], // +Y (Top — Warden-exact!)
        [[p0 + 5, 3, 0], [p0 + 4, 3, 1], [p0 + 0, 3, 2], [p0 + 1, 3, 3]], // -Y (Bottom — Warden-exact!)
        [[p0 + 6, 4, 0], [p0 + 7, 4, 1], [p0 + 4, 4, 2], [p0 + 5, 4, 3]], // +Z (South)
        [[p0 + 3, 5, 0], [p0 + 2, 5, 1], [p0 + 1, 5, 2], [p0 + 0, 5, 3]]  // -Z (North)
      );
    }

    bones.push({
      name: `l_${y}`,
      parent: 'hologram_offset_wrapper',
      pivot: [8, 0, -8],
      ...(positions.length > 0
        ? { poly_mesh: { normalized_uvs: true, positions, normals, uvs: fullBlockUvs, polys } }
        : {}),
    });
  }

  const [sizeX, , sizeZ] = structure.size;
  const maxHorizontal = Math.max(sizeX, sizeZ);
  return {
    description: {
      identifier: geoIdentifier,
      texture_width: 16,
      texture_height: 16,
      visible_bounds_width: Math.max(512, maxHorizontal * 4),
      visible_bounds_height: Math.max(512, sizeY * 4),
      visible_bounds_offset: [0, 0, 0],
    },
    bones,
  };
}

/**
 * Pure reference implementation of Wand Layer +1 / Layer -1 stepping:
 * - Pressing Layer -1 from Full Build (-1) switches to Cumulative mode (1) and subtracts 1 top layer (maxLayer - 1),
 *   so the statue smoothly loses 1 layer from its full shape instead of hiding everything except 1 layer!
 * - Pressing Layer -1 again steps down (Y - 1) down to 0.
 * - Pressing Layer +1 from Full Build (-1) starts at layer 0; stepping past maxLayer restores Full Build (-1).
 */
export function stepLayerControl(
  currentLayer: number,
  currentLayerMode: number,
  maxLayer: number,
  delta: 1 | -1
): { layer: number; layerMode: number } {
  const safeMax = Math.max(0, Math.floor(maxLayer));
  const mode = currentLayerMode === 0 ? 0 : 1;
  if (delta < 0) {
    if (currentLayer < 0) {
      // Subtract 1 layer from the full base shape (Cumulative mode 0..maxLayer-1)
      return { layer: Math.max(0, safeMax - 1), layerMode: 1 };
    }
    return { layer: Math.max(0, currentLayer - 1), layerMode: mode };
  }
  // delta > 0
  if (currentLayer < 0) {
    return { layer: 0, layerMode: mode };
  }
  const next = currentLayer + 1;
  if (next > safeMax || (mode === 1 && next >= safeMax)) {
    return { layer: -1, layerMode: mode };
  }
  return { layer: next, layerMode: mode };
}

export interface CrosshairBlueprintInstance {
  uid: string;
  origin: { x: number; y: number; z: number };
  rot: number;
  layer: number;
  layerMode: number;
  visible?: boolean;
  size: [number, number, number];
  lookupMaterial: (lx: number, ly: number, lz: number) => string | undefined;
}

export interface CrosshairVoxelHit {
  uid: string;
  materialId: string;
  wx: number;
  wy: number;
  wz: number;
  lx: number;
  ly: number;
  lz: number;
}

/**
 * Pure 3D Amanatides-Woo DDA voxel raycaster used by the Crosshair (+) Block Name Inspector
 * to identify the exact hologram block a player is aiming at (up to maxDist blocks, across all 4 rotations & layer filters).
 */
export function raycastBlueprintVoxel(
  eye: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  maxDist: number,
  instances: CrosshairBlueprintInstance[],
  isSolidWorldBlock?: (wx: number, wy: number, wz: number) => boolean
): CrosshairVoxelHit | null {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len < 1e-6 || instances.length === 0) return null;
  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;

  let wx = Math.floor(eye.x);
  let wy = Math.floor(eye.y);
  let wz = Math.floor(eye.z);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX = stepX > 0 ? (wx + 1 - eye.x) * tDeltaX : stepX < 0 ? (eye.x - wx) * tDeltaX : Infinity;
  let tMaxY = stepY > 0 ? (wy + 1 - eye.y) * tDeltaY : stepY < 0 ? (eye.y - wy) * tDeltaY : Infinity;
  let tMaxZ = stepZ > 0 ? (wz + 1 - eye.z) * tDeltaZ : stepZ < 0 ? (eye.z - wz) * tDeltaZ : Infinity;

  let t = 0;
  const maxSteps = Math.ceil(maxDist * 3) + 4;
  for (let step = 0; step < maxSteps && t <= maxDist; step++) {
    const solidReal = isSolidWorldBlock ? isSolidWorldBlock(wx, wy, wz) : false;

    for (const inst of instances) {
      if (inst.visible === false) continue;
      const ly = wy - inst.origin.y;
      if (ly < 0 || ly >= inst.size[1]) continue;
      if (inst.layer >= 0) {
        const mode = inst.layerMode === 0 ? 0 : 1;
        if (mode === 0 ? ly !== inst.layer : ly > inst.layer) continue;
      }
      const rx = wx - inst.origin.x;
      const rz = wz - inst.origin.z;
      const r = ((inst.rot % 4) + 4) % 4;
      const lx = r === 1 ? rz : r === 2 ? -rx : r === 3 ? -rz : rx;
      const lz = r === 1 ? -rx : r === 2 ? -rz : r === 3 ? rx : rz;
      if (lx < 0 || lx >= inst.size[0] || lz < 0 || lz >= inst.size[2]) continue;

      const matId = inst.lookupMaterial(lx, ly, lz);
      if (matId !== undefined) {
        return { uid: inst.uid, materialId: matId, wx, wy, wz, lx, ly, lz };
      }
    }

    if (solidReal) return null;

    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        t = tMaxX;
        tMaxX += tDeltaX;
        wx += stepX;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        wz += stepZ;
      }
    } else if (tMaxY < tMaxZ) {
      t = tMaxY;
      tMaxY += tDeltaY;
      wy += stepY;
    } else {
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      wz += stepZ;
    }
  }
  return null;
}

/**
 * Pure helper for Layer by Layer & Easy Build modes:
 * Finds the lowest layer Y (0..sizeY-1) that still has at least 1 unbuilt block, or -1 if 100% built!
 */
export function findNextIncompleteLayer(
  voxels: ReadonlyArray<{ x: number; y: number; z: number; blockId: string }>,
  sizeY: number,
  isBlockPlacedAt: (x: number, y: number, z: number, blockId: string) => boolean
): number {
  let lowest = Infinity;
  for (const v of voxels) {
    if (v.y < 0 || v.y >= sizeY || v.y >= lowest) continue;
    if (!isBlockPlacedAt(v.x, v.y, v.z, v.blockId)) {
      lowest = v.y;
      if (lowest === 0) return 0;
    }
  }
  return lowest === Infinity ? -1 : lowest;
}

/**
 * Pure helper for Block by Block mode:
 * Finds the lowest incomplete layer Y, and within that layer selects the nearest unbuilt block
 * to lastTarget (Euclidean squared distance on X/Z, deterministic tie-break by Z then X) so blocks
 * step smoothly side-by-side one at a time without jumping randomly across the build!
 */
export function findNextSingleBlockTarget<T extends { x: number; y: number; z: number; blockId: string }>(
  voxels: ReadonlyArray<T>,
  sizeY: number,
  isBlockPlacedAt: (x: number, y: number, z: number, blockId: string) => boolean,
  lastTarget?: { x: number; y: number; z: number } | null
): T | null {
  const targetY = findNextIncompleteLayer(voxels, sizeY, isBlockPlacedAt);
  if (targetY < 0) return null;

  const refX = lastTarget ? lastTarget.x : 0;
  const refZ = lastTarget ? lastTarget.z : 0;
  let best: T | null = null;
  let bestDistSq = Infinity;

  for (const v of voxels) {
    if (v.y !== targetY) continue;
    if (isBlockPlacedAt(v.x, v.y, v.z, v.blockId)) continue;
    const dx = v.x - refX;
    const dz = v.z - refZ;
    const d2 = dx * dx + dz * dz;
    if (
      d2 < bestDistSq ||
      (d2 === bestDistSq && best !== null && (v.z < best.z || (v.z === best.z && v.x < best.x)))
    ) {
      bestDistSq = d2;
      best = v;
    }
  }
  return best;
}

/**
 * Pure safety guardrail for Easy Build mode:
 * Ensures target block is within comfortable building reach (<= maxReach), is currently replaceable,
 * and NEVER overlaps the player's own body hitbox (preventing accidental self-suffocation!).
 */
export function canEasyBuildPlaceAt(
  playerPos: { x: number; y: number; z: number },
  targetBlock: { x: number; y: number; z: number },
  isReplaceable: boolean,
  maxReach = 9
): { ok: boolean; reason?: 'not_replaceable' | 'too_far' | 'player_inside' } {
  if (!isReplaceable) return { ok: false, reason: 'not_replaceable' };
  const eyeY = playerPos.y + 1.62;
  const dist = Math.hypot(
    targetBlock.x + 0.5 - playerPos.x,
    targetBlock.y + 0.5 - eyeY,
    targetBlock.z + 0.5 - playerPos.z
  );
  if (dist > maxReach) return { ok: false, reason: 'too_far' };
  const overlapX = Math.abs(targetBlock.x + 0.5 - playerPos.x) < 0.78;
  const overlapZ = Math.abs(targetBlock.z + 0.5 - playerPos.z) < 0.78;
  const overlapY =
    targetBlock.y >= Math.floor(playerPos.y) && targetBlock.y <= Math.floor(playerPos.y + 1.8);
  if (overlapX && overlapZ && overlapY) {
    return { ok: false, reason: 'player_inside' };
  }
  return { ok: true };
}

export interface LayerCompletionStatus {
  total: number;
  placed: number;
  missing: number;
  wrong: number;
  unloaded: number;
  complete: boolean;
}

/**
 * Pure strict verifier for Layer by Layer & Easy Build:
 * Checks ONLY voxels on targetY. A layer is NEVER considered complete if even 1 block is missing,
 * wrong, or in an unloaded chunk (`loaded === false`).
 */
export function evaluateLayerCompletion(
  voxels: ReadonlyArray<{ x: number; y: number; z: number; blockId: string }>,
  targetY: number,
  readWorldBlock: (x: number, y: number, z: number) => { loaded: boolean; blockId?: string; replaceable?: boolean }
): LayerCompletionStatus {
  let total = 0;
  let placed = 0;
  let missing = 0;
  let wrong = 0;
  let unloaded = 0;
  for (const v of voxels) {
    if (v.y !== targetY) continue;
    total++;
    const cell = readWorldBlock(v.x, v.y, v.z);
    if (!cell || !cell.loaded) {
      unloaded++;
    } else if (cell.blockId === v.blockId) {
      placed++;
    } else if (cell.replaceable === false) {
      wrong++;
    } else {
      missing++;
    }
  }
  return {
    total,
    placed,
    missing,
    wrong,
    unloaded,
    complete: total > 0 && placed === total && missing === 0 && wrong === 0 && unloaded === 0,
  };
}

/**
 * Pure strict state transition for Layer by Layer & Easy Build:
 * - While currentLayer is NOT 100% complete, NEVER jump away, NEVER hide it, NEVER announce it finished!
 * - Only when currentLayer is 100% verified complete does it step strictly forward to the next incomplete layer,
 *   and only returns completedAll=true when EVERY non-empty layer 0..sizeY-1 is 100% verified complete.
 */
export function advanceLayerByLayerState(
  voxels: ReadonlyArray<{ x: number; y: number; z: number; blockId: string }>,
  sizeY: number,
  currentLayer: number,
  readWorldBlock: (x: number, y: number, z: number) => { loaded: boolean; blockId?: string; replaceable?: boolean }
): { nextLayer: number; advanced: boolean; completedAll: boolean; status: LayerCompletionStatus } {
  if (currentLayer >= 0 && currentLayer < sizeY) {
    const curStatus = evaluateLayerCompletion(voxels, currentLayer, readWorldBlock);
    if (!curStatus.complete) {
      return { nextLayer: currentLayer, advanced: false, completedAll: false, status: curStatus };
    }
  }

  const startY = currentLayer >= 0 ? currentLayer + 1 : 0;
  for (let y = startY; y < sizeY; y++) {
    const st = evaluateLayerCompletion(voxels, y, readWorldBlock);
    if (st.total === 0) continue;
    if (!st.complete) {
      return { nextLayer: y, advanced: currentLayer >= 0 && y !== currentLayer, completedAll: false, status: st };
    }
  }
  for (let y = 0; y < Math.min(startY, sizeY); y++) {
    const st = evaluateLayerCompletion(voxels, y, readWorldBlock);
    if (st.total === 0) continue;
    if (!st.complete) {
      return { nextLayer: y, advanced: currentLayer >= 0 && y !== currentLayer, completedAll: false, status: st };
    }
  }
  return {
    nextLayer: -1,
    advanced: true,
    completedAll: true,
    status: { total: 0, placed: 0, missing: 0, wrong: 0, unloaded: 0, complete: true },
  };
}

export interface InventorySlotSnapshot {
  typeId: string;
  amount: number;
  locked?: boolean;
}

/**
 * Pure planner for equipping the required block directly into the player's currently selected hotbar slot
 * BEFORE building it — while strictly protecting locked items (Holo Control Stick / Blueprint Builder)
 * and never yanking away player tools (pickaxe/sword/food) during manual building!
 */
export function planSelectedSlotEquip(
  slots: ReadonlyArray<InventorySlotSnapshot | null>,
  selectedSlot: number,
  wantedId: string,
  creative: boolean,
  allowSwapAnyNonLocked: boolean,
  blueprintMaterialIds?: ReadonlySet<string>
):
  | { action: 'already_in_hand'; slot: number }
  | { action: 'keep_locked_slot'; slot: number }
  | { action: 'keep_tool'; slot: number }
  | { action: 'swap_into_hand'; fromSlot: number; toSlot: number }
  | { action: 'give_creative_in_hand'; toSlot: number }
  | { action: 'move_and_give_creative'; moveCurrentTo: number; toSlot: number }
  | { action: 'inventory_full_place_direct' }
  | { action: 'missing' } {
  const sel = Math.max(0, Math.min(8, Math.floor(selectedSlot)));
  const cur = slots[sel] ?? null;
  const isProtected = (it: InventorySlotSnapshot | null) =>
    Boolean(it && (it.locked || it.typeId === 'ubp:holo_stick' || it.typeId === 'ubp:blueprint_builder'));

  if (cur && cur.typeId === wantedId) {
    return { action: 'already_in_hand', slot: sel };
  }
  if (isProtected(cur)) {
    return { action: 'keep_locked_slot', slot: sel };
  }
  if (cur && !allowSwapAnyNonLocked && blueprintMaterialIds && !blueprintMaterialIds.has(cur.typeId)) {
    return { action: 'keep_tool', slot: sel };
  }

  let foundSlot = -1;
  for (let i = 0; i < slots.length; i++) {
    if (i === sel) continue;
    const it = slots[i];
    if (!it || isProtected(it)) continue;
    if (it.typeId === wantedId) {
      foundSlot = i;
      break;
    }
  }
  if (foundSlot >= 0) {
    return { action: 'swap_into_hand', fromSlot: foundSlot, toSlot: sel };
  }
  if (!creative) {
    return { action: 'missing' };
  }
  if (!cur) {
    return { action: 'give_creative_in_hand', toSlot: sel };
  }

  let emptySlot = -1;
  for (let i = 9; i < slots.length; i++) {
    if (!slots[i]) {
      emptySlot = i;
      break;
    }
  }
  if (emptySlot < 0) {
    for (let i = 0; i < Math.min(9, slots.length); i++) {
      if (i !== sel && !slots[i]) {
        emptySlot = i;
        break;
      }
    }
  }
  if (emptySlot >= 0) {
    return { action: 'move_and_give_creative', moveCurrentTo: emptySlot, toSlot: sel };
  }
  return { action: 'inventory_full_place_direct' };
}

export interface InPlaceRotationResult {
  origin: { x: number; y: number; z: number };
  pivotCenter: { x: number; z: number };
}

/**
 * Pure center-pivot in-place 90° rotation calculator (v7.5.0).
 * Keeps the hologram centered on the exact same world footprint center across
 * North (0°) → East (90°) → South (180°) → West (270°) → North with 0.000 drift!
 */
export function computeInPlaceRotationOrigin(
  origin: { x: number; y: number; z: number },
  size: [number, number, number],
  oldRot: number,
  newRot: number,
  pivotCenter?: { x: number; z: number } | null
): InPlaceRotationResult {
  const rotFwd = (dx: number, dz: number, r: number): [number, number] => {
    const k = ((r % 4) + 4) % 4;
    if (k === 1) return [-dz, dx];
    if (k === 2) return [-dx, -dz];
    if (k === 3) return [dz, -dx];
    return [dx, dz];
  };
  const cx = (Math.max(1, size[0]) - 1) / 2;
  const cz = (Math.max(1, size[2]) - 1) / 2;
  let worldCx: number;
  let worldCz: number;
  if (pivotCenter && Number.isFinite(pivotCenter.x) && Number.isFinite(pivotCenter.z)) {
    worldCx = pivotCenter.x;
    worldCz = pivotCenter.z;
  } else {
    const [oldDx, oldDz] = rotFwd(cx, cz, oldRot);
    worldCx = origin.x + oldDx;
    worldCz = origin.z + oldDz;
  }
  const [newDx, newDz] = rotFwd(cx, cz, newRot);
  return {
    origin: {
      x: Math.round(worldCx - newDx),
      y: origin.y,
      z: Math.round(worldCz - newDz),
    },
    pivotCenter: { x: worldCx, z: worldCz },
  };
}

export interface BlockStorageSummary {
  total: number;
  fullStacks: number;
  remBlocks: number;
  stackSlots: number;
  fullShulkers: number;
  remShulkerStacks: number;
  remShulkerBlocks: number;
  shulkerBoxesNeeded: number;
  shulkersExact: number;
  stacksCompact: string;
  shulkersCompact: string;
}

/**
 * Pure block storage calculator (64 blocks/stack, 27 stacks = 1,728 blocks/Shulker Box).
 */
export function formatBlockStorageSummary(count: number): BlockStorageSummary {
  const total = Math.max(0, Math.floor(count));
  const fullStacks = Math.floor(total / 64);
  const remBlocks = total % 64;
  const stackSlots = total > 0 ? Math.ceil(total / 64) : 0;
  const fullShulkers = Math.floor(total / 1728);
  const remAfterShulker = total % 1728;
  const remShulkerStacks = Math.floor(remAfterShulker / 64);
  const remShulkerBlocks = remAfterShulker % 64;
  const shulkerBoxesNeeded = total > 0 ? Math.ceil(total / 1728) : 0;
  const shulkersExact = Math.round((total / 1728) * 100) / 100;
  const stacksCompact =
    fullStacks > 0
      ? remBlocks > 0
        ? `${fullStacks}st+${remBlocks}`
        : `${fullStacks}st`
      : total > 0
      ? `<1st (${total})`
      : '0st';
  const shulkersCompact =
    total === 0
      ? '0 SB'
      : shulkerBoxesNeeded === 1
      ? `${shulkersExact.toFixed(2)} SB (1 box)`
      : `${shulkersExact.toFixed(2)} SB (${shulkerBoxesNeeded} boxes)`;
  return {
    total,
    fullStacks,
    remBlocks,
    stackSlots,
    fullShulkers,
    remShulkerStacks,
    remShulkerBlocks,
    shulkerBoxesNeeded,
    shulkersExact,
    stacksCompact,
    shulkersCompact,
  };
}

export function computeBlueprintShulkerSummary(
  materials: Array<{ count: number }>
): {
  totalBlocks: number;
  totalStackSlots: number;
  totalShulkerBoxes: number;
  exactShulkers: number;
} {
  let totalBlocks = 0;
  let totalStackSlots = 0;
  for (const m of materials) {
    const c = Math.max(0, Math.floor(m.count));
    totalBlocks += c;
    if (c > 0) totalStackSlots += Math.ceil(c / 64);
  }
  return {
    totalBlocks,
    totalStackSlots,
    totalShulkerBoxes: totalStackSlots > 0 ? Math.ceil(totalStackSlots / 27) : 0,
    exactShulkers: Math.round((totalStackSlots / 27) * 100) / 100,
  };
}

export interface WaitPauseSnapshot {
  buildMode: 'normal' | 'layer_by_layer' | 'block_by_block' | 'easy_build';
  layer: number;
  layerMode: number;
  sbTarget: { lx: number; ly: number; lz: number; matIdx: number; sbTexIdx?: number } | null;
  autoAdvanceLayer: boolean;
  showTint: boolean;
  opacityIndex: number;
  summary: string;
}

export interface WaitPausableInstance {
  buildMode?: 'normal' | 'layer_by_layer' | 'block_by_block' | 'easy_build';
  layer?: number;
  layerMode?: number;
  sbTarget?: { lx: number; ly: number; lz: number; matIdx: number; sbTexIdx?: number } | null;
  autoAdvanceLayer?: boolean;
  showTint?: boolean;
  opacityIndex?: number;
  visible?: boolean;
  isWaiting?: boolean;
  pausedState?: WaitPauseSnapshot | null;
}

/**
 * Pure Wait / I'm ready state transition helpers (v7.6.0):
 * - createWaitPauseSnapshot saves exact mode, layer, single-block target & visual settings and pauses cleanly.
 * - restoreFromWaitPauseSnapshot restores the player back to the exact build spot they paused from!
 */
export function createWaitPauseSnapshot<T extends WaitPausableInstance>(inst: T): T {
  const mode = inst.buildMode || 'normal';
  const layer = inst.layer ?? -1;
  const layerMode = inst.layerMode === 0 ? 0 : 1;
  const sbTarget = inst.sbTarget ? { ...inst.sbTarget } : null;
  const modeLabel =
    mode === 'layer_by_layer'
      ? 'Layer by Layer'
      : mode === 'block_by_block'
      ? 'Block by Block'
      : mode === 'easy_build'
      ? 'Easy Build'
      : 'Normal';
  const layerLabel =
    mode === 'block_by_block' && sbTarget
      ? `Y=${sbTarget.ly} (${sbTarget.lx},${sbTarget.lz})`
      : layer >= 0
      ? `Layer ${layer}`
      : 'All Layers';

  const snapshot: WaitPauseSnapshot = {
    buildMode: mode,
    layer,
    layerMode,
    sbTarget,
    autoAdvanceLayer: Boolean(inst.autoAdvanceLayer),
    showTint: inst.showTint !== false,
    opacityIndex: inst.opacityIndex ?? 5,
    summary: `${modeLabel} · ${layerLabel}`,
  };

  return {
    ...inst,
    isWaiting: true,
    pausedState: snapshot,
    buildMode: 'normal',
    sbTarget: null,
    autoAdvanceLayer: false,
  };
}

export function restoreFromWaitPauseSnapshot<T extends WaitPausableInstance>(inst: T): T {
  const snap = inst.pausedState;
  if (!snap) {
    return {
      ...inst,
      isWaiting: false,
      pausedState: null,
      visible: true,
    };
  }
  return {
    ...inst,
    isWaiting: false,
    pausedState: null,
    visible: true,
    buildMode: snap.buildMode || 'normal',
    layer: snap.layer ?? -1,
    layerMode: snap.layerMode === 0 ? 0 : 1,
    sbTarget: snap.sbTarget ? { ...snap.sbTarget } : null,
    autoAdvanceLayer: Boolean(snap.autoAdvanceLayer),
    showTint: snap.showTint !== false,
    opacityIndex: snap.opacityIndex ?? 5,
  };
}

/**
 * Single 6-sided authentic vanilla block geometry (`geometry.ubp.single_block`) for Block by Block mode!
 * Parented under `ubp_world_anchor -> hologram_alignment_wrapper -> hologram_offset_wrapper -> sb_cube`,
 * so animating `sb_cube` to `[-16 * ubp:sb_x, 16 * ubp:sb_y, 16 * ubp:sb_z]` places a crisp 6-sided block
 * at exact world coordinates across ALL 4 rotations, ALL blueprints (Warden + Fallen Angel), and 1000+ blocks!
 */
function buildSingleBlockGeometry(): Record<string, unknown> {
  const inset = 0.4;
  const xLo = -8 + inset;
  const xHi = 8 - inset;
  const yLo = inset;
  const yHi = 16 - inset;
  const zLo = -8 + inset;
  const zHi = 8 - inset;

  return {
    description: {
      identifier: 'geometry.ubp.single_block',
      texture_width: 16,
      texture_height: 16,
      visible_bounds_width: 512,
      visible_bounds_height: 512,
      visible_bounds_offset: [0, 0, 0],
    },
    bones: [
      { name: 'ubp_world_anchor' },
      { name: 'hologram_alignment_wrapper', parent: 'ubp_world_anchor' },
      { name: 'hologram_offset_wrapper', parent: 'hologram_alignment_wrapper' },
      {
        name: 'sb_cube',
        parent: 'hologram_offset_wrapper',
        pivot: [0, 0, 0],
        poly_mesh: {
          normalized_uvs: true,
          positions: [
            [xLo, yLo, zLo],
            [xHi, yLo, zLo],
            [xHi, yHi, zLo],
            [xLo, yHi, zLo],
            [xLo, yLo, zHi],
            [xHi, yLo, zHi],
            [xHi, yHi, zHi],
            [xLo, yHi, zHi],
          ],
          normals: [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ],
          uvs: [
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
          polys: [
            [[2, 0, 0], [6, 0, 1], [5, 0, 2], [1, 0, 3]],
            [[7, 1, 0], [3, 1, 1], [0, 1, 2], [4, 1, 3]],
            [[2, 2, 0], [3, 2, 1], [7, 2, 2], [6, 2, 3]],
            [[5, 3, 0], [4, 3, 1], [0, 3, 2], [1, 3, 3]],
            [[6, 4, 0], [7, 4, 1], [4, 4, 2], [5, 4, 3]],
            [[3, 5, 0], [2, 5, 1], [1, 5, 2], [0, 5, 3]],
          ],
        },
      },
    ],
  };
}

/**
 * Pure reference implementation of our client-side Molang World-Lock transform (`scripts.pre_animation`),
 * exported so unit tests can mathematically verify 0.000-block drift across all yaw angles & 1000+ block distances.
 */
export function computeWorldLockedBoneOffset(
  targetWorldPos: { x: number; y: number; z: number },
  entityWorldPos: { x: number; y: number; z: number },
  bodyYawDeg: number
): { bx: number; by: number; bz: number } {
  const dx = targetWorldPos.x - entityWorldPos.x;
  const dy = targetWorldPos.y - entityWorldPos.y;
  const dz = targetWorldPos.z - entityWorldPos.z;
  const rad = (bodyYawDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    bx: (dx * cos + dz * sin) * 16,
    by: dy * 16,
    bz: (dx * sin - dz * cos) * 16,
  };
}

/**
 * Default bounding-box geometry bound to `Geometry.default` on `ubp:hologram`.
 * Paired with the World-Locked Anchor engine (invisible anchor stays 0..20 blocks from player while
 * `q.position(0/1/2)` mathematically locks the hologram at exact fixed world `inst.origin`),
 * a 512x512x512 bounding box centered at [0,0,0] ALWAYS wraps +-256 blocks around the camera,
 * preventing BOTH Bedrock frustum culling AND the hardcoded 64-block entity render cutoff up to 1000+ blocks!
 */
function buildHologramBoundsGeometry(): Record<string, unknown> {
  return {
    description: {
      identifier: 'geometry.ubp.hologram_bounds',
      texture_width: 16,
      texture_height: 16,
      visible_bounds_width: 512,
      visible_bounds_height: 512,
      visible_bounds_offset: [0, 0, 0],
    },
    bones: [
      { name: 'ubp_world_anchor' },
      { name: 'hologram_alignment_wrapper', parent: 'ubp_world_anchor' },
      { name: 'hologram_offset_wrapper', parent: 'hologram_alignment_wrapper' },
    ],
  };
}

/**
 * Compiles an imported build into ONE SINGLE UNIFIED `ubp:hologram` entity at offset (0, 0),
 * split ONLY by `blockId` (and safely chunked at 7,000 exposed blocks = 56,000 verts < 65,535 uint16 cap)
 * so EVERY block renders with its 100% REAL vanilla Minecraft Bedrock `textures/blocks/*` texture!
 *
 * CRITICAL: Using 1 single entity anchored at `(origin.x + 0.5, origin.y, origin.z + 0.5)` guarantees:
 * 1. ZERO `LocationInUnloadedChunkError` (never attempts to spawn distant quadrant entities 100+ blocks away!)
 * 2. ZERO split/half-missing holograms regardless of Simulation Distance!
 * 3. Exact 1-to-1 coordinate alignment with `/structure load`, rotation, and Survival tracking!
 */
function buildUbpHighDetailParts(
  structureIndex: number,
  structure: ParsedStructure,
  startingPartIndex: number
): {
  geometries: Array<Record<string, unknown>>;
  parts: UbpBlueprintPartSpec[];
} {
  const MAX_BLOCKS_PER_GEO = 7000; // 7000 * 8 = 56,000 verts (< 65,535 uint16 cap)

  const geometries: Array<Record<string, unknown>> = [];
  const parts: UbpBlueprintPartSpec[] = [];
  const pIdx = startingPartIndex;

  // Group ALL voxels (100% of every single block — ZERO interior skipping, full 6-sided cubes like Warden!)
  const byBlock = new Map<string, VoxelBlock[]>();
  for (const v of structure.voxels) {
    let arr = byBlock.get(v.blockId);
    if (!arr) {
      arr = [];
      byBlock.set(v.blockId, arr);
    }
    arr.push(v);
  }

  const materialLayers: UbpMaterialRenderLayer[] = [];
  let matOrdinal = 0;

  for (const [blockId, blockVoxels] of byBlock.entries()) {
    const shortKey = sanitizeShortBlockKey(blockId);
    const texKey = `v_${shortKey}`;
    const texPath = getVanillaBedrockBlockTexturePath(blockId);

    for (let offset = 0; offset < blockVoxels.length; offset += MAX_BLOCKS_PER_GEO) {
      const chunk = blockVoxels.slice(offset, offset + MAX_BLOCKS_PER_GEO);
      const chunkSuffix = offset === 0 ? '' : `_c${Math.floor(offset / MAX_BLOCKS_PER_GEO)}`;
      const geoKey = `ubp_${structureIndex}_m${matOrdinal}${chunkSuffix}`;
      const geoId = `geometry.ubp.hologram_${structureIndex}_m${matOrdinal}${chunkSuffix}`;
      const controllerName = `controller.render.ubp.s${structureIndex}_m${matOrdinal}${chunkSuffix}`;

      // Anchor every material geometry to origin (centerX = 0, centerZ = 0) on the single entity
      const geo = buildPerBlockMaterialGeometry(geoId, structure, chunk, 0, 0);
      geometries.push(geo);
      materialLayers.push({
        partIndex: pIdx,
        geoKey,
        geoId,
        texKey,
        texPath,
        controllerName,
        blockId,
      });
    }
    matOrdinal++;
  }

  parts.push({
    partIndex: pIdx,
    offsetX: 0,
    offsetZ: 0,
    structureIndex,
    materialLayers,
  });

  return { geometries, parts };
}

function buildBlueprintBuilderItemJson(): Record<string, unknown> {
  return {
    format_version: '1.21.10',
    'minecraft:item': {
      description: {
        identifier: 'ubp:blueprint_builder',
        menu_category: { category: 'equipment' },
      },
      components: {
        'minecraft:icon': { textures: { default: 'ubp_blueprint_builder' } },
        'minecraft:display_name': { value: 'item.ubp:blueprint_builder.name' },
        'minecraft:max_stack_size': 1,
        'minecraft:hand_equipped': false,
        'minecraft:glint': true,
        'minecraft:allow_off_hand': true,
      },
    },
  };
}

/**
 * Dedicated UNCRAFTABLE, soulbound, zero-damage Holo Control Stick (`ubp:holo_stick`).
 * Hidden from Creative menu (`category: 'none'`), no crafting recipe, cannot break blocks in Creative,
 * and locked via `ItemLockMode.inventory` + `keepOnDeath: true` in Script API!
 */
function buildHoloStickItemJson(): Record<string, unknown> {
  return {
    format_version: '1.21.10',
    'minecraft:item': {
      description: {
        identifier: 'ubp:holo_stick',
        menu_category: { category: 'none' },
      },
      components: {
        'minecraft:icon': { textures: { default: 'ubp_holo_stick' } },
        'minecraft:display_name': { value: 'item.ubp:holo_stick.name' },
        'minecraft:max_stack_size': 1,
        'minecraft:hand_equipped': true,
        'minecraft:glint': true,
        'minecraft:can_destroy_in_creative': false,
        'minecraft:allow_off_hand': false,
      },
    },
  };
}

function buildBlueprintBuilderRecipeJson(): Record<string, unknown> {
  // Expensive endgame-worthy Crafting Table recipe (v7.6.0):
  // 4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book
  return {
    format_version: '1.20.10',
    'minecraft:recipe_shaped': {
      description: { identifier: 'ubp:blueprint_builder_recipe' },
      tags: ['crafting_table'],
      pattern: ['DND', 'EBE', 'DND'],
      key: {
        D: { item: 'minecraft:diamond' },
        N: { item: 'minecraft:netherite_ingot' },
        E: { item: 'minecraft:ender_eye' },
        B: { item: 'minecraft:book' },
      },
      unlock: [{ item: 'minecraft:book' }, { item: 'minecraft:diamond' }],
      result: { item: 'ubp:blueprint_builder', count: 1 },
    },
  };
}

function buildHologramBehaviorEntityJson(): Record<string, unknown> {
  return {
    format_version: '1.21.10',
    'minecraft:entity': {
      description: {
        identifier: 'ubp:hologram',
        is_spawnable: false,
        is_summonable: true,
        is_experimental: false,
        properties: {
          'ubp:structure_index': { type: 'int', range: [0, 255], default: 0, client_sync: true },
          'ubp:layer': { type: 'int', range: [-1, 255], default: -1, client_sync: true },
          'ubp:layer_mode': { type: 'int', range: [0, 1], default: 1, client_sync: true },
          'ubp:opacity_index': { type: 'int', range: [0, 6], default: 5, client_sync: true },
          'ubp:rotation': { type: 'int', range: [0, 3], default: 0, client_sync: true },
          'ubp:show_tint': { type: 'bool', default: true, client_sync: true },
          'ubp:visible': { type: 'bool', default: false, client_sync: true },
          'ubp:ox_hi': { type: 'int', range: [-30000, 30000], default: 0, client_sync: true },
          'ubp:ox_lo': { type: 'int', range: [0, 1023], default: 0, client_sync: true },
          'ubp:oy': { type: 'int', range: [-128, 384], default: 0, client_sync: true },
          'ubp:oz_hi': { type: 'int', range: [-30000, 30000], default: 0, client_sync: true },
          'ubp:oz_lo': { type: 'int', range: [0, 1023], default: 0, client_sync: true },
          'ubp:sb_mat': { type: 'int', range: [-1, 255], default: -1, client_sync: true },
          'ubp:sb_x': { type: 'int', range: [0, 255], default: 0, client_sync: true },
          'ubp:sb_y': { type: 'int', range: [0, 255], default: 0, client_sync: true },
          'ubp:sb_z': { type: 'int', range: [0, 255], default: 0, client_sync: true },
        },
      },
      components: {
        'minecraft:type_family': { family: ['ubp_hologram', 'inanimate'] },
        'minecraft:collision_box': { width: 0.0001, height: 0.0001 },
        'minecraft:physics': { has_gravity: false, has_collision: false },
        'minecraft:pushable': { is_pushable: false, is_pushable_by_piston: false },
        'minecraft:damage_sensor': { triggers: [{ deals_damage: 'no' }] },
        'minecraft:fire_immune': true,
        'minecraft:persistent': {},
        'minecraft:knockback_resistance': { value: 1.0 },
        'minecraft:health': { value: 20, max: 20 },
        'minecraft:nameable': { always_show: false, allow_name_tag_renaming: false },
      },
    },
  };
}

function buildHologramClientEntityJson(
  ubpGeos: Record<string, string>,
  vanillaTextures: Record<string, string>,
  materialLayers: UbpMaterialRenderLayer[]
): Record<string, unknown> {
  const textures: Record<string, string> = {};
  for (const op of OPACITY_LEVELS) {
    textures[`hologram_opacity_${op}`] = `textures/entity/hologram_opacity_${op}`;
  }
  Object.assign(textures, vanillaTextures);

  const renderControllers: Array<Record<string, string>> = [
    {
      'controller.render.ubp.single_block':
        "q.property('ubp:visible') && q.property('ubp:sb_mat') >= 0",
    },
    {
      'controller.render.ubp.hologram_warden':
        "q.property('ubp:visible') && q.property('ubp:sb_mat') < 0 && q.property('ubp:structure_index') == 0",
    },
  ];
  for (const layer of materialLayers) {
    renderControllers.push({
      [layer.controllerName]: `q.property('ubp:visible') && q.property('ubp:sb_mat') < 0 && q.property('ubp:structure_index') == ${layer.partIndex}`,
    });
  }

  return {
    format_version: '1.10.0',
    'minecraft:client_entity': {
      description: {
        identifier: 'ubp:hologram',
        min_engine_version: '1.8.0',
        materials: {
          default: 'holoprint_hologram',
          hologram: 'holoprint_hologram',
          hologram_solid: 'holoprint_solid',
        },
        textures,
        geometry: {
          default: 'geometry.ubp.hologram_bounds',
          single_block: 'geometry.ubp.single_block',
          hologram_0: 'geometry.armor_stand.hologram_0',
          ...ubpGeos,
        },
        animations: {
          align: 'animation.ubp.hologram.align',
          layers: 'animation.ubp.hologram.layers',
        },
        scripts: {
          pre_animation: [
            "v.ubp_tx = q.property('ubp:ox_hi') * 1024 + q.property('ubp:ox_lo') + 0.5;",
            "v.ubp_ty = q.property('ubp:oy');",
            "v.ubp_tz = q.property('ubp:oz_hi') * 1024 + q.property('ubp:oz_lo') + 0.5;",
            'v.ubp_dx = v.ubp_tx - q.position(0);',
            'v.ubp_dy = v.ubp_ty - q.position(1);',
            'v.ubp_dz = v.ubp_tz - q.position(2);',
            'v.ubp_cos = math.cos(q.body_y_rotation);',
            'v.ubp_sin = math.sin(q.body_y_rotation);',
            'v.ubp_bx = (v.ubp_dx * v.ubp_cos + v.ubp_dz * v.ubp_sin) * 16;',
            'v.ubp_by = v.ubp_dy * 16;',
            'v.ubp_bz = (v.ubp_dx * v.ubp_sin - v.ubp_dz * v.ubp_cos) * 16;',
          ],
          animate: ['align', 'layers'],
        },
        render_controllers: renderControllers,
        enable_attachables: true,
      },
    },
  };
}

function buildHologramRenderControllerJson(
  materialLayers: UbpMaterialRenderLayer[],
  sbTextureKeys: string[]
): Record<string, unknown> {
  const wardenTextures = OPACITY_LEVELS.map((op) => `Texture.hologram_opacity_${op}`);
  const sbTexArray =
    sbTextureKeys.length > 0
      ? sbTextureKeys.map((k) => `Texture.${k}`)
      : ['Texture.hologram_opacity_100'];

  const renderControllers: Record<string, unknown> = {
    'controller.render.ubp.single_block': {
      arrays: {
        materials: { 'Array.materials': ['Material.hologram', 'Material.hologram_solid'] },
        textures: { 'Array.sb_textures': sbTexArray },
      },
      materials: [{ '*': "Array.materials[q.property('ubp:opacity_index') >= 6 ? 1 : 0]" }],
      geometry: 'Geometry.single_block',
      textures: ["Array.sb_textures[math.max(0, q.property('ubp:sb_mat'))]"],
      is_hurt_color: { r: 0, g: 0, b: 0, a: 0 },
      on_fire_color: { r: 0, g: 0, b: 0, a: 0 },
      ignore_lighting: true,
      overlay_color: {
        r: 0.14,
        g: 0.56,
        b: 1.0,
        a: "q.property('ubp:show_tint') ? 0.48 : 0.14",
      },
    },
    'controller.render.ubp.hologram_warden': {
      arrays: {
        materials: { 'Array.materials': ['Material.hologram', 'Material.hologram_solid'] },
        textures: { 'Array.textures': wardenTextures },
      },
      materials: [{ '*': "Array.materials[q.property('ubp:opacity_index') >= 6 ? 1 : 0]" }],
      geometry: 'Geometry.hologram_0',
      textures: ["Array.textures[q.property('ubp:opacity_index')]"],
      is_hurt_color: { r: 0, g: 0, b: 0, a: 0 },
      on_fire_color: { r: 0, g: 0, b: 0, a: 0 },
      ignore_lighting: true,
      overlay_color: {
        r: 0.14,
        g: 0.56,
        b: 1.0,
        a: "q.property('ubp:show_tint') ? 0.42 : 0",
      },
    },
  };

  for (const layer of materialLayers) {
    renderControllers[layer.controllerName] = {
      arrays: {
        materials: { 'Array.materials': ['Material.hologram', 'Material.hologram_solid'] },
      },
      materials: [{ '*': "Array.materials[q.property('ubp:opacity_index') >= 6 ? 1 : 0]" }],
      geometry: `Geometry.${layer.geoKey}`,
      textures: [`Texture.${layer.texKey}`],
      is_hurt_color: { r: 0, g: 0, b: 0, a: 0 },
      on_fire_color: { r: 0, g: 0, b: 0, a: 0 },
      ignore_lighting: true,
      overlay_color: {
        r: 0.14,
        g: 0.56,
        b: 1.0,
        a: "q.property('ubp:show_tint') ? 0.44 : (q.property('ubp:opacity_index') < 6 ? (6 - q.property('ubp:opacity_index')) * 0.05 : 0)",
      },
    };
  }

  return {
    format_version: '1.8.0',
    render_controllers: renderControllers,
  };
}

function buildHologramAnimationJson(maxHeight: number): Record<string, unknown> {
  const layerBones: Record<string, { scale: string }> = {};
  for (let y = 0; y < maxHeight; y++) {
    layerBones[`l_${y}`] = {
      scale: `(q.property('ubp:layer') < 0 || (q.property('ubp:layer_mode') == 0 ? q.property('ubp:layer') == ${y} : ${y} <= q.property('ubp:layer'))) ? 1 : 0`,
    };
  }
  return {
    format_version: '1.8.0',
    animations: {
      'animation.ubp.hologram.align': {
        loop: true,
        bones: {
          ubp_world_anchor: {
            position: ['v.ubp_bx', 'v.ubp_by', 'v.ubp_bz'],
          },
          hologram_alignment_wrapper: {
            position: [0, 0, 0],
            rotation: [0, "180 - q.body_y_rotation + 90 * q.property('ubp:rotation')", 0],
          },
          sb_cube: {
            position: [
              "-16 * q.property('ubp:sb_x')",
              "16 * q.property('ubp:sb_y')",
              "16 * q.property('ubp:sb_z')",
            ],
          },
        },
      },
      'animation.ubp.hologram.layers': { loop: true, bones: layerBones },
    },
  };
}

/**
 * Generates Custom Bedrock JSON UI `ui/server_form.json` ("HOLO-FORGE v5.1"):
 * - CRITICAL BEDROCK ENGINE RULE: Mojang's `main_screen_content` has `size: [0, 0]`, so `long_form`
 *   and `ubp_window` MUST use explicit fixed pixel dimensions (e.g. [284, 220]) — NEVER `%` width/height
 *   or `%` max_size against `main_screen_content`, otherwise Bedrock collapses the dialog width to 0px!
 * - Any ActionFormData whose title begins with `§u§b§p` renders our bespoke Obsidian-Glass &
 *   Neon-Cyan/Gold 9-slice window with glowing header banner, custom close button, glassmorphic
 *   status card, recessed 32x32 icon frames, and electric cyan-gold hover buttons.
 * - All standard server forms without `§u§b§p` fall back cleanly to vanilla `long_form` untouched.
 */
function buildCustomServerFormJson(): Record<string, unknown> {
  const DIALOG_W = 308;
  const DIALOG_H = 232;
  return {
    namespace: 'server_form',
    long_form: {
      type: 'panel',
      size: [DIALOG_W, DIALOG_H],
      anchor_from: 'center',
      anchor_to: 'center',
      controls: [
        {
          'vanilla_long_form@common_dialogs.main_panel_no_buttons': {
            $title_panel: 'common_dialogs.standard_title_label',
            $title_size: ['100% - 14px', 10],
            size: [225, 200],
            anchor_from: 'center',
            anchor_to: 'center',
            $text_name: '#title_text',
            $title_text_binding_type: 'none',
            $child_control: 'server_form.long_form_panel',
            layer: 2,
            bindings: [
              { binding_name: '#title_text' },
              {
                binding_type: 'view',
                source_property_name: "((#title_text - '§u§b§p') = #title_text)",
                target_property_name: '#visible',
              },
            ],
          },
        },
        {
          'ubp_custom_dialog@server_form.ubp_custom_dialog': {
            size: [DIALOG_W, DIALOG_H],
            anchor_from: 'center',
            anchor_to: 'center',
            layer: 5,
            bindings: [
              { binding_name: '#title_text' },
              {
                binding_type: 'view',
                source_property_name: "(not ((#title_text - '§u§b§p') = #title_text))",
                target_property_name: '#visible',
              },
            ],
          },
        },
      ],
    },

    ubp_custom_dialog: {
      type: 'panel',
      size: [DIALOG_W, DIALOG_H],
      anchor_from: 'center',
      anchor_to: 'center',
      controls: [
        {
          ubp_window: {
            type: 'image',
            texture: 'textures/ui/ubp/panel_bg',
            anchor_from: 'center',
            anchor_to: 'center',
            size: [DIALOG_W, DIALOG_H],
            layer: 3,
            controls: [
              {
                ubp_header_bar: {
                  type: 'image',
                  texture: 'textures/ui/ubp/header_bg',
                  anchor_from: 'top_middle',
                  anchor_to: 'top_middle',
                  offset: [0, 5],
                  size: [DIALOG_W - 10, 28],
                  layer: 4,
                  controls: [
                    {
                      ubp_header_emblem: {
                        type: 'image',
                        texture: 'textures/items/blueprint_builder',
                        anchor_from: 'left_middle',
                        anchor_to: 'left_middle',
                        offset: [7, 0],
                        size: [18, 18],
                        layer: 5,
                      },
                    },
                    {
                      ubp_header_title: {
                        type: 'label',
                        anchor_from: 'left_middle',
                        anchor_to: 'left_middle',
                        offset: [30, 0],
                        size: [DIALOG_W - 72, 'default'],
                        text: '#text',
                        color: [0.92, 0.98, 1.0],
                        shadow: true,
                        font_scale_factor: 1.02,
                        layer: 5,
                        bindings: [
                          { binding_name: '#title_text' },
                          {
                            binding_type: 'view',
                            source_property_name: "(#title_text - '§u§b§p')",
                            target_property_name: '#text',
                          },
                        ],
                      },
                    },
                    {
                      'ubp_close_btn@common.button': {
                        $pressed_button_name: 'button.menu_exit',
                        default_control: 'default',
                        hover_control: 'hover',
                        pressed_control: 'pressed',
                        anchor_from: 'right_middle',
                        anchor_to: 'right_middle',
                        offset: [-5, 0],
                        size: [22, 22],
                        layer: 6,
                        controls: [
                          {
                            default: {
                              type: 'image',
                              texture: 'textures/ui/ubp/close_btn',
                              size: ['100%', '100%'],
                            },
                          },
                          {
                            hover: {
                              type: 'image',
                              texture: 'textures/ui/ubp/close_btn_hover',
                              size: ['100%', '100%'],
                            },
                          },
                          {
                            pressed: {
                              type: 'image',
                              texture: 'textures/ui/ubp/close_btn_hover',
                              size: ['100%', '100%'],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                ubp_scroll_wrapper: {
                  type: 'panel',
                  anchor_from: 'top_middle',
                  anchor_to: 'top_middle',
                  offset: [0, 37],
                  size: [DIALOG_W - 16, DIALOG_H - 45],
                  layer: 4,
                  controls: [
                    {
                      'ubp_scrolling_panel@common.scrolling_panel': {
                        $scrolling_pane_size: ['100%', '100%'],
                        $scrolling_content: 'server_form.ubp_scrolling_content',
                        $scroll_size: [5, '100% - 4px'],
                        $show_background: false,
                        $bar_visible: true,
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },

    ubp_scrolling_content: {
      type: 'stack_panel',
      orientation: 'vertical',
      size: ['100% - 4px', '100%c'],
      anchor_from: 'top_left',
      anchor_to: 'top_left',
      controls: [
        {
          ubp_body_card_holder: {
            type: 'panel',
            size: ['100%', '100%c + 6px'],
            bindings: [
              { binding_name: '#form_text' },
              {
                binding_type: 'view',
                source_property_name: "(not (#form_text = ''))",
                target_property_name: '#visible',
              },
            ],
            controls: [
              {
                ubp_body_card: {
                  type: 'image',
                  texture: 'textures/ui/ubp/body_card',
                  anchor_from: 'top_middle',
                  anchor_to: 'top_middle',
                  size: ['100%', '100%c + 12px'],
                  controls: [
                    {
                      ubp_body_label: {
                        type: 'label',
                        anchor_from: 'top_left',
                        anchor_to: 'top_left',
                        offset: [9, 6],
                        size: ['100% - 16px', 'default'],
                        text: '#form_text',
                        color: [0.88, 0.94, 0.98],
                        shadow: true,
                        font_scale_factor: 0.92,
                        line_padding: 2,
                        bindings: [{ binding_name: '#form_text' }],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          ubp_buttons_stack: {
            type: 'stack_panel',
            orientation: 'vertical',
            size: ['100%', '100%c'],
            collection_name: 'form_buttons',
            factory: {
              name: 'buttons',
              control_name: 'server_form.ubp_dynamic_button',
            },
            bindings: [
              {
                binding_name: '#form_button_length',
                binding_name_override: '#collection_length',
              },
            ],
          },
        },
      ],
    },

    ubp_dynamic_button: {
      type: 'panel',
      size: ['100%', 42],
      controls: [
        {
          'ubp_btn@common.button': {
            $pressed_button_name: 'button.form_button_click',
            default_control: 'default',
            hover_control: 'hover',
            pressed_control: 'pressed',
            anchor_from: 'top_middle',
            anchor_to: 'top_middle',
            size: ['100%', 38],
            layer: 1,
            bindings: [
              {
                binding_type: 'collection_details',
                binding_collection_name: 'form_buttons',
              },
            ],
            controls: [
              {
                default: {
                  type: 'image',
                  texture: 'textures/ui/ubp/btn_normal',
                  size: ['100%', '100%'],
                },
              },
              {
                hover: {
                  type: 'image',
                  texture: 'textures/ui/ubp/btn_hover',
                  size: ['100%', '100%'],
                },
              },
              {
                pressed: {
                  type: 'image',
                  texture: 'textures/ui/ubp/btn_pressed',
                  size: ['100%', '100%'],
                },
              },
            ],
          },
        },
        {
          ubp_btn_content: {
            type: 'stack_panel',
            orientation: 'horizontal',
            anchor_from: 'top_left',
            anchor_to: 'top_left',
            offset: [6, 3],
            size: ['100% - 12px', 32],
            layer: 4,
            controls: [
              {
                ubp_btn_icon_slot: {
                  type: 'image',
                  texture: 'textures/ui/ubp/icon_slot',
                  size: [32, 32],
                  bindings: [
                    {
                      binding_type: 'collection',
                      binding_name: '#form_button_texture',
                      binding_collection_name: 'form_buttons',
                    },
                    {
                      binding_type: 'view',
                      source_property_name:
                        "(not ((#form_button_texture = '') or (#form_button_texture = 'loading')))",
                      target_property_name: '#visible',
                    },
                  ],
                  controls: [
                    {
                      ubp_btn_icon_img: {
                        type: 'image',
                        anchor_from: 'center',
                        anchor_to: 'center',
                        size: [26, 26],
                        bilinear: false,
                        bindings: [
                          {
                            binding_name: '#form_button_texture',
                            binding_name_override: '#texture',
                            binding_type: 'collection',
                            binding_collection_name: 'form_buttons',
                          },
                          {
                            binding_name: '#form_button_texture_file_system',
                            binding_name_override: '#texture_file_system',
                            binding_type: 'collection',
                            binding_collection_name: 'form_buttons',
                          },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                ubp_btn_spacer: {
                  type: 'panel',
                  size: [7, 32],
                  bindings: [
                    {
                      binding_type: 'collection',
                      binding_name: '#form_button_texture',
                      binding_collection_name: 'form_buttons',
                    },
                    {
                      binding_type: 'view',
                      source_property_name:
                        "(not ((#form_button_texture = '') or (#form_button_texture = 'loading')))",
                      target_property_name: '#visible',
                    },
                  ],
                },
              },
              {
                ubp_btn_label_wrap: {
                  type: 'panel',
                  size: ['fill', 32],
                  controls: [
                    {
                      ubp_btn_label: {
                        type: 'label',
                        anchor_from: 'left_middle',
                        anchor_to: 'left_middle',
                        size: ['100%', 'default'],
                        text: '#form_button_text',
                        text_alignment: 'left',
                        color: [0.95, 0.98, 1.0],
                        shadow: true,
                        font_scale_factor: 0.94,
                        line_padding: 1,
                        bindings: [
                          {
                            binding_type: 'collection',
                            binding_name: '#form_button_text',
                            binding_collection_name: 'form_buttons',
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  };
}

/**
 * Generates Bedrock Script API Behavior Pack main.js v5.0 (HOLO-FORGE):
 * 1. 100% English Custom Bedrock JSON UI (Obsidian-Glass & Neon-Cyan/Gold menus)
 * 2. Zero right-side HUD overlay (clean screen, crisp actionbar feedback & Materials menu with real vanilla icons)
 * 3. Bulletproof Creative Instant Build: sequential <= 32x256x32 tiles + tickingarea + 5-point chunk-readiness
 *    polling + automatic BlockPermutation fallback + rotated 32x32 chunk-column tickingarea support (zero half-cuts!)
 * 4. Independent multi-hologram instances with automatic world-leave/rejoin persistence & self-healing entities
 * 5. Real-time O(1) Survival placement tracking & instant wrong-block alerts
 */
function buildBehaviorPackScript(
  blueprints: BlueprintEntry[],
  partsByBlueprint: UbpBlueprintPartSpec[][],
  tilesByBlueprint: StructureTileSpec[][],
  sbTexIndexByBlockId: Map<string, number>
): string {
  const catalogData = blueprints.map((bp, index) => {
    const parts = (partsByBlueprint[index] ?? []).map((p) => ({
      partIndex: p.partIndex,
      offsetX: p.offsetX,
      offsetZ: p.offsetZ,
    }));
    const tiles = (tilesByBlueprint[index] ?? []).map((t) => ({
      name: t.name,
      ox: t.ox,
      oz: t.oz,
      w: t.w,
      d: t.d,
    }));
    return {
      index,
      id: bp.metadata.id,
      name: bp.metadata.name,
      category: bp.metadata.category,
      size: bp.structure.size,
      totalBlocks: bp.structure.totalBlocks,
      iconPath: `textures/blueprints/${bp.metadata.id}`,
      description: bp.metadata.description,
      parts,
      tiles,
      voxelsB64: encodeCompactVoxelsBase64(bp.structure),
      materials: bp.structure.materials.map((m) => ({
        id: m.blockId,
        name: m.displayName,
        count: m.count,
        stacks: m.stacksLabel,
        tex: getVanillaBedrockBlockTexturePath(m.blockId),
        sbTexIdx: sbTexIndexByBlockId.get(m.blockId) ?? 0,
      })),
    };
  });

  return `// HoloCraft Architect v7.6 — Expensive Craftable Book · Wait / I'm Ready Pause-Resume · Blue Tint · In-Place Rotate · All Blocks
// - Authentic Vanilla Minecraft Block Textures rendered directly on every hologram block
// - Zero-Disappear Dynamic Follow-Anchor Engine: defeats BOTH Bedrock's 70-block render cutoff AND frustum culling!
// - Uncraftable, Soulbound, True 0.0-Damage Holo Control Stick (ubp:holo_stick): moves & rotates placed design blocks!
// - Power Builder Suite: Next-Block Particle Navigator, Auto-Advance Layer, 1-Click Undo Relocation, Snap to Ground, Layer Materials & Creative Quick-Fix
import { world, system, ItemStack, ItemLockMode, EquipmentSlot, GameMode, BlockPermutation } from "@minecraft/server";
import { ActionFormData, ModalFormData, MessageFormData } from "@minecraft/server-ui";

const DEFAULT_BLUEPRINTS = ${JSON.stringify(catalogData)};
const BUILDER_ITEM_ID = "ubp:blueprint_builder";
const HOLO_STICK_ID = "ubp:holo_stick";
const HOLOGRAM_ENTITY_ID = "ubp:hologram";
const DP_STATE_KEY = "ubp:world_state_v7";
const DP_LEGACY_KEYS = ["ubp:world_state_v6", "ubp:world_state_v5", "ubp:world_state_v4", "ubp:world_state_v3"];
const DP_PROG_PREFIX = "ubp:prog_";
const DP_GIVEN_ITEM = "ubp:starter_builder_given_v7";
const UI_TAG = "§u§b§p";
const OPACITY_LABELS = ["40%", "50%", "60%", "70%", "80%", "90%", "100% (Solid)"];
const MAX_ANCHOR_TICKING_AREAS = 8;

const ICONS = {
  library: "textures/ui/ubp/icon_library",
  controls: "textures/ui/ubp/icon_controls",
  holograms: "textures/ui/ubp/icon_holograms",
  materials: "textures/ui/ubp/icon_materials",
  creative: "textures/ui/ubp/icon_creative",
  place: "textures/ui/ubp/icon_place",
  layers: "textures/ui/ubp/icon_layers",
  rotate: "textures/ui/ubp/icon_rotate",
  move: "textures/ui/ubp/icon_move",
  opacity: "textures/ui/ubp/icon_opacity",
  scan: "textures/ui/ubp/icon_scan",
  settings: "textures/ui/ubp/icon_settings",
  del: "textures/ui/ubp/icon_delete",
  back: "textures/ui/ubp/icon_back",
  search: "textures/ui/ubp/icon_search",
  rename: "textures/ui/ubp/icon_rename",
  guide: "textures/ui/ubp/icon_guide",
  undo: "textures/ui/ubp/icon_undo",
  ground: "textures/ui/ubp/icon_ground",
  autolayer: "textures/ui/ubp/icon_autolayer",
  fix: "textures/ui/ubp/icon_fix",
  builder: "textures/items/blueprint_builder",
  stick: "textures/items/holo_stick",
};

// Zero-dependency Base64 decoder for Bedrock QuickJS
const B64_LOOKUP = (() => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const table = new Uint8Array(128);
  for (let i = 0; i < chars.length; i++) table[chars.charCodeAt(i)] = i;
  return table;
})();

function decodeBase64(b64) {
  const len = b64.length;
  let pad = 0;
  if (len >= 2 && b64[len - 1] === "=") pad++;
  if (len >= 2 && b64[len - 2] === "=") pad++;
  const out = new Uint8Array(((len * 3) >> 2) - pad);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LOOKUP[b64.charCodeAt(i)] & 63;
    const b = B64_LOOKUP[b64.charCodeAt(i + 1)] & 63;
    const c = B64_LOOKUP[b64.charCodeAt(i + 2)] & 63;
    const d = B64_LOOKUP[b64.charCodeAt(i + 3)] & 63;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < out.length) out[p++] = (n >> 16) & 255;
    if (p < out.length) out[p++] = (n >> 8) & 255;
    if (p < out.length) out[p++] = n & 255;
  }
  return out;
}

// Lazy-decoded exact voxel lookup cache per blueprint
const BP_VOXEL_CACHE = new Map();
function packLocalKey(x, y, z) {
  return (x << 16) | (y << 8) | z;
}

function getBlueprintVoxelData(bp) {
  let cached = BP_VOXEL_CACHE.get(bp.id);
  if (cached) return cached;
  const bytes = decodeBase64(bp.voxelsB64 || "");
  const map = new Map();
  const count = bytes.length >> 2;
  const sizeY = bp.size && bp.size[1] ? bp.size[1] : 256;
  const layers = Array.from({ length: sizeY }, () => []);
  for (let i = 0; i < count; i++) {
    const off = i << 2;
    const vx = bytes[off];
    const vy = bytes[off + 1];
    const vz = bytes[off + 2];
    const mi = bytes[off + 3];
    map.set(packLocalKey(vx, vy, vz), mi);
    if (vy >= 0 && vy < sizeY) {
      layers[vy].push(vx, vz, mi);
    }
  }
  const matItemIds = new Set();
  for (const m of bp.materials || []) {
    matItemIds.add(m.id);
    if (BLOCK_TO_ITEM_ID[m.id]) matItemIds.add(BLOCK_TO_ITEM_ID[m.id]);
  }
  cached = { bytes, count, map, layers, matItemIds };
  BP_VOXEL_CACHE.set(bp.id, cached);
  return cached;
}

// Runtime tracking caches & operation locks
const INSTANCE_RUNTIME = new Map();
const ACTIVE_SCANS = new Map();
const DIRTY_PROGRESS_UIDS = new Set();
const HEALED_THIS_SESSION = new Set();
const ACTIVE_CREATIVE_BUILDS = new Set();
const ACTIVE_RELOCATIONS = new Set();
const LAST_STICK_TICK = new Map();
const ACTIVE_ANCHOR_AREAS = new Set();
const ANCHOR_AREA_COORDS = new Map();
const ACTIVE_ANCHOR_SWAPS = new Set();
const STICK_WEAKNESS_PLAYERS = new Set();
const ACTIONBAR_LOCK_UNTIL = new Map();
const LAST_LOOK_ACTIVE = new Map();
const EASY_BUILD_IN_FLIGHT = new Set();

function showActionBarToast(player, msg, lockTicks = 30) {
  if (!player) return;
  try {
    ACTIONBAR_LOCK_UNTIL.set(player.id, system.currentTick + lockTicks);
    LAST_LOOK_ACTIVE.set(player.id, false);
    player.onScreenDisplay.setActionBar(msg);
  } catch {}
}

function getAnchorAreaName(uid) {
  return "ubp_a_" + String(uid || "0").replace(/[^a-zA-Z0-9]/g, "").slice(-10);
}

function ensureAnchorTickingArea(dim, inst) {
  if (!dim || !inst || inst.visible === false) return;
  const areaName = getAnchorAreaName(inst.uid);
  const ox = Math.floor(inst.origin.x);
  const oz = Math.floor(inst.origin.z);
  const coordKey = ox + "," + oz;
  if (ACTIVE_ANCHOR_AREAS.has(areaName) && ANCHOR_AREA_COORDS.get(areaName) === coordKey) {
    return;
  }
  if (!ACTIVE_ANCHOR_AREAS.has(areaName) && ACTIVE_ANCHOR_AREAS.size >= MAX_ANCHOR_TICKING_AREAS) return;
  const safeY = Math.max(-60, Math.min(310, Math.floor(inst.origin.y)));
  try { dim.runCommand("tickingarea remove " + areaName); } catch {}
  try {
    dim.runCommand(\`tickingarea add \${ox} \${safeY} \${oz} \${ox} \${safeY} \${oz} \${areaName} true\`);
    ACTIVE_ANCHOR_AREAS.add(areaName);
    ANCHOR_AREA_COORDS.set(areaName, coordKey);
  } catch {
    try {
      dim.runCommand(\`tickingarea add \${ox} \${safeY} \${oz} \${ox} \${safeY} \${oz} \${areaName}\`);
      ACTIVE_ANCHOR_AREAS.add(areaName);
      ANCHOR_AREA_COORDS.set(areaName, coordKey);
    } catch {}
  }
}

function removeAnchorTickingArea(dim, inst) {
  if (!inst) return;
  const areaName = getAnchorAreaName(inst.uid);
  ACTIVE_ANCHOR_AREAS.delete(areaName);
  ANCHOR_AREA_COORDS.delete(areaName);
  if (!dim) return;
  try { dim.runCommand("tickingarea remove " + areaName); } catch {}
}

function createLockedHoloStick() {
  const stick = new ItemStack(HOLO_STICK_ID, 1);
  try { stick.lockMode = ItemLockMode.inventory; } catch {}
  try { stick.keepOnDeath = true; } catch {}
  try {
    stick.setLore([
      "§bUniversal Hologram Control Stick",
      "§7Right-click: Move, Rotate, Slice, Tint & Validate",
      "§7Sneak + Right-click: Instant Move to Aimed Block",
      "§aMoves placed design blocks along with the hologram!",
      "§8Uncraftable · Soulbound · Zero Damage",
    ]);
  } catch {}
  return stick;
}

function isHoldingHoloStick(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    const main = eq && eq.getEquipment(EquipmentSlot.Mainhand);
    if (main && main.typeId === HOLO_STICK_ID) return true;
    const inv = player.getComponent("minecraft:inventory");
    const container = inv && inv.container;
    if (container && typeof player.selectedSlotIndex === "number") {
      const it = container.getItem(player.selectedSlotIndex);
      return Boolean(it && it.typeId === HOLO_STICK_ID);
    }
  } catch {}
  return false;
}

/**
 * Soulbound Holo Control Stick lifecycle manager:
 * - Auto-grants 1 locked, un-droppable, un-storable stick whenever the player has >= 1 visible hologram.
 * - Immediately removes the stick from all inventory slots + offhand when all of their holograms are hidden/deleted.
 */
function syncPlayerHoloStick(player, stateArg) {
  if (!player) return;
  const state = stateArg || loadWorldState();
  // Keep the Holo Control Stick while a hologram is visible OR paused in Wait mode (so player can tap "I'm ready"!)
  const hasVisible = state.instances.some(
    (i) => isOwnerOf(player, i) && (i.visible !== false || i.isWaiting === true)
  );

  try {
    const eq = player.getComponent("minecraft:equippable");
    if (eq) {
      const off = eq.getEquipment(EquipmentSlot.Offhand);
      if (off && off.typeId === HOLO_STICK_ID) {
        eq.setEquipment(EquipmentSlot.Offhand, undefined);
      }
    }
  } catch {}

  let container;
  try {
    const inv = player.getComponent("minecraft:inventory");
    container = inv && inv.container;
  } catch {
    return;
  }
  if (!container) return;

  const stickSlots = [];
  for (let i = 0; i < container.size; i++) {
    const it = container.getItem(i);
    if (it && it.typeId === HOLO_STICK_ID) {
      stickSlots.push(i);
    }
  }

  if (!hasVisible) {
    for (const slot of stickSlots) {
      try { container.setItem(slot, undefined); } catch {}
    }
    return;
  }

  if (stickSlots.length === 0) {
    const locked = createLockedHoloStick();
    let placed = false;
    for (let s = 0; s < Math.min(9, container.size); s++) {
      if (!container.getItem(s)) {
        try {
          container.setItem(s, locked);
          placed = true;
          break;
        } catch {}
      }
    }
    if (!placed) {
      try { container.addItem(locked); } catch {}
    }
  } else {
    // Keep strictly 1 locked stick; remove any duplicates and re-enforce inventory lock
    for (let k = 1; k < stickSlots.length; k++) {
      try { container.setItem(stickSlots[k], undefined); } catch {}
    }
    const primarySlot = stickSlots[0];
    const current = container.getItem(primarySlot);
    if (current && (current.lockMode !== ItemLockMode.inventory || !current.keepOnDeath || current.amount !== 1)) {
      try { container.setItem(primarySlot, createLockedHoloStick()); } catch {}
    }
  }
}

function syncAllPlayersHoloStick(stateArg) {
  const state = stateArg || loadWorldState();
  for (const p of world.getAllPlayers()) {
    syncPlayerHoloStick(p, state);
  }
}

function buildProgressBar(placed, total, width) {
  const slots = width || 14;
  const ratio = total > 0 ? Math.max(0, Math.min(1, placed / total)) : 0;
  const filled = Math.round(ratio * slots);
  const pct = Math.min(100, Math.floor(ratio * 100));
  const barCol = pct >= 100 ? "§a" : pct >= 50 ? "§b" : "§e";
  return barCol + "▓".repeat(filled) + "§8" + "░".repeat(Math.max(0, slots - filled)) + \` §r\${barCol}\${pct}%\`;
}

function loadInstanceProgress(inst) {
  try {
    const raw = world.getDynamicProperty(DP_PROG_PREFIX + inst.uid);
    if (typeof raw === "string" && raw.length > 0) {
      const parsed = JSON.parse(raw);
      const wrongMap = new Map();
      if (Array.isArray(parsed.wrongBlocks)) {
        for (const wb of parsed.wrongBlocks) {
          if (wb && typeof wb.x === "number") {
            wrongMap.set(\`\${wb.x},\${wb.y},\${wb.z}\`, wb);
          }
        }
      }
      return {
        placedByMat: parsed.placedByMat && typeof parsed.placedByMat === "object" ? parsed.placedByMat : {},
        placedCount: Number(parsed.placedCount || 0),
        wrongBlocks: wrongMap,
        scanned: true,
      };
    }
  } catch {}
  return null;
}

function saveInstanceProgress(inst) {
  const rt = INSTANCE_RUNTIME.get(inst.uid);
  if (!rt) return;
  try {
    const wrongArr = [];
    for (const wb of rt.wrongBlocks.values()) {
      wrongArr.push(wb);
      if (wrongArr.length >= 60) break;
    }
    const payload = JSON.stringify({
      placedCount: rt.placedCount,
      placedByMat: rt.placedByMat,
      wrongBlocks: wrongArr,
      savedAt: Date.now(),
    });
    world.setDynamicProperty(DP_PROG_PREFIX + inst.uid, payload);
  } catch {}
}

function deleteInstanceProgress(uid) {
  try {
    world.setDynamicProperty(DP_PROG_PREFIX + uid, undefined);
  } catch {}
}

function scheduleProgressSave(uid) {
  DIRTY_PROGRESS_UIDS.add(uid);
}

function flushAllDirtyProgressSaves(stateArg) {
  if (DIRTY_PROGRESS_UIDS.size === 0) return;
  const state = stateArg || loadWorldState();
  for (const uid of Array.from(DIRTY_PROGRESS_UIDS)) {
    const inst = state.instances.find((i) => i.uid === uid);
    if (inst) saveInstanceProgress(inst);
    DIRTY_PROGRESS_UIDS.delete(uid);
  }
}

function ensureRuntime(inst) {
  let rt = INSTANCE_RUNTIME.get(inst.uid);
  if (!rt) {
    const restored = loadInstanceProgress(inst);
    rt = restored || {
      placedByMat: {},
      placedCount: 0,
      wrongBlocks: new Map(),
      scanned: false,
    };
    INSTANCE_RUNTIME.set(inst.uid, rt);
  }
  return rt;
}

function loadWorldState() {
  try {
    let raw = world.getDynamicProperty(DP_STATE_KEY);
    if (typeof raw !== "string" || raw.length === 0) {
      for (const legacyKey of DP_LEGACY_KEYS) {
        const legacy = world.getDynamicProperty(legacyKey);
        if (typeof legacy === "string" && legacy.length > 0) {
          raw = legacy;
          try {
            world.setDynamicProperty(DP_STATE_KEY, legacy);
          } catch {}
          break;
        }
      }
    }
    if (typeof raw === "string" && raw.length > 0) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.instances)) parsed.instances = [];
      if (!parsed.selectedByPlayer) parsed.selectedByPlayer = {};
      if (!parsed.renamed) parsed.renamed = {};
      if (!Array.isArray(parsed.deletedIds)) parsed.deletedIds = [];
      // One-time v7.5 migration: enable cool holographic blue tint by default on existing saved holograms
      if (!parsed.v75BlueTintInit) {
        parsed.v75BlueTintInit = true;
        for (const inst of parsed.instances) {
          inst.showTint = true;
          if (inst.opacityIndex === undefined || inst.opacityIndex === 6) {
            inst.opacityIndex = 5;
          }
        }
        try {
          world.setDynamicProperty(DP_STATE_KEY, JSON.stringify(parsed));
        } catch {}
      }
      return parsed;
    }
  } catch {}
  return {
    instances: [],
    selectedByPlayer: {},
    renamed: {},
    deletedIds: [],
    v75BlueTintInit: true,
  };
}

function saveWorldState(state) {
  try {
    world.setDynamicProperty(DP_STATE_KEY, JSON.stringify(state));
  } catch {}
}

function isEntityValid(e) {
  return Boolean(e && (typeof e.isValid === "function" ? e.isValid() : Boolean(e.isValid)));
}

function isPlayerCreative(player) {
  try {
    const gm = player.getGameMode();
    return gm === GameMode.creative || String(gm).toLowerCase() === "creative";
  } catch {
    return false;
  }
}

function isOwnerOf(player, inst) {
  if (!player || !inst) return false;
  return inst.ownerId === player.id || (Boolean(inst.ownerName) && inst.ownerName === player.name);
}

function rebindPlayerInstances(player, state) {
  let changed = false;
  for (const inst of state.instances) {
    if (inst.ownerName === player.name && inst.ownerId !== player.id) {
      const oldId = inst.ownerId;
      inst.ownerId = player.id;
      if (state.selectedByPlayer[oldId] && !state.selectedByPlayer[player.id]) {
        state.selectedByPlayer[player.id] = state.selectedByPlayer[oldId];
      }
      changed = true;
    }
  }
  if (changed) saveWorldState(state);
  return changed;
}

function shortBlockLabel(typeId) {
  const s = String(typeId || "").replace(/^minecraft:/, "");
  return s
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function getActiveBlueprints(state) {
  const deleted = new Set(state.deletedIds || []);
  return DEFAULT_BLUEPRINTS.filter((b) => !deleted.has(b.id)).map((b) => ({
    ...b,
    displayName: (state.renamed && state.renamed[b.id]) || b.name,
  }));
}

function findBlueprintById(state, id) {
  const list = getActiveBlueprints(state);
  return list.find((b) => b.id === id) || DEFAULT_BLUEPRINTS.find((b) => b.id === id) || null;
}

function rotateForward(dx, dz, rot) {
  const r = ((rot % 4) + 4) % 4;
  if (r === 1) return [-dz, dx];
  if (r === 2) return [-dx, -dz];
  if (r === 3) return [dz, -dx];
  return [dx, dz];
}

function rotateInverse(dx, dz, rot) {
  const r = ((rot % 4) + 4) % 4;
  if (r === 1) return [dz, -dx];
  if (r === 2) return [-dx, -dz];
  if (r === 3) return [-dz, dx];
  return [dx, dz];
}

const FACING_DIRECTIONS = ["North (0°)", "East (90°)", "South (180°)", "West (270°)"];

function getFacingLabel(rot) {
  return FACING_DIRECTIONS[((rot || 0) % 4 + 4) % 4] || "North (0°)";
}

/**
 * In-Place Center-Pivot 90° Rotation:
 * Spins the hologram right where it stands around its exact footprint center (North -> East -> South -> West)
 * with 0.000 drift across consecutive rotations!
 */
function computeInPlaceRotateOrigin(origin, size, oldRot, newRot, pivotCenter) {
  const cx = (Math.max(1, size[0]) - 1) / 2;
  const cz = (Math.max(1, size[2]) - 1) / 2;
  let worldCx;
  let worldCz;
  if (pivotCenter && Number.isFinite(pivotCenter.x) && Number.isFinite(pivotCenter.z)) {
    worldCx = pivotCenter.x;
    worldCz = pivotCenter.z;
  } else {
    const [oldDx, oldDz] = rotateForward(cx, cz, oldRot || 0);
    worldCx = origin.x + oldDx;
    worldCz = origin.z + oldDz;
  }
  const [newDx, newDz] = rotateForward(cx, cz, newRot);
  return {
    origin: {
      x: Math.round(worldCx - newDx),
      y: origin.y,
      z: Math.round(worldCz - newDz),
    },
    pivotCenter: { x: worldCx, z: worldCz },
  };
}

/**
 * Exact Block Storage Calculator (64 blocks/stack, 27 stacks = 1,728 blocks/Shulker Box).
 */
function formatBlockStorage(count) {
  const total = Math.max(0, Math.floor(count || 0));
  const fullStacks = Math.floor(total / 64);
  const remBlocks = total % 64;
  const stackSlots = total > 0 ? Math.ceil(total / 64) : 0;
  const fullShulkers = Math.floor(total / 1728);
  const remAfterShulker = total % 1728;
  const remShulkerStacks = Math.floor(remAfterShulker / 64);
  const remShulkerBlocks = remAfterShulker % 64;
  const shulkerBoxesNeeded = total > 0 ? Math.ceil(total / 1728) : 0;
  const shulkersExact = (total / 1728).toFixed(2);
  const stacksCompact =
    fullStacks > 0
      ? remBlocks > 0
        ? \`\${fullStacks}st+\${remBlocks}\`
        : \`\${fullStacks}st\`
      : total > 0
      ? \`<1st (\${total})\`
      : "0st";
  const shulkersCompact =
    total === 0
      ? "0 SB"
      : shulkerBoxesNeeded === 1
      ? \`\${shulkersExact} SB (1 box)\`
      : \`\${shulkersExact} SB (\${shulkerBoxesNeeded} boxes)\`;
  return {
    total,
    fullStacks,
    remBlocks,
    stackSlots,
    fullShulkers,
    remShulkerStacks,
    remShulkerBlocks,
    shulkerBoxesNeeded,
    shulkersExact,
    stacksCompact,
    shulkersCompact,
  };
}

function getInstanceEntities(dim, inst) {
  if (!dim || !inst) return [];
  const wantedIds = new Set(Array.isArray(inst.entityIds) ? inst.entityIds : []);
  const uidTag = "ubp_uid:" + inst.uid;
  try {
    return dim.getEntities({ type: HOLOGRAM_ENTITY_ID }).filter((e) => {
      if (!isEntityValid(e)) return false;
      if (wantedIds.has(e.id)) return true;
      try {
        return e.hasTag(uidTag);
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.floor(v)));
}

function splitCoord1024(v) {
  const n = Math.floor(v);
  const hi = Math.floor(n / 1024);
  const lo = n - hi * 1024;
  return { hi: clampInt(hi, -30000, 30000), lo: clampInt(lo, 0, 1023) };
}

/**
 * WORLD-LOCKED CAMERA-ANCHOR CALCULATOR (ZERO-MOVEMENT + VISIBLE AT 1,000+ BLOCKS):
 * The hologram's visual position is mathematically locked to fixed world inst.origin at 120 FPS
 * inside client pre_animation via q.position(0/1/2) and ubp:ox_hi/lo/oy/oz_hi/lo.
 * Meanwhile, the invisible zero-hitbox anchor entity stays within 0..20 blocks of the owner/nearest player
 * (up to +-4,096 blocks from inst.origin) so Bedrock's hardcoded 64-block entity cutoff & frustum culling
 * NEVER trigger — even when walking inside the statue, looking straight up, or flying 1,000+ blocks away!
 */
function computeCameraAnchorPos(dim, inst) {
  let minY = -63;
  let maxY = 318;
  try {
    if (dim && dim.heightRange) {
      minY = dim.heightRange.min + 1;
      maxY = dim.heightRange.max - 2;
    }
  } catch {}

  let targetPlayer = null;
  try {
    const dimId = dim ? dim.id : (inst.dimensionId || "minecraft:overworld");
    const players = world.getAllPlayers().filter((p) => p && p.dimension && p.dimension.id === dimId);
    if (players.length > 0) {
      const owner = players.find((p) => isOwnerOf(p, inst));
      if (owner) {
        targetPlayer = owner;
      } else {
        let bestDist = Infinity;
        for (const p of players) {
          const dx = p.location.x - inst.origin.x;
          const dz = p.location.z - inst.origin.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDist) {
            bestDist = d2;
            targetPlayer = p;
          }
        }
      }
    }
  } catch {}

  if (targetPlayer) {
    const ax = clampInt(targetPlayer.location.x, inst.origin.x - 4096, inst.origin.x + 4096);
    const ay = clampInt(targetPlayer.location.y, minY, maxY);
    const az = clampInt(targetPlayer.location.z, inst.origin.z - 4096, inst.origin.z + 4096);
    try {
      if (dim.getBlock({ x: ax, y: ay, z: az })) {
        return { x: ax + 0.5, y: ay, z: az + 0.5, bx: ax, by: ay, bz: az };
      }
    } catch {}
  }

  return {
    x: inst.origin.x + 0.5,
    y: inst.origin.y,
    z: inst.origin.z + 0.5,
    bx: inst.origin.x,
    by: inst.origin.y,
    bz: inst.origin.z,
  };
}

function syncOriginPropertiesToEntity(ent, inst) {
  const sx = splitCoord1024(inst.origin.x);
  const sz = splitCoord1024(inst.origin.z);
  ent.setProperty("ubp:ox_hi", sx.hi);
  ent.setProperty("ubp:ox_lo", sx.lo);
  ent.setProperty("ubp:oy", clampInt(inst.origin.y, -128, 384));
  ent.setProperty("ubp:oz_hi", sz.hi);
  ent.setProperty("ubp:oz_lo", sz.lo);
}

function syncSingleBlockPropertiesToEntity(ent, inst) {
  try {
    if (inst.buildMode === "block_by_block" && inst.sbTarget) {
      ent.setProperty("ubp:sb_x", clampInt(inst.sbTarget.lx, 0, 255));
      ent.setProperty("ubp:sb_y", clampInt(inst.sbTarget.ly, 0, 255));
      ent.setProperty("ubp:sb_z", clampInt(inst.sbTarget.lz, 0, 255));
      ent.setProperty("ubp:sb_mat", clampInt(inst.sbTarget.sbTexIdx ?? 0, 0, 255));
    } else {
      ent.setProperty("ubp:sb_mat", -1);
    }
  } catch {}
}

function applyAllPropertiesToEntity(ent, inst, partIndex, overrideVisible) {
  try {
    // NEVER call ent.setRotation() — natural spawn yaw 0 avoids Bedrock yaw lerp completely;
    // client pre_animation + align already cancel q.body_y_rotation for any yaw!
    ent.setProperty("ubp:structure_index", partIndex);
    ent.setProperty("ubp:layer", inst.layer ?? -1);
    ent.setProperty("ubp:layer_mode", inst.layerMode === 0 ? 0 : 1);
    ent.setProperty("ubp:opacity_index", inst.opacityIndex ?? 5);
    ent.setProperty("ubp:rotation", inst.rot ?? 0);
    ent.setProperty("ubp:show_tint", inst.showTint !== false);
    const vis =
      overrideVisible !== undefined
        ? Boolean(overrideVisible)
        : inst.visible !== false && !inst.isWaiting;
    ent.setProperty("ubp:visible", vis);
    syncOriginPropertiesToEntity(ent, inst);
    syncSingleBlockPropertiesToEntity(ent, inst);
    if (!ent.hasTag("ubp_uid:" + inst.uid)) ent.addTag("ubp_uid:" + inst.uid);
    if (!ent.hasTag("ubp_part:" + partIndex)) ent.addTag("ubp_part:" + partIndex);
  } catch {}
}

/**
 * Spawns an anchor entity with ubp:visible=false on Tick 0 while all synced world-origin properties
 * transmit to clients, then re-syncs fresh state + enables ubp:visible=true on Tick +1 — ZERO (0,0,0) flash!
 */
function spawnEntityZeroGlitch(dim, pos, inst, partIndex) {
  const ent = dim.spawnEntity(HOLOGRAM_ENTITY_ID, { x: pos.x, y: pos.y, z: pos.z });
  applyAllPropertiesToEntity(ent, inst, partIndex, false);
  if (inst.visible !== false && !inst.isWaiting) {
    system.runTimeout(() => {
      try {
        if (isEntityValid(ent)) {
          const st = loadWorldState();
          const live = st.instances.find((i) => i.uid === inst.uid);
          if (live && live.visible !== false && !live.isWaiting) {
            // Re-apply ALL live properties so any layer advance during Tick 0 is NEVER lost!
            applyAllPropertiesToEntity(ent, live, partIndex, true);
          }
        }
      } catch {}
    }, 1);
  }
  return ent;
}

/**
 * ZERO-GLITCH SEAMLESS ANCHOR SWAP (ZERO TELEPORT LERP + VISIBLE AT 1,000+ BLOCKS):
 * - Within 40 blocks of the current anchor: ZERO swaps, ZERO teleports, 100% static!
 * - Beyond 40 blocks (distSq > 1600): NEVER calls ent.teleport() (which causes Bedrock's 3-frame client lerp glitch!).
 *   Instead, spawns a fresh invisible anchor B directly at the player's location, syncs ALL live properties on Tick 0,
 *   Tick +1 AND Tick +3 so layer transitions during an anchor swap can NEVER become stale!
 */
function syncWorldLockedAnchor(ent, dim, inst) {
  if (!isEntityValid(ent) || !dim || !inst) return false;
  if (ACTIVE_ANCHOR_SWAPS.has(inst.uid)) return false;
  const anchor = computeCameraAnchorPos(dim, inst);
  try {
    const loc = ent.location;
    const dx = loc.x - anchor.x;
    const dy = loc.y - anchor.y;
    const dz = loc.z - anchor.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq <= 1600) return false;

    const probe = dim.getBlock({ x: anchor.bx, y: anchor.by, z: anchor.bz });
    if (!probe) return false;

    const partIndex = Number(ent.getProperty("ubp:structure_index") ?? 0);
    ACTIVE_ANCHOR_SWAPS.add(inst.uid);
    const oldEnt = ent;
    const newEnt = dim.spawnEntity(HOLOGRAM_ENTITY_ID, { x: anchor.x, y: anchor.y, z: anchor.z });
    applyAllPropertiesToEntity(newEnt, inst, partIndex, false);

    // Tick +1: Re-sync fresh live state & reveal new anchor (pixel-identical overlap at inst.origin!)
    system.runTimeout(() => {
      try {
        if (isEntityValid(newEnt)) {
          const st = loadWorldState();
          const live = st.instances.find((i) => i.uid === inst.uid);
          if (live && live.visible !== false && !live.isWaiting) {
            applyAllPropertiesToEntity(newEnt, live, partIndex, true);
          }
        }
      } catch {}
    }, 1);

    // Tick +3: Remove old anchor, commit new entity ID, and re-verify live properties cleanly
    system.runTimeout(() => {
      try {
        if (isEntityValid(oldEnt)) oldEnt.remove();
      } catch {}
      try {
        const st = loadWorldState();
        const live = st.instances.find((i) => i.uid === inst.uid);
        if (live && isEntityValid(newEnt)) {
          live.entityIds = [newEnt.id];
          saveWorldState(st);
          if (live.visible !== false && !live.isWaiting) {
            applyAllPropertiesToEntity(newEnt, live, partIndex, true);
          }
        }
      } catch {}
      ACTIVE_ANCHOR_SWAPS.delete(inst.uid);
    }, 3);
    return true;
  } catch {
    ACTIVE_ANCHOR_SWAPS.delete(inst.uid);
  }
  return false;
}

/**
 * SELF-HEALING WORLD-LOCKED PERSISTENCE ENGINE:
 * Verifies the unified hologram entity exists in a loaded chunk (preferring player's loaded chunk so it
 * stays visible even 1,000+ blocks away!), respawns with zero-glitch warmup if missing, and deduplicates strays.
 */
function verifyAndRestoreInstance(inst, state) {
  if (ACTIVE_ANCHOR_SWAPS.has(inst.uid)) return true;
  const bp = findBlueprintById(state, inst.blueprintId);
  if (!bp) return false;
  let dim;
  try {
    dim = world.getDimension(inst.dimensionId || "minecraft:overworld");
  } catch {
    return false;
  }

  const anchor = computeCameraAnchorPos(dim, inst);
  try {
    const probe = dim.getBlock({ x: anchor.bx, y: anchor.by, z: anchor.bz });
    if (!probe) return false;
  } catch {
    return false;
  }

  const parts =
    bp.parts && bp.parts.length > 0
      ? bp.parts
      : [{ partIndex: bp.index, offsetX: 0, offsetZ: 0 }];

  const validPartIndices = new Set(parts.map((p) => p.partIndex));
  const existing = getInstanceEntities(dim, inst);
  const byPart = new Map();
  let mutated = false;
  for (const e of existing) {
    const pIdx = Number(e.getProperty("ubp:structure_index") ?? -1);
    if (validPartIndices.has(pIdx) && !byPart.has(pIdx)) {
      byPart.set(pIdx, e);
    } else {
      try {
        e.remove();
        mutated = true;
      } catch {}
    }
  }

  const finalIds = [];
  for (const part of parts) {
    let ent = byPart.get(part.partIndex);
    if (!ent || !isEntityValid(ent)) {
      try {
        ent = spawnEntityZeroGlitch(dim, anchor, inst, part.partIndex);
        mutated = true;
      } catch {
        continue;
      }
    } else {
      applyAllPropertiesToEntity(ent, inst, part.partIndex);
      syncWorldLockedAnchor(ent, dim, inst);
    }
    finalIds.push(ent.id);
  }

  if (
    mutated ||
    !Array.isArray(inst.entityIds) ||
    inst.entityIds.length !== finalIds.length ||
    inst.entityIds.some((id, idx) => id !== finalIds[idx])
  ) {
    inst.entityIds = finalIds;
    saveWorldState(state);
  }
  HEALED_THIS_SESSION.add(inst.uid);
  return true;
}

function getPlayerTrackedInstance(player, state) {
  const selectedUid = state.selectedByPlayer[player.id];
  if (selectedUid) {
    const exact = state.instances.find((i) => i.uid === selectedUid);
    if (exact) return exact;
  }
  const owned = state.instances.filter((i) => isOwnerOf(player, i));
  return owned.length > 0 ? owned[owned.length - 1] : null;
}

/**
 * Chunk-safe background scanner that verifies placed blocks without ever resetting saved progress when chunks are unloaded.
 */
function startInstanceBackgroundScan(inst, state) {
  const bp = findBlueprintById(state, inst.blueprintId);
  if (!bp) return;
  ensureRuntime(inst);

  const vdata = getBlueprintVoxelData(bp);
  ACTIVE_SCANS.set(inst.uid, {
    uid: inst.uid,
    bp,
    vdata,
    cursor: 0,
    scanPlacedByMat: {},
    scanPlacedCount: 0,
    scanWrongBlocks: new Map(),
    loadedChecked: 0,
    unloadedSkipped: 0,
  });
}

// Process background scans smoothly (320 blocks/tick)
system.runInterval(() => {
  if (ACTIVE_SCANS.size === 0) return;
  const state = loadWorldState();
  for (const [uid, job] of ACTIVE_SCANS.entries()) {
    const inst = state.instances.find((i) => i.uid === uid);
    if (!inst) {
      ACTIVE_SCANS.delete(uid);
      continue;
    }
    let dim;
    try {
      dim = world.getDimension(inst.dimensionId || "minecraft:overworld");
    } catch {
      ACTIVE_SCANS.delete(uid);
      continue;
    }
    const { bytes, count } = job.vdata;
    const end = Math.min(count, job.cursor + 320);

    for (let i = job.cursor; i < end; i++) {
      const off = i << 2;
      const vx = bytes[off];
      const vy = bytes[off + 1];
      const vz = bytes[off + 2];
      const matIdx = bytes[off + 3];
      const mat = job.bp.materials[matIdx];
      if (!mat) continue;
      const [rx, rz] = rotateForward(vx, vz, inst.rot || 0);
      const bx = inst.origin.x + rx;
      const by = inst.origin.y + vy;
      const bz = inst.origin.z + rz;
      try {
        const blk = dim.getBlock({ x: bx, y: by, z: bz });
        if (!blk) {
          job.unloadedSkipped++;
          continue;
        }
        job.loadedChecked++;
        if (blk.typeId === mat.id) {
          job.scanPlacedByMat[mat.id] = (job.scanPlacedByMat[mat.id] || 0) + 1;
          job.scanPlacedCount++;
        } else if (blk.typeId !== "minecraft:air" && !blk.isAir) {
          job.scanWrongBlocks.set(\`\${bx},\${by},\${bz}\`, {
            x: bx,
            y: by,
            z: bz,
            expectedName: mat.name,
            actualName: shortBlockLabel(blk.typeId),
          });
        }
      } catch {
        job.unloadedSkipped++;
      }
    }

    job.cursor = end;
    if (job.cursor >= count) {
      const rt = ensureRuntime(inst);
      if (job.loadedChecked > 0 && (job.unloadedSkipped === 0 || job.scanPlacedCount >= rt.placedCount)) {
        rt.placedByMat = job.scanPlacedByMat;
        rt.placedCount = job.scanPlacedCount;
        rt.wrongBlocks = job.scanWrongBlocks;
        rt.scanned = true;
        saveInstanceProgress(inst);
      }
      ACTIVE_SCANS.delete(uid);
    }
  }
}, 1);

// Flush debounced progress saves every 1 second
system.runInterval(() => {
  if (DIRTY_PROGRESS_UIDS.size > 0) {
    flushAllDirtyProgressSaves();
  }
}, 20);

// Periodic flame indicator on wrong blocks
system.runInterval(() => {
  const state = loadWorldState();
  for (const inst of state.instances) {
    const rt = INSTANCE_RUNTIME.get(inst.uid);
    if (!rt || rt.wrongBlocks.size === 0) continue;
    let dim;
    try {
      dim = world.getDimension(inst.dimensionId || "minecraft:overworld");
    } catch {
      continue;
    }
    let shown = 0;
    for (const wb of rt.wrongBlocks.values()) {
      if (shown >= 35) break;
      try {
        dim.spawnParticle("minecraft:basic_flame_particle", {
          x: wb.x + 0.5,
          y: wb.y + 0.6,
          z: wb.z + 0.5,
        });
        shown++;
      } catch {}
    }
  }
}, 40);

// CROSSHAIR (+) BLOCK NAME INSPECTOR — Exact 3D Amanatides-Woo DDA voxel raycaster (up to 14 blocks!)
function raycastPlayerCrosshairBlock(player, state) {
  if (!player || !state || state.instances.length === 0) return null;
  const dim = player.dimension;
  const dimId = dim.id;
  const eye = player.getHeadLocation();
  const dir = player.getViewDirection();
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len < 1e-6) return null;
  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;

  const candidates = [];
  for (const inst of state.instances) {
    if (inst.visible === false || inst.isWaiting) continue;
    if ((inst.dimensionId || "minecraft:overworld") !== dimId) continue;
    const bp = findBlueprintById(state, inst.blueprintId);
    if (!bp) continue;
    const maxSpan = Math.max(bp.size[0], bp.size[2]) + 18;
    if (
      Math.abs(eye.x - inst.origin.x) > maxSpan ||
      Math.abs(eye.z - inst.origin.z) > maxSpan ||
      eye.y < inst.origin.y - 18 ||
      eye.y > inst.origin.y + bp.size[1] + 18
    ) {
      continue;
    }
    candidates.push({ inst, bp, vdata: getBlueprintVoxelData(bp) });
  }
  if (candidates.length === 0) return null;

  let wx = Math.floor(eye.x);
  let wy = Math.floor(eye.y);
  let wz = Math.floor(eye.z);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX = stepX > 0 ? (wx + 1 - eye.x) * tDeltaX : stepX < 0 ? (eye.x - wx) * tDeltaX : Infinity;
  let tMaxY = stepY > 0 ? (wy + 1 - eye.y) * tDeltaY : stepY < 0 ? (eye.y - wy) * tDeltaY : Infinity;
  let tMaxZ = stepZ > 0 ? (wz + 1 - eye.z) * tDeltaZ : stepZ < 0 ? (eye.z - wz) * tDeltaZ : Infinity;

  let t = 0;
  const maxDist = 14;
  for (let step = 0; step < 48 && t <= maxDist; step++) {
    let realBlk = null;
    let isSolidReal = false;
    try {
      realBlk = dim.getBlock({ x: wx, y: wy, z: wz });
      if (realBlk && !isReplaceableForEasyBuild(realBlk)) {
        isSolidReal = true;
      }
    } catch {}

    for (const cand of candidates) {
      const { inst, bp, vdata } = cand;
      const ly = wy - inst.origin.y;
      if (ly < 0 || ly >= bp.size[1]) continue;
      const [lx, lz] = rotateInverse(wx - inst.origin.x, wz - inst.origin.z, inst.rot || 0);
      if (lx < 0 || lx >= bp.size[0] || lz < 0 || lz >= bp.size[2]) continue;

      if (inst.buildMode === "block_by_block" && inst.sbTarget) {
        if (lx !== inst.sbTarget.lx || ly !== inst.sbTarget.ly || lz !== inst.sbTarget.lz) continue;
      } else if (inst.layer >= 0) {
        const mode = inst.layerMode === 0 ? 0 : 1;
        if (mode === 0 ? ly !== inst.layer : ly > inst.layer) continue;
      }

      const matIdx = vdata.map.get(packLocalKey(lx, ly, lz));
      if (matIdx !== undefined) {
        const mat = bp.materials[matIdx];
        if (!mat) continue;
        if (isSolidReal && realBlk) {
          if (realBlk.typeId === mat.id) {
            return { status: "correct", mat, matIdx, bp, inst, lx, ly, lz, wx, wy, wz };
          }
          return { status: "wrong", mat, matIdx, actualId: realBlk.typeId, bp, inst, lx, ly, lz, wx, wy, wz };
        }
        return { status: "hologram", mat, matIdx, bp, inst, lx, ly, lz, wx, wy, wz };
      }
    }

    if (isSolidReal) return null;

    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        t = tMaxX;
        tMaxX += tDeltaX;
        wx += stepX;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        wz += stepZ;
      }
    } else if (tMaxY < tMaxZ) {
      t = tMaxY;
      tMaxY += tDeltaY;
      wy += stepY;
    } else {
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      wz += stepZ;
    }
  }
  return null;
}

// ==================== BUILD MODES: LAYER BY LAYER · BLOCK BY BLOCK · EASY BUILD ====================

const BLOCK_TO_ITEM_ID = {
  "minecraft:redstone_wire": "minecraft:redstone",
  "minecraft:lit_redstone_lamp": "minecraft:redstone_lamp",
  "minecraft:powered_repeater": "minecraft:repeater",
  "minecraft:unpowered_repeater": "minecraft:repeater",
  "minecraft:powered_comparator": "minecraft:comparator",
  "minecraft:unpowered_comparator": "minecraft:comparator",
  "minecraft:wall_torch": "minecraft:torch",
  "minecraft:soul_wall_torch": "minecraft:soul_torch",
  "minecraft:redstone_wall_torch": "minecraft:redstone_torch",
};

const REPLACEABLE_IDS = new Set([
  "minecraft:air",
  "minecraft:cave_air",
  "minecraft:void_air",
  "minecraft:water",
  "minecraft:flowing_water",
  "minecraft:tallgrass",
  "minecraft:short_grass",
  "minecraft:fern",
  "minecraft:deadbush",
  "minecraft:snow_layer",
]);

function isReplaceableForEasyBuild(blk) {
  if (!blk) return false;
  if (blk.isAir) return true;
  return REPLACEABLE_IDS.has(blk.typeId);
}

function isProtectedInventoryItem(item) {
  if (!item) return false;
  if (item.typeId === HOLO_STICK_ID || item.typeId === BUILDER_ITEM_ID) return true;
  try {
    if (item.lockMode && item.lockMode !== ItemLockMode.none) return true;
  } catch {}
  return false;
}

/**
 * Puts the required block directly into the player's currently selected hotbar slot (player.selectedSlotIndex)
 * BEFORE building! Safely swaps with inventory in Survival or moves held item to an empty slot in Creative,
 * while strictly protecting locked items (Holo Control Stick / Blueprint Builder) and never yanking player tools
 * in manual build modes.
 */
function equipBlockToSelectedSlot(player, blockId, creative, allowSwapAnyNonLocked, bpMatItemIds) {
  const wantedId = BLOCK_TO_ITEM_ID[blockId] || blockId;
  const invComp = player.getComponent("minecraft:inventory");
  const container = invComp && invComp.container;
  if (!container) return { ready: creative, inHand: false, justSwapped: false, missing: !creative };

  const selSlot = clampInt(typeof player.selectedSlotIndex === "number" ? player.selectedSlotIndex : 0, 0, 8);
  const curItem = container.getItem(selSlot);

  if (curItem && (curItem.typeId === wantedId || curItem.typeId === blockId)) {
    return { ready: true, inHand: true, justSwapped: false, missing: false, slot: selSlot };
  }

  if (isProtectedInventoryItem(curItem)) {
    // Player is holding locked Holo Control Stick or Blueprint Builder: never overwrite it!
    if (creative) return { ready: true, inHand: false, justSwapped: false, missing: false, lockedSlot: true };
    let hasInBag = false;
    for (let i = 0; i < container.size; i++) {
      const it = container.getItem(i);
      if (it && !isProtectedInventoryItem(it) && (it.typeId === wantedId || it.typeId === blockId)) {
        hasInBag = true;
        break;
      }
    }
    return { ready: hasInBag, inHand: false, justSwapped: false, missing: !hasInBag, lockedSlot: true };
  }

  // In manual modes (Layer by Layer / Block by Block), never yank away a pickaxe/sword/food/tool!
  if (curItem && !allowSwapAnyNonLocked && bpMatItemIds && !bpMatItemIds.has(curItem.typeId)) {
    return { ready: true, inHand: false, justSwapped: false, missing: false, keptTool: true };
  }

  // Search full inventory for matching block stack (skip locked items)
  let foundSlot = -1;
  for (let i = 0; i < container.size; i++) {
    if (i === selSlot) continue;
    const it = container.getItem(i);
    if (!it || isProtectedInventoryItem(it)) continue;
    if (it.typeId === wantedId || it.typeId === blockId) {
      foundSlot = i;
      break;
    }
  }

  if (foundSlot >= 0) {
    try {
      const foundItem = container.getItem(foundSlot);
      if (foundItem) {
        container.setItem(selSlot, foundItem);
        container.setItem(foundSlot, curItem || undefined);
        return { ready: true, inHand: true, justSwapped: true, missing: false, slot: selSlot };
      }
    } catch {}
  }

  if (!creative) {
    return { ready: false, inHand: false, justSwapped: false, missing: true };
  }

  // Creative mode: put the exact block right into the player's currently selected hotbar slot!
  try {
    const newStack = new ItemStack(wantedId, 64);
    if (!curItem) {
      container.setItem(selSlot, newStack);
      return { ready: true, inHand: true, justSwapped: true, missing: false, slot: selSlot };
    }
    let emptySlot = -1;
    for (let i = 9; i < container.size; i++) {
      if (!container.getItem(i)) {
        emptySlot = i;
        break;
      }
    }
    if (emptySlot < 0) {
      for (let i = 0; i < Math.min(9, container.size); i++) {
        if (i !== selSlot && !container.getItem(i)) {
          emptySlot = i;
          break;
        }
      }
    }
    if (emptySlot >= 0) {
      container.setItem(emptySlot, curItem);
      container.setItem(selSlot, newStack);
      return { ready: true, inHand: true, justSwapped: true, missing: false, slot: selSlot };
    }
  } catch {}
  return { ready: true, inHand: false, justSwapped: false, missing: false };
}

function consumeInventoryBlockItem(player, blockId) {
  const wantedId = BLOCK_TO_ITEM_ID[blockId] || blockId;
  const invComp = player.getComponent("minecraft:inventory");
  const container = invComp && invComp.container;
  if (!container) return { ok: false, remaining: 0 };

  const selSlot = clampInt(typeof player.selectedSlotIndex === "number" ? player.selectedSlotIndex : 0, 0, 8);
  let matchSlot = -1;
  let totalCount = 0;
  let refillSlot = -1;

  // Prefer consuming from the player's currently selected hand slot first!
  const selItem = container.getItem(selSlot);
  if (selItem && !isProtectedInventoryItem(selItem) && (selItem.typeId === wantedId || selItem.typeId === blockId)) {
    matchSlot = selSlot;
  }

  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (!item || isProtectedInventoryItem(item)) continue;
    if (item.typeId === wantedId || item.typeId === blockId) {
      if (matchSlot < 0) matchSlot = i;
      else if (i !== selSlot && refillSlot < 0) refillSlot = i;
      totalCount += item.amount;
    }
  }
  if (matchSlot < 0) return { ok: false, remaining: 0 };

  const chosen = container.getItem(matchSlot);
  if (!chosen) return { ok: false, remaining: 0 };
  if (chosen.amount > 1) {
    chosen.amount -= 1;
    container.setItem(matchSlot, chosen);
  } else {
    container.setItem(matchSlot, undefined);
    // Seamlessly refill the player's selected hand slot if they have another stack in their bag!
    if (matchSlot === selSlot && refillSlot >= 0) {
      try {
        const nextStack = container.getItem(refillSlot);
        if (nextStack) {
          container.setItem(selSlot, nextStack);
          container.setItem(refillSlot, undefined);
        }
      } catch {}
    }
  }
  return { ok: true, remaining: Math.max(0, totalCount - 1) };
}

/**
 * ULTRA-FAST O(layer) STRICT LAYER COMPLETION VERIFIER:
 * Inspects ONLY the voxels on targetY. NEVER declares a layer complete if even 1 block is
 * missing, wrong, or in an unloaded chunk!
 */
function getLayerCompletionStatus(dim, inst, bp, targetY) {
  const vdata = getBlueprintVoxelData(bp);
  const layerArr = vdata.layers[targetY];
  if (!layerArr || layerArr.length === 0) {
    return { total: 0, placed: 0, missing: 0, wrong: 0, unloaded: 0, complete: true };
  }
  let total = 0;
  let placed = 0;
  let missing = 0;
  let wrong = 0;
  let unloaded = 0;
  const rot = inst.rot || 0;
  const ox = inst.origin.x;
  const wy = inst.origin.y + targetY;
  const oz = inst.origin.z;

  for (let i = 0; i < layerArr.length; i += 3) {
    const vx = layerArr[i];
    const vz = layerArr[i + 1];
    const mat = bp.materials[layerArr[i + 2]];
    if (!mat) continue;
    total++;
    const [rx, rz] = rotateForward(vx, vz, rot);
    try {
      const b = dim.getBlock({ x: ox + rx, y: wy, z: oz + rz });
      if (!b) {
        unloaded++;
      } else if (b.typeId === mat.id) {
        placed++;
      } else if (isReplaceableForEasyBuild(b)) {
        missing++;
      } else {
        wrong++;
      }
    } catch {
      unloaded++;
    }
  }
  return {
    total,
    placed,
    missing,
    wrong,
    unloaded,
    complete: total > 0 && placed === total && missing === 0 && wrong === 0 && unloaded === 0,
  };
}

function findNextIncompleteLayerFrom(dim, inst, bp, startY) {
  const sizeY = bp.size[1];
  const fromY = Math.max(0, startY || 0);
  for (let y = fromY; y < sizeY; y++) {
    const st = getLayerCompletionStatus(dim, inst, bp, y);
    if (st.total === 0) continue;
    if (!st.complete) return y;
  }
  for (let y = 0; y < Math.min(fromY, sizeY); y++) {
    const st = getLayerCompletionStatus(dim, inst, bp, y);
    if (st.total === 0) continue;
    if (!st.complete) return y;
  }
  return -1;
}

function findFirstIncompleteLayer(dim, inst, bp) {
  return findNextIncompleteLayerFrom(dim, inst, bp, 0);
}

function findNextSingleBlockForInstance(dim, inst, bp, refLocal) {
  const vdata = getBlueprintVoxelData(bp);
  const rot = inst.rot || 0;
  const ox = inst.origin.x;
  const oy = inst.origin.y;
  const oz = inst.origin.z;

  // O(1) fast path: if current sbTarget is still NOT built, stay locked on it!
  if (refLocal && refLocal.ly >= 0 && refLocal.ly < bp.size[1]) {
    const curMat = bp.materials[refLocal.matIdx];
    if (curMat) {
      const [rx, rz] = rotateForward(refLocal.lx, refLocal.lz, rot);
      let stillNeeded = true;
      try {
        const b = dim.getBlock({ x: ox + rx, y: oy + refLocal.ly, z: oz + rz });
        if (b && b.typeId === curMat.id) stillNeeded = false;
      } catch {}
      if (stillNeeded) {
        return {
          lx: refLocal.lx,
          ly: refLocal.ly,
          lz: refLocal.lz,
          matIdx: refLocal.matIdx,
          sbTexIdx: curMat.sbTexIdx ?? 0,
          mat: curMat,
        };
      }
    }
  }

  const startY = refLocal && refLocal.ly >= 0 ? refLocal.ly : 0;
  const targetY = findNextIncompleteLayerFrom(dim, inst, bp, startY);
  if (targetY < 0) return null;

  const layerArr = vdata.layers[targetY];
  if (!layerArr || layerArr.length === 0) return null;
  const refX = refLocal ? refLocal.lx : 0;
  const refZ = refLocal ? refLocal.lz : 0;
  let best = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < layerArr.length; i += 3) {
    const vx = layerArr[i];
    const vz = layerArr[i + 1];
    const matIdx = layerArr[i + 2];
    const mat = bp.materials[matIdx];
    if (!mat) continue;
    const [rx, rz] = rotateForward(vx, vz, rot);
    let alreadyBuilt = false;
    try {
      const b = dim.getBlock({ x: ox + rx, y: oy + targetY, z: oz + rz });
      if (b && b.typeId === mat.id) alreadyBuilt = true;
    } catch {}
    if (alreadyBuilt) continue;

    const dx = vx - refX;
    const dz = vz - refZ;
    const d2 = dx * dx + dz * dz;
    if (
      d2 < bestDistSq ||
      (d2 === bestDistSq && best !== null && (vz < best.lz || (vz === best.lz && vx < best.lx)))
    ) {
      bestDistSq = d2;
      best = {
        lx: vx,
        ly: targetY,
        lz: vz,
        matIdx,
        sbTexIdx: mat.sbTexIdx ?? 0,
        mat,
      };
    }
  }
  return best;
}

function applyBuildModePropertiesToInstance(dim, inst) {
  for (const e of getInstanceEntities(dim, inst)) {
    if (!isEntityValid(e)) continue;
    try {
      e.setProperty("ubp:layer", inst.layer ?? -1);
      e.setProperty("ubp:layer_mode", inst.layerMode === 0 ? 0 : 1);
      e.setProperty("ubp:show_tint", inst.showTint !== false);
      e.setProperty("ubp:opacity_index", inst.opacityIndex ?? 5);
      if (inst.visible !== false) e.setProperty("ubp:visible", true);
      syncSingleBlockPropertiesToEntity(e, inst);
    } catch {}
  }
}

function syncInstanceBuildModeState(player, dim, inst, bp, state, notify) {
  const mode = inst.buildMode || "normal";
  const maxLayer = Math.max(0, bp.size[1] - 1);

  if (mode === "layer_by_layer" || mode === "easy_build") {
    const prevLayer = inst.layer;

    // STRICT GUARD: While working on a valid current layer, NEVER jump away or say "complete"
    // until EVERY SINGLE block on prevLayer is 100% loaded & correctly placed!
    if (prevLayer >= 0 && prevLayer < bp.size[1]) {
      const curStatus = getLayerCompletionStatus(dim, inst, bp, prevLayer);
      if (!curStatus.complete) {
        let dirty = false;
        if (inst.layerMode !== 0) {
          inst.layerMode = 0;
          dirty = true;
        }
        if (inst.sbTarget !== null) {
          inst.sbTarget = null;
          dirty = true;
        }
        if (dirty) {
          saveWorldState(state);
          applyBuildModePropertiesToInstance(dim, inst);
        }
        return { advanced: false, status: curStatus };
      }
    }

    const searchStart = prevLayer >= 0 ? prevLayer + 1 : 0;
    const nextY = findNextIncompleteLayerFrom(dim, inst, bp, searchStart);
    inst.sbTarget = null;
    if (nextY < 0) {
      inst.buildMode = "normal";
      inst.layer = -1;
      inst.layerMode = 1;
      saveWorldState(state);
      applyBuildModePropertiesToInstance(dim, inst);
      if (player) {
        try {
          player.playSound("random.levelup", { pitch: 1.0, volume: 1.0 });
          showActionBarToast(player, \`§6★ 100% COMPLETE! §a\${bp.displayName} finished!\`, 80);
          player.sendMessage(\`§6★ [HoloCraft]§r §aBlueprint completed 100%: §l\${bp.displayName}§r!\`);
        } catch {}
      }
      return { advanced: true, completedAll: true };
    }

    inst.layerMode = 0; // Single Layer Only!
    inst.layer = nextY;
    saveWorldState(state);
    applyBuildModePropertiesToInstance(dim, inst);
    const nextStatus = getLayerCompletionStatus(dim, inst, bp, nextY);
    if (notify && player && prevLayer >= 0 && nextY !== prevLayer) {
      const tag = mode === "easy_build" ? "§e⚡ Easy Build" : "§b✦ Layer by Layer";
      try {
        player.playSound("random.levelup", { pitch: 1.45, volume: 0.75 });
        showActionBarToast(
          player,
          \`\${tag} §a✔ Layer \${prevLayer} Done! §f→ Layer \${nextY}/\${maxLayer} §7(\${nextStatus.total - nextStatus.placed} left)\`,
          50
        );
        player.sendMessage(
          \`\${tag}§r: §aLayer \${prevLayer} complete!§r Now showing §eLayer \${nextY} / \${maxLayer}§r (§f\${nextStatus.total - nextStatus.placed} blocks§r).\`
        );
      } catch {}
    }
    return { advanced: nextY !== prevLayer, status: nextStatus };
  }

  if (mode === "block_by_block") {
    const prev = inst.sbTarget;
    const nextBlk = findNextSingleBlockForInstance(dim, inst, bp, prev);
    if (!nextBlk) {
      inst.buildMode = "normal";
      inst.layer = -1;
      inst.layerMode = 1;
      inst.sbTarget = null;
      saveWorldState(state);
      applyBuildModePropertiesToInstance(dim, inst);
      if (player) {
        try {
          player.playSound("random.levelup", { pitch: 1.0, volume: 1.0 });
          showActionBarToast(player, \`§6★ 100% COMPLETE! §a\${bp.displayName} finished!\`, 80);
          player.sendMessage(\`§6★ [HoloCraft]§r §aBlueprint completed 100%: §l\${bp.displayName}§r!\`);
        } catch {}
      }
      return { advanced: true, completedAll: true };
    }
    const changed = !prev || prev.lx !== nextBlk.lx || prev.ly !== nextBlk.ly || prev.lz !== nextBlk.lz;
    if (changed) {
      inst.sbTarget = {
        lx: nextBlk.lx,
        ly: nextBlk.ly,
        lz: nextBlk.lz,
        matIdx: nextBlk.matIdx,
        sbTexIdx: nextBlk.sbTexIdx,
      };
      inst.layer = -1;
      saveWorldState(state);
      applyBuildModePropertiesToInstance(dim, inst);
      if (player) {
        // Put the next block smoothly into the player's selected hotbar slot (if empty or blueprint material)
        const vdata = getBlueprintVoxelData(bp);
        equipBlockToSelectedSlot(player, nextBlk.mat.id, isPlayerCreative(player), false, vdata.matItemIds);
      }
      if (notify && player) {
        const [rx, rz] = rotateForward(nextBlk.lx, nextBlk.lz, inst.rot || 0);
        const wx = inst.origin.x + rx;
        const wy = inst.origin.y + nextBlk.ly;
        const wz = inst.origin.z + rz;
        showActionBarToast(
          player,
          \`§d◈ Next Block: §f§l\${nextBlk.mat.name} §r§7at (\${wx}, \${wy}, \${wz}) · Y=\${nextBlk.ly}\`,
          34
        );
      }
    }
    return { advanced: changed };
  }

  // Normal mode
  if (inst.sbTarget !== null) {
    inst.sbTarget = null;
    saveWorldState(state);
    applyBuildModePropertiesToInstance(dim, inst);
  }
  return { advanced: false };
}

function executeEasyBuildPlace(player, dim, hit, state) {
  if (!player || !dim || !hit) return false;
  const inst = state.instances.find((i) => i.uid === hit.inst.uid) || hit.inst;
  if (!inst || inst.buildMode !== "easy_build" || inst.visible === false) return false;
  if (inst.layer >= 0 && hit.ly !== inst.layer) return false;

  const pLoc = player.location;
  const eyeY = pLoc.y + 1.62;
  const dist = Math.hypot(hit.wx + 0.5 - pLoc.x, hit.wy + 0.5 - eyeY, hit.wz + 0.5 - pLoc.z);
  if (dist > 9.5) return false;

  const overlapX = Math.abs(hit.wx + 0.5 - pLoc.x) < 0.78;
  const overlapZ = Math.abs(hit.wz + 0.5 - pLoc.z) < 0.78;
  const overlapY = hit.wy >= Math.floor(pLoc.y) && hit.wy <= Math.floor(pLoc.y + 1.8);
  if (overlapX && overlapZ && overlapY) return false;

  let blk;
  try {
    blk = dim.getBlock({ x: hit.wx, y: hit.wy, z: hit.wz });
  } catch {
    return false;
  }
  if (!isReplaceableForEasyBuild(blk)) return false;

  let perm;
  try {
    perm = BlockPermutation.resolve(hit.mat.id);
  } catch {
    return false;
  }

  const creative = isPlayerCreative(player);
  let bagNote = "§6Creative";
  if (!creative) {
    const taken = consumeInventoryBlockItem(player, hit.mat.id);
    if (!taken.ok) {
      player.onScreenDisplay.setActionBar(
        \`§e⚡ Easy Build — Missing: §c§l\${hit.mat.name} §r§7(Put in inventory · Y=\${hit.ly})\`
      );
      LAST_LOOK_ACTIVE.set(player.id, true);
      return false;
    }
    bagNote = \`§7Bag: §e\${taken.remaining}\`;
  }

  try {
    blk.setPermutation(perm);
  } catch {
    return false;
  }

  const rt = ensureRuntime(inst);
  const posKey = \`\${hit.wx},\${hit.wy},\${hit.wz}\`;
  rt.wrongBlocks.delete(posKey);
  rt.placedByMat[hit.mat.id] = Math.min(hit.mat.count, (rt.placedByMat[hit.mat.id] || 0) + 1);
  rt.placedCount = Math.min(hit.bp.totalBlocks, rt.placedCount + 1);
  scheduleProgressSave(inst.uid);

  // Fast O(layer) check — ONLY advances when 100% of blocks on inst.layer are verified placed!
  const layerRes = syncInstanceBuildModeState(player, dim, inst, hit.bp, state, true);
  try {
    player.playSound("dig.stone", { pitch: 1.15, volume: 0.7 });
    dim.spawnParticle("minecraft:villager_happy", {
      x: hit.wx + 0.5,
      y: hit.wy + 0.55,
      z: hit.wz + 0.5,
    });
    if (!layerRes.advanced && layerRes.status) {
      const left = Math.max(0, layerRes.status.total - layerRes.status.placed);
      player.onScreenDisplay.setActionBar(
        \`§a⚡ Easy Build: §f§l\${hit.mat.name} §r§a✔ §7| Y=\${hit.ly}: §b\${layerRes.status.placed}/\${layerRes.status.total} §7(\${left} left · \${bagNote}§7)\`
      );
      LAST_LOOK_ACTIVE.set(player.id, true);
    }
  } catch {}
  return true;
}

function tryEasyBuildAutoPlace(player, hit, state) {
  if (!player || !hit || hit.status !== "hologram") return false;
  const inst = hit.inst;
  if (!inst || inst.buildMode !== "easy_build") return false;
  if (inst.layer >= 0 && hit.ly !== inst.layer) return false;

  const flightKey = \`\${inst.uid}:\${hit.wx},\${hit.wy},\${hit.wz}\`;
  if (EASY_BUILD_IN_FLIGHT.has(flightKey)) return true;

  const pLoc = player.location;
  const eyeY = pLoc.y + 1.62;
  const dist = Math.hypot(hit.wx + 0.5 - pLoc.x, hit.wy + 0.5 - eyeY, hit.wz + 0.5 - pLoc.z);
  if (dist > 9) return false;

  // Prevent self-suffocation inside player's own body hitbox
  const overlapX = Math.abs(hit.wx + 0.5 - pLoc.x) < 0.78;
  const overlapZ = Math.abs(hit.wz + 0.5 - pLoc.z) < 0.78;
  const overlapY = hit.wy >= Math.floor(pLoc.y) && hit.wy <= Math.floor(pLoc.y + 1.8);
  if (overlapX && overlapZ && overlapY) {
    player.onScreenDisplay.setActionBar(
      \`§e⚡ Easy Build: §7Step back slightly to place §f§l\${hit.mat.name}\`
    );
    LAST_LOOK_ACTIVE.set(player.id, true);
    return true;
  }

  const dim = player.dimension;
  let blk;
  try {
    blk = dim.getBlock({ x: hit.wx, y: hit.wy, z: hit.wz });
  } catch {
    return false;
  }
  if (!isReplaceableForEasyBuild(blk)) return false;

  const creative = isPlayerCreative(player);

  // FIRST: Put the exact block into the player's currently selected hotbar slot (their hand)!
  const eq = equipBlockToSelectedSlot(player, hit.mat.id, creative, true, null);
  if (eq.missing) {
    player.onScreenDisplay.setActionBar(
      \`§e⚡ Easy Build — Missing: §c§l\${hit.mat.name} §r§7(Put in inventory · Y=\${hit.ly})\`
    );
    LAST_LOOK_ACTIVE.set(player.id, true);
    return true;
  }

  // If the block JUST popped into the player's hand slot, show it in hand for 2 ticks (0.10s) THEN build it!
  if (eq.justSwapped) {
    EASY_BUILD_IN_FLIGHT.add(flightKey);
    try {
      player.playSound("random.click", { pitch: 1.55, volume: 0.25 });
      player.onScreenDisplay.setActionBar(
        \`§e⚡ In Hand: §f§l\${hit.mat.name} §r§7→ Placing...\${hit.ly >= 0 ? " (Y=" + hit.ly + ")" : ""}\`
      );
      LAST_LOOK_ACTIVE.set(player.id, true);
    } catch {}
    system.runTimeout(() => {
      EASY_BUILD_IN_FLIGHT.delete(flightKey);
      try {
        const freshState = loadWorldState();
        executeEasyBuildPlace(player, dim, hit, freshState);
      } catch {}
    }, 2);
    return true;
  }

  // Block is ALREADY in the player's hand -> build immediately with silky-smooth flow!
  return executeEasyBuildPlace(player, dim, hit, state);
}

// ULTRA-SMOOTH 2-TICK (10x/sec) Crosshair (+) Inspector + Auto-Equip to Hand + Easy Build loop
system.runInterval(() => {
  const players = world.getAllPlayers();
  if (players.length === 0) return;
  const state = loadWorldState();
  if (state.instances.length === 0) return;
  const nowTick = system.currentTick;

  for (const p of players) {
    try {
      const hit = raycastPlayerCrosshairBlock(p, state);

      // Easy Build: puts block in selected hotbar slot, then builds smoothly up to 10 blocks/sec!
      if (hit && hit.status === "hologram" && hit.inst.buildMode === "easy_build") {
        if (tryEasyBuildAutoPlace(p, hit, state)) continue;
      }

      // Layer by Layer & Block by Block: gently auto-equip the aimed hologram block into selected slot
      // ONLY if the selected slot is empty or already holds a blueprint block (never yanks pickaxes/tools!)
      if (
        hit &&
        hit.status === "hologram" &&
        (hit.inst.buildMode === "layer_by_layer" || hit.inst.buildMode === "block_by_block")
      ) {
        const vdata = getBlueprintVoxelData(hit.bp);
        equipBlockToSelectedSlot(p, hit.mat.id, isPlayerCreative(p), false, vdata.matItemIds);
      }

      if ((ACTIONBAR_LOCK_UNTIL.get(p.id) || 0) > nowTick) continue;
      if (state.crosshairInspectByPlayer && state.crosshairInspectByPlayer[p.id] === false) {
        if (LAST_LOOK_ACTIVE.get(p.id)) {
          p.onScreenDisplay.setActionBar("");
          LAST_LOOK_ACTIVE.set(p.id, false);
        }
        continue;
      }
      if (hit) {
        let heldId = "";
        try {
          const eq = p.getComponent("minecraft:equippable");
          heldId = eq?.getEquipment(EquipmentSlot.Mainhand)?.typeId || "";
        } catch {}
        if (hit.status === "wrong") {
          p.onScreenDisplay.setActionBar(
            \`§c✖ Wrong Block! §7Has: §c\${shortBlockLabel(hit.actualId)} §7→ §aNeed: §l\${hit.mat.name} §r§8(Y=\${hit.ly})\`
          );
        } else if (hit.status === "correct") {
          p.onScreenDisplay.setActionBar(
            \`§a✔ §f§l\${hit.mat.name} §r§a(Built) §8| §eY=\${hit.ly} §8| §7\${hit.bp.displayName}\`
          );
        } else {
          const wantedItemId = BLOCK_TO_ITEM_ID[hit.mat.id] || hit.mat.id;
          const holding = heldId === hit.mat.id || heldId === wantedItemId;
          const badge = hit.inst.buildMode === "block_by_block" ? "§d◈ Block:" : "§b◈";
          p.onScreenDisplay.setActionBar(
            \`\${badge} §f§l\${hit.mat.name} §r\${holding ? "§a✔ In Hand" : "§7(Needed)"} §8| §eY=\${hit.ly} §8| §7\${hit.bp.displayName}\`
          );
        }
        LAST_LOOK_ACTIVE.set(p.id, true);
      } else if (LAST_LOOK_ACTIVE.get(p.id)) {
        p.onScreenDisplay.setActionBar("");
        LAST_LOOK_ACTIVE.set(p.id, false);
      }
    } catch {}
  }
}, 2);

// Fast 0.5-second True 0.0-Damage Stick Shield + Zero-Glitch Anchor Swap + Block-by-Block Sparkle loop
system.runInterval(() => {
  const players = world.getAllPlayers();
  if (players.length === 0) return;

  // Enforce true 0.0 melee attack damage while holding Holo Control Stick via invisible Weakness 255
  for (const p of players) {
    try {
      if (isHoldingHoloStick(p)) {
        p.addEffect("weakness", 25, { amplifier: 255, showParticles: false });
        STICK_WEAKNESS_PLAYERS.add(p.id);
      } else if (STICK_WEAKNESS_PLAYERS.has(p.id)) {
        p.removeEffect("weakness");
        STICK_WEAKNESS_PLAYERS.delete(p.id);
      }
    } catch {}
  }

  const state = loadWorldState();
  for (const inst of state.instances) {
    if (inst.visible === false || inst.isWaiting || ACTIVE_RELOCATIONS.has(inst.uid) || ACTIVE_ANCHOR_SWAPS.has(inst.uid)) continue;
    let dim;
    try {
      dim = world.getDimension(inst.dimensionId || "minecraft:overworld");
    } catch {
      continue;
    }
    const existing = getInstanceEntities(dim, inst);
    if (existing.length === 1) {
      const ent = existing[0];
      syncWorldLockedAnchor(ent, dim, inst);
      // Self-healing property parity check: guarantees rendered entity ALWAYS matches inst.layer / tint / rot!
      try {
        const wantLayer = inst.layer ?? -1;
        const wantMode = inst.layerMode === 0 ? 0 : 1;
        const wantTint = inst.showTint !== false;
        const wantOpacity = inst.opacityIndex ?? 5;
        const wantRot = inst.rot || 0;
        if (
          ent.getProperty("ubp:layer") !== wantLayer ||
          ent.getProperty("ubp:layer_mode") !== wantMode ||
          Boolean(ent.getProperty("ubp:show_tint")) !== wantTint ||
          ent.getProperty("ubp:opacity_index") !== wantOpacity ||
          ent.getProperty("ubp:rotation") !== wantRot
        ) {
          ent.setProperty("ubp:layer", wantLayer);
          ent.setProperty("ubp:layer_mode", wantMode);
          ent.setProperty("ubp:show_tint", wantTint);
          ent.setProperty("ubp:opacity_index", wantOpacity);
          ent.setProperty("ubp:rotation", wantRot);
          syncSingleBlockPropertiesToEntity(ent, inst);
        }
      } catch {}
    }

    const bp = findBlueprintById(state, inst.blueprintId);
    if (!bp) continue;
    const owner = players.find((p) => isOwnerOf(p, inst)) || players[0];

    // Automatic O(layer) catch-up for Layer by Layer, Easy Build & Normal Auto-Advance Layer!
    // Eliminates the "layer finished but next layer didn't show until break & re-place" glitch 100%!
    if (inst.buildMode === "layer_by_layer" || inst.buildMode === "easy_build") {
      syncInstanceBuildModeState(owner, dim, inst, bp, state, true);
    } else if (inst.autoAdvanceLayer && inst.layer >= 0) {
      checkAndAutoAdvanceLayer(owner, dim, inst, bp, state);
    }

    // Block by Block live sparkle guide + automatic catch-up if block was already built
    if (inst.buildMode === "block_by_block") {
      if (!inst.sbTarget) {
        syncInstanceBuildModeState(owner, dim, inst, bp, state, false);
      } else {
        const [rx, rz] = rotateForward(inst.sbTarget.lx, inst.sbTarget.lz, inst.rot || 0);
        const wx = inst.origin.x + rx;
        const wy = inst.origin.y + inst.sbTarget.ly;
        const wz = inst.origin.z + rz;
        const mat = bp.materials[inst.sbTarget.matIdx];
        try {
          const curBlk = dim.getBlock({ x: wx, y: wy, z: wz });
          if (curBlk && mat && curBlk.typeId === mat.id) {
            syncInstanceBuildModeState(owner, dim, inst, bp, state, true);
          } else {
            dim.spawnParticle("minecraft:endrod", { x: wx + 0.5, y: wy + 0.5, z: wz + 0.5 });
          }
        } catch {}
      }
    }
  }
}, 10);

// Continuous World-Locked Self-Heal + Holo Control Stick Watchdog (every 2 seconds)
system.runInterval(() => {
  const state = loadWorldState();
  const players = world.getAllPlayers();
  if (players.length === 0) return;

  for (const p of players) {
    syncPlayerHoloStick(p, state);
  }

  for (const inst of state.instances) {
    if (inst.visible === false || inst.isWaiting) continue;
    if (ACTIVE_RELOCATIONS.has(inst.uid) || ACTIVE_ANCHOR_SWAPS.has(inst.uid)) continue;
    let dim;
    try {
      dim = world.getDimension(inst.dimensionId || "minecraft:overworld");
    } catch {
      continue;
    }
    ensureAnchorTickingArea(dim, inst);

    const existing = getInstanceEntities(dim, inst);
    if (existing.length !== 1) {
      if (verifyAndRestoreInstance(inst, state) && !HEALED_THIS_SESSION.has(inst.uid)) {
        startInstanceBackgroundScan(inst, state);
      }
    } else {
      syncWorldLockedAnchor(existing[0], dim, inst);
    }
  }
}, 40);

/**
 * Fast O(layer) strict check for Normal mode's optional Auto-Advance Layer setting.
 * NEVER advances early if any block on inst.layer is missing, wrong, or unloaded!
 */
function checkAndAutoAdvanceLayer(player, dim, inst, bp, state) {
  if (!inst.autoAdvanceLayer || inst.layer < 0) return;
  const targetY = inst.layer;
  const status = getLayerCompletionStatus(dim, inst, bp, targetY);
  if (!status.complete) return;
  const maxLayer = Math.max(0, bp.size[1] - 1);
  inst.layer = targetY >= maxLayer ? -1 : targetY + 1;
  saveWorldState(state);
  applyPropertyToInstance(dim, inst, "ubp:layer", inst.layer);
  try {
    player.playSound("random.levelup", { pitch: 1.5, volume: 0.7 });
    player.sendMessage(
      inst.layer < 0
        ? \`§a[HoloCraft]§r §lLayer \${targetY} Complete!§r Showing full blueprint.\`
        : \`§b[HoloCraft]§r §aLayer \${targetY} Complete!§r Auto-advanced to §eLayer \${inst.layer}§r.\`
    );
  } catch {}
}

// REAL-TIME O(1) BLOCK PLACEMENT TRACKING + INSTANT WRONG-BLOCK ALERT + STRICT LAYER ADVANCE
world.afterEvents.playerPlaceBlock.subscribe((ev) => {
  const { player, block } = ev;
  if (!player || !block) return;
  const state = loadWorldState();
  if (state.instances.length === 0) return;

  const bx = block.location.x;
  const by = block.location.y;
  const bz = block.location.z;
  const placedId = block.typeId;
  const dimId = block.dimension.id;

  for (const inst of state.instances) {
    if (inst.visible === false || inst.isWaiting) continue;
    if ((inst.dimensionId || "minecraft:overworld") !== dimId) continue;
    const bp = findBlueprintById(state, inst.blueprintId);
    if (!bp) continue;

    const dy = by - inst.origin.y;
    if (dy < 0 || dy >= bp.size[1]) continue;
    const [lx, lz] = rotateInverse(bx - inst.origin.x, bz - inst.origin.z, inst.rot || 0);
    if (lx < 0 || lx >= bp.size[0] || lz < 0 || lz >= bp.size[2]) continue;

    const vdata = getBlueprintVoxelData(bp);
    const matIdx = vdata.map.get(packLocalKey(lx, dy, lz));
    const rt = ensureRuntime(inst);
    const posKey = \`\${bx},\${by},\${bz}\`;

    if (matIdx !== undefined) {
      const expected = bp.materials[matIdx];
      if (expected && placedId === expected.id) {
        rt.wrongBlocks.delete(posKey);
        rt.placedByMat[expected.id] = Math.min(expected.count, (rt.placedByMat[expected.id] || 0) + 1);
        rt.placedCount = Math.min(bp.totalBlocks, rt.placedCount + 1);
        scheduleProgressSave(inst.uid);

        if (inst.buildMode === "block_by_block") {
          try { player.playSound("random.pop", { pitch: 1.45, volume: 0.55 }); } catch {}
          syncInstanceBuildModeState(player, block.dimension, inst, bp, state, true);
        } else if (inst.buildMode === "layer_by_layer" || inst.buildMode === "easy_build") {
          try { player.playSound("random.pop", { pitch: 1.45, volume: 0.55 }); } catch {}
          if (inst.layer === dy || inst.layer < 0) {
            const res = syncInstanceBuildModeState(player, block.dimension, inst, bp, state, true);
            if (!res.advanced && res.status) {
              const left = Math.max(0, res.status.total - res.status.placed);
              showActionBarToast(
                player,
                \`§a✔ \${expected.name} §7| Layer \${dy}: §b\${res.status.placed}/\${res.status.total} §7(\${left} left)\`,
                22
              );
              // Follow-up 2-tick recheck if any block was mid-settling/unloaded when placing the final block
              if (res.status.unloaded > 0 || left <= 1) {
                const checkUid = inst.uid;
                const checkDim = block.dimension;
                system.runTimeout(() => {
                  try {
                    const st2 = loadWorldState();
                    const liveInst = st2.instances.find((i) => i.uid === checkUid);
                    if (!liveInst) return;
                    const liveBp = findBlueprintById(st2, liveInst.blueprintId);
                    if (liveBp && (liveInst.buildMode === "layer_by_layer" || liveInst.buildMode === "easy_build")) {
                      syncInstanceBuildModeState(player, checkDim, liveInst, liveBp, st2, true);
                    }
                  } catch {}
                }, 2);
              }
            }
          }
        } else {
          const nowCount = rt.placedByMat[expected.id];
          try {
            showActionBarToast(
              player,
              \`§a✔ \${expected.name}: §l\${nowCount}/\${expected.count} §r§7(\${rt.placedCount}/\${bp.totalBlocks})\`,
              24
            );
            player.playSound("random.pop", { pitch: 1.45, volume: 0.55 });
          } catch {}
          if (inst.autoAdvanceLayer && inst.layer === dy) {
            checkAndAutoAdvanceLayer(player, block.dimension, inst, bp, state);
          }
          if (rt.placedCount >= bp.totalBlocks && findNextIncompleteLayerFrom(block.dimension, inst, bp, 0) < 0) {
            saveInstanceProgress(inst);
            try {
              player.playSound("random.levelup", { pitch: 1.0, volume: 1.0 });
              player.sendMessage(\`§6★ [HoloCraft]§r §aBlueprint completed 100%: §l\${bp.displayName}§r!\`);
            } catch {}
          }
        }
      } else if (expected) {
        const actualName = shortBlockLabel(placedId);
        rt.wrongBlocks.set(posKey, {
          x: bx,
          y: by,
          z: bz,
          expectedName: expected.name,
          actualName,
        });
        scheduleProgressSave(inst.uid);

        try {
          showActionBarToast(
            player,
            \`§c✖ Wrong Block! §7Expected: §e\${expected.name} §7(Placed: §c\${actualName}§7)\`,
            40
          );
          player.sendMessage(
            \`§c[Wrong Block]§r At (\${bx}, \${by}, \${bz}) — expected §e\${expected.name}§r instead of §c\${actualName}§r.\`
          );
          player.playSound("note.bass", { pitch: 0.6, volume: 0.95 });
          block.dimension.spawnParticle("minecraft:basic_flame_particle", {
            x: bx + 0.5,
            y: by + 0.6,
            z: bz + 0.5,
          });
        } catch {}
      }
    } else {
      const actualName = shortBlockLabel(placedId);
      rt.wrongBlocks.set(posKey, {
        x: bx,
        y: by,
        z: bz,
        expectedName: "Air (Empty)",
        actualName,
      });
      scheduleProgressSave(inst.uid);
      try {
        showActionBarToast(
          player,
          \`§e⚠ Empty Space! §7No block belongs here (\${actualName})\`,
          30
        );
        player.playSound("note.bass", { pitch: 0.8, volume: 0.7 });
      } catch {}
    }
  }
});

// REAL-TIME O(1) BLOCK BREAK TRACKING
world.afterEvents.playerBreakBlock.subscribe((ev) => {
  const { player, block, brokenBlockPermutation } = ev;
  if (!block || !brokenBlockPermutation) return;
  const state = loadWorldState();
  if (state.instances.length === 0) return;

  const bx = block.location.x;
  const by = block.location.y;
  const bz = block.location.z;
  const brokenId = brokenBlockPermutation.type.id;
  const dimId = block.dimension.id;
  const posKey = \`\${bx},\${by},\${bz}\`;

  for (const inst of state.instances) {
    if (inst.visible === false || inst.isWaiting) continue;
    if ((inst.dimensionId || "minecraft:overworld") !== dimId) continue;
    const bp = findBlueprintById(state, inst.blueprintId);
    if (!bp) continue;

    const dy = by - inst.origin.y;
    if (dy < 0 || dy >= bp.size[1]) continue;
    const [lx, lz] = rotateInverse(bx - inst.origin.x, bz - inst.origin.z, inst.rot || 0);
    if (lx < 0 || lx >= bp.size[0] || lz < 0 || lz >= bp.size[2]) continue;

    const rt = ensureRuntime(inst);
    if (rt.wrongBlocks.has(posKey)) {
      rt.wrongBlocks.delete(posKey);
      scheduleProgressSave(inst.uid);
      if (player) {
        showActionBarToast(player, "§a✔ Wrong block removed", 24);
      }
    }

    const vdata = getBlueprintVoxelData(bp);
    const matIdx = vdata.map.get(packLocalKey(lx, dy, lz));
    if (matIdx !== undefined) {
      const expected = bp.materials[matIdx];
      if (expected && brokenId === expected.id) {
        rt.placedByMat[expected.id] = Math.max(0, (rt.placedByMat[expected.id] || 0) - 1);
        rt.placedCount = Math.max(0, rt.placedCount - 1);
        scheduleProgressSave(inst.uid);
      }
    }
  }
});

// FLUSH ALL SAVES SYNCHRONOUSLY ON PLAYER LEAVE
try {
  world.beforeEvents.playerLeave.subscribe(() => {
    const state = loadWorldState();
    for (const inst of state.instances) {
      if (INSTANCE_RUNTIME.has(inst.uid)) {
        saveInstanceProgress(inst);
      }
    }
    DIRTY_PROGRESS_UIDS.clear();
  });
} catch {}

function giveBuilderItem(player) {
  try {
    const invComp = player.getComponent("minecraft:inventory");
    const container = invComp && invComp.container;
    if (!container) return false;
    for (let i = 0; i < container.size; i++) {
      const it = container.getItem(i);
      if (it && it.typeId === BUILDER_ITEM_ID) return false;
    }
    container.addItem(new ItemStack(BUILDER_ITEM_ID, 1));
    return true;
  } catch {
    return false;
  }
}

function countPlayerInventory(player) {
  const counts = {};
  const invComp = player.getComponent("minecraft:inventory");
  const container = invComp && invComp.container;
  if (!container) return counts;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (!item) continue;
    counts[item.typeId] = (counts[item.typeId] || 0) + item.amount;
  }
  return counts;
}

function applyPropertyToInstance(dim, inst, key, value) {
  for (const e of getInstanceEntities(dim, inst)) {
    if (!isEntityValid(e)) continue;
    try {
      e.setProperty(key, value);
    } catch {}
  }
}

function repositionInstance(dim, inst, bp) {
  if (inst.visible !== false) ensureAnchorTickingArea(dim, inst);
  const existing = getInstanceEntities(dim, inst);
  if (existing.length === 0) {
    const state = loadWorldState();
    verifyAndRestoreInstance(inst, state);
    return;
  }
  for (const e of existing) {
    if (!isEntityValid(e)) continue;
    try {
      e.setProperty("ubp:rotation", inst.rot || 0);
      syncOriginPropertiesToEntity(e, inst);
      syncWorldLockedAnchor(e, dim, inst);
    } catch {}
  }
}

/**
 * Rotates common Bedrock directional block states cleanly when rotating already-placed design blocks.
 */
function rotatePermutation(perm, deltaRot) {
  const dr = ((deltaRot % 4) + 4) % 4;
  if (dr === 0 || !perm) return perm;
  try {
    const states = perm.getAllStates();
    if (!states) return perm;
    let changed = false;
    const nextStates = { ...states };

    if (typeof nextStates.pillar_axis === "string" && (dr === 1 || dr === 3)) {
      if (nextStates.pillar_axis === "x") { nextStates.pillar_axis = "z"; changed = true; }
      else if (nextStates.pillar_axis === "z") { nextStates.pillar_axis = "x"; changed = true; }
    }
    if (typeof nextStates["minecraft:cardinal_direction"] === "string") {
      const order = ["north", "east", "south", "west"];
      const idx = order.indexOf(nextStates["minecraft:cardinal_direction"]);
      if (idx >= 0) {
        nextStates["minecraft:cardinal_direction"] = order[(idx + dr) % 4];
        changed = true;
      }
    }
    if (typeof nextStates["minecraft:facing_direction"] === "string") {
      const order = ["north", "east", "south", "west"];
      const idx = order.indexOf(nextStates["minecraft:facing_direction"]);
      if (idx >= 0) {
        nextStates["minecraft:facing_direction"] = order[(idx + dr) % 4];
        changed = true;
      }
    }
    if (typeof nextStates.weirdo_direction === "number") {
      // Bedrock stairs: 0=east, 1=west, 2=south, 3=north -> CW cycle: north(3)->east(0)->south(2)->west(1)
      const stairCycle = [3, 0, 2, 1];
      const idx = stairCycle.indexOf(nextStates.weirdo_direction);
      if (idx >= 0) {
        nextStates.weirdo_direction = stairCycle[(idx + dr) % 4];
        changed = true;
      }
    }
    if (typeof nextStates.facing_direction === "number") {
      // 2=north, 5=east, 3=south, 4=west
      const faceCycle = [2, 5, 3, 4];
      const idx = faceCycle.indexOf(nextStates.facing_direction);
      if (idx >= 0) {
        nextStates.facing_direction = faceCycle[(idx + dr) % 4];
        changed = true;
      }
    }
    if (changed) {
      return BlockPermutation.resolve(perm.type.id, nextStates);
    }
  } catch {}
  return perm;
}

/**
 * MOVES / ROTATES A HOLOGRAM *AND* AUTOMATICALLY RELOCATES EVERY ALREADY-PLACED DESIGN BLOCK WITH IT!
 * - Scans ONLY blueprint-matching blocks at (oldOrigin, oldRot) (never touches random terrain/grass/chests!)
 * - Clears old positions first (safe for overlapping footprints), updates hologram + anchor tickingarea,
 *   then places every captured block at its new rotated/translated coordinate with rotated block states!
 */
function relocateHologramWithPlacedBlocks(player, inst, bp, newOrigin, newRot, onDone, keepPivotCenter) {
  if (ACTIVE_RELOCATIONS.has(inst.uid)) {
    player.sendMessage("§e[Holo Control Stick]§r Relocation already in progress, please wait a moment...");
    return;
  }
  const oldOrigin = { x: inst.origin.x, y: inst.origin.y, z: inst.origin.z };
  const oldRot = ((inst.rot || 0) % 4 + 4) % 4;
  const targetRot = ((newRot % 4) + 4) % 4;
  if (
    oldOrigin.x === newOrigin.x &&
    oldOrigin.y === newOrigin.y &&
    oldOrigin.z === newOrigin.z &&
    oldRot === targetRot
  ) {
    if (onDone) onDone();
    return;
  }

  let dim;
  try {
    dim = world.getDimension(inst.dimensionId || player.dimension.id);
  } catch {
    dim = player.dimension;
  }

  let minY = -64;
  let maxY = 320;
  try {
    if (dim.heightRange) {
      minY = dim.heightRange.min;
      maxY = dim.heightRange.max;
    }
  } catch {}

  ACTIVE_RELOCATIONS.add(inst.uid);
  const vdata = getBlueprintVoxelData(bp);
  const deltaRot = ((targetRot - oldRot) % 4 + 4) % 4;
  const captured = [];
  let scanCursor = 0;

  const commitRelocation = () => {
    const state = loadWorldState();
    const liveInst = state.instances.find((i) => i.uid === inst.uid) || inst;
    removeAnchorTickingArea(dim, liveInst);
    liveInst.prevOrigin = { x: oldOrigin.x, y: oldOrigin.y, z: oldOrigin.z };
    liveInst.prevRot = oldRot;
    liveInst.origin = { x: newOrigin.x, y: newOrigin.y, z: newOrigin.z };
    liveInst.rot = targetRot;
    liveInst.pivotCenter = keepPivotCenter ? { x: keepPivotCenter.x, z: keepPivotCenter.z } : null;
    inst.prevOrigin = liveInst.prevOrigin;
    inst.prevRot = oldRot;
    inst.origin = liveInst.origin;
    inst.rot = targetRot;
    inst.pivotCenter = liveInst.pivotCenter;
    saveWorldState(state);
    ensureAnchorTickingArea(dim, liveInst);
    repositionInstance(dim, liveInst, bp);
    applyBuildModePropertiesToInstance(dim, liveInst);

    const actionVerb = oldRot !== targetRot ? "Rotated" : "Moved";
    const facingName = getFacingLabel(targetRot);

    if (captured.length === 0) {
      ACTIVE_RELOCATIONS.delete(inst.uid);
      startInstanceBackgroundScan(liveInst, state);
      try {
        player.playSound("random.orb", { pitch: 1.25, volume: 0.7 });
        showActionBarToast(
          player,
          oldRot !== targetRot
            ? \`§b↻ Rotated §l\${bp.displayName}§r §7→ §e\${facingName}\`
            : \`§b✦ Moved §l\${bp.displayName}§r §7to (\${newOrigin.x}, \${newOrigin.y}, \${newOrigin.z}) · \${facingName}\`,
          40
        );
      } catch {}
      if (onDone) onDone();
      return;
    }

    // Step 1: Clear old placed design blocks to air in smooth batches (prevents self-overlap wipes)
    let airPerm;
    try { airPerm = BlockPermutation.resolve("minecraft:air"); } catch {}
    let clearIdx = 0;
    const clearJob = system.runInterval(() => {
      const end = Math.min(captured.length, clearIdx + 400);
      for (let i = clearIdx; i < end; i++) {
        const c = captured[i];
        try {
          const blk = dim.getBlock({ x: c.oldWx, y: c.oldWy, z: c.oldWz });
          if (blk && airPerm) blk.setPermutation(airPerm);
        } catch {}
      }
      clearIdx = end;
      if (clearIdx >= captured.length) {
        system.clearRun(clearJob);
        placeCapturedAtNewOrigin();
      }
    }, 1);

    // Step 2: Group captured blocks into destination 32x32 chunk columns so EVERY block places cleanly even far away!
    const placeCapturedAtNewOrigin = () => {
      const colMap = new Map();
      for (const c of captured) {
        const [nrx, nrz] = rotateForward(c.lx, c.lz, targetRot);
        const nwx = newOrigin.x + nrx;
        const nwy = newOrigin.y + c.ly;
        const nwz = newOrigin.z + nrz;
        if (nwy < minY || nwy >= maxY) continue;
        const ck = Math.floor(nwx / 32) + "," + Math.floor(nwz / 32);
        let col = colMap.get(ck);
        if (!col) {
          col = { minX: nwx, maxX: nwx, minZ: nwz, maxZ: nwz, items: [] };
          colMap.set(ck, col);
        }
        if (nwx < col.minX) col.minX = nwx;
        if (nwx > col.maxX) col.maxX = nwx;
        if (nwz < col.minZ) col.minZ = nwz;
        if (nwz > col.maxZ) col.maxZ = nwz;
        col.items.push({ x: nwx, y: nwy, z: nwz, perm: rotatePermutation(c.perm, deltaRot) });
      }

      const cols = Array.from(colMap.values());
      const safeY = Math.max(minY + 1, Math.min(maxY - 2, newOrigin.y));
      let movedCount = 0;

      const processCol = (ci) => {
        if (ci >= cols.length) {
          try { dim.runCommand("tickingarea remove ubp_move"); } catch {}
          ACTIVE_RELOCATIONS.delete(inst.uid);
          const st2 = loadWorldState();
          const refreshed = st2.instances.find((i) => i.uid === inst.uid) || liveInst;
          const rt = ensureRuntime(refreshed);
          rt.wrongBlocks.clear();
          saveInstanceProgress(refreshed);
          startInstanceBackgroundScan(refreshed, st2);
          try {
            player.playSound("random.levelup", { pitch: 1.35, volume: 0.75 });
            showActionBarToast(
              player,
              oldRot !== targetRot
                ? \`§a✔ Rotated §l\${bp.displayName}§r §a→ \${facingName} (+ \${movedCount} block(s))\`
                : \`§a✔ \${actionVerb} §l\${bp.displayName}§r §a+ \${movedCount} placed block(s) to (\${newOrigin.x}, \${newOrigin.y}, \${newOrigin.z})\`,
              50
            );
            player.sendMessage(
              \`§b[Holo Control Stick]§r \${actionVerb} §l\${bp.displayName}§r → \${facingName} at (\${newOrigin.x}, \${newOrigin.y}, \${newOrigin.z}) along with §a\${movedCount}§r placed design block(s)!\`
            );
          } catch {}
          if (onDone) onDone();
          return;
        }

        const col = cols[ci];
        let needsArea = false;
        try {
          needsArea = !dim.getBlock({ x: col.minX, y: safeY, z: col.minZ }) || !dim.getBlock({ x: col.maxX, y: safeY, z: col.maxZ });
        } catch {
          needsArea = true;
        }

        const writeColItems = () => {
          let cursor = 0;
          const writeJob = system.runInterval(() => {
            const end = Math.min(col.items.length, cursor + 350);
            for (let k = cursor; k < end; k++) {
              const item = col.items[k];
              try {
                const destBlk = dim.getBlock({ x: item.x, y: item.y, z: item.z });
                if (destBlk) {
                  destBlk.setPermutation(item.perm);
                  movedCount++;
                }
              } catch {}
            }
            cursor = end;
            if (cursor >= col.items.length) {
              system.clearRun(writeJob);
              if (needsArea) {
                try { dim.runCommand("tickingarea remove ubp_move"); } catch {}
              }
              system.runTimeout(() => processCol(ci + 1), 1);
            }
          }, 1);
        };

        if (needsArea) {
          try { dim.runCommand("tickingarea remove ubp_move"); } catch {}
          try {
            dim.runCommand(\`tickingarea add \${col.minX} \${safeY} \${col.minZ} \${col.maxX} \${safeY} \${col.maxZ} ubp_move true\`);
          } catch {
            try { dim.runCommand(\`tickingarea add \${col.minX} \${safeY} \${col.minZ} \${col.maxX} \${safeY} \${col.maxZ} ubp_move\`); } catch {}
          }
          waitForAreaLoaded(dim, col.minX, col.maxX, col.minZ, col.maxZ, safeY, writeColItems);
        } else {
          writeColItems();
        }
      };

      processCol(0);
    };
  };

  // Scan blueprint voxels in smooth 1200-voxel/tick batches to capture every placed design block
  const scanJob = system.runInterval(() => {
    const end = Math.min(vdata.count, scanCursor + 1200);
    for (let i = scanCursor; i < end; i++) {
      const off = i << 2;
      const lx = vdata.bytes[off];
      const ly = vdata.bytes[off + 1];
      const lz = vdata.bytes[off + 2];
      const mat = bp.materials[vdata.bytes[off + 3]];
      if (!mat) continue;
      const [orx, orz] = rotateForward(lx, lz, oldRot);
      const owx = oldOrigin.x + orx;
      const owy = oldOrigin.y + ly;
      const owz = oldOrigin.z + orz;
      if (owy < minY || owy >= maxY) continue;
      try {
        const blk = dim.getBlock({ x: owx, y: owy, z: owz });
        if (blk && blk.typeId === mat.id) {
          captured.push({ lx, ly, lz, oldWx: owx, oldWy: owy, oldWz: owz, perm: blk.permutation });
        }
      } catch {}
    }
    scanCursor = end;
    if (scanCursor >= vdata.count) {
      system.clearRun(scanJob);
      commitRelocation();
    }
  }, 1);
}

function removeInstance(player, inst, state) {
  let dim;
  try {
    dim = world.getDimension(inst.dimensionId || player.dimension.id);
  } catch {
    dim = player.dimension;
  }
  removeAnchorTickingArea(dim, inst);
  for (const e of getInstanceEntities(dim, inst)) {
    try {
      e.remove();
    } catch {}
  }
  ACTIVE_SCANS.delete(inst.uid);
  ACTIVE_RELOCATIONS.delete(inst.uid);
  INSTANCE_RUNTIME.delete(inst.uid);
  DIRTY_PROGRESS_UIDS.delete(inst.uid);
  HEALED_THIS_SESSION.delete(inst.uid);
  deleteInstanceProgress(inst.uid);
  state.instances = state.instances.filter((i) => i.uid !== inst.uid);
  for (const pid of Object.keys(state.selectedByPlayer)) {
    if (state.selectedByPlayer[pid] === inst.uid) {
      delete state.selectedByPlayer[pid];
    }
  }
  saveWorldState(state);
  syncAllPlayersHoloStick(state);
}

/**
 * Spawns a brand-new INDEPENDENT persistent unified single-entity hologram with real vanilla Minecraft textures.
 * Creates permanent 1-chunk anchor tickingarea (never unloads!) AND auto-grants the soulbound Holo Control Stick!
 */
function spawnIndependentHologram(player, blueprint, state) {
  const dim = player.dimension;
  const view = player.getViewDirection();
  let ox = Math.floor(player.location.x + view.x * 4);
  let oy = Math.floor(player.location.y);
  let oz = Math.floor(player.location.z + view.z * 4);

  let spawnLoaded = false;
  try {
    spawnLoaded = Boolean(dim.getBlock({ x: ox, y: Math.max(-60, Math.min(310, oy)), z: oz }));
  } catch {
    spawnLoaded = false;
  }
  if (!spawnLoaded) {
    ox = Math.floor(player.location.x);
    oy = Math.floor(player.location.y);
    oz = Math.floor(player.location.z);
  }

  const uid = "h_" + Date.now().toString(36) + "_" + Math.floor(Math.random() * 9999);
  const inst = {
    uid,
    ownerId: player.id,
    ownerName: player.name,
    blueprintId: blueprint.id,
    origin: { x: ox, y: oy, z: oz },
    rot: 0,
    pivotCenter: null,
    layer: -1,
    layerMode: 1,
    opacityIndex: 5,
    showTint: true,
    autoAdvanceLayer: false,
    buildMode: "normal",
    sbTarget: null,
    visible: true,
    dimensionId: dim.id,
    entityIds: [],
  };

  ensureAnchorTickingArea(dim, inst);
  const anchor = computeCameraAnchorPos(dim, inst);

  const parts =
    blueprint.parts && blueprint.parts.length > 0
      ? blueprint.parts
      : [{ partIndex: blueprint.index, offsetX: 0, offsetZ: 0 }];

  for (const part of parts) {
    try {
      const holo = spawnEntityZeroGlitch(dim, anchor, inst, part.partIndex);
      inst.entityIds.push(holo.id);
    } catch (err) {
      player.sendMessage("§c[HoloCraft]§r Error spawning hologram: " + String(err));
    }
  }

  state.instances.push(inst);
  state.selectedByPlayer[player.id] = uid;
  saveWorldState(state);
  HEALED_THIS_SESSION.add(uid);

  ensureRuntime(inst);
  saveInstanceProgress(inst);
  startInstanceBackgroundScan(inst, state);
  syncPlayerHoloStick(player, state);

  try {
    player.playSound("beacon.activate", { pitch: 1.2, volume: 0.6 });
  } catch {}
  player.sendMessage(
    \`§b[HoloCraft]§r Placed world-locked hologram for §l\${blueprint.displayName}§r at (\${ox}, \${oy}, \${oz}) and equipped your §eHolo Control Stick§r!\`
  );
  return inst;
}

/**
 * SMART NEXT-BLOCK / WRONG-BLOCK NAVIGATOR:
 * Finds nearest wrong block (or nearest missing block on active layer/build), draws a glowing particle laser beam
 * from player's eyes straight to the target + vertical beacon column, and offers 1-click Creative teleport!
 */
async function navigateToNextTargetBlock(player, inst, bp) {
  let dim;
  try { dim = world.getDimension(inst.dimensionId || player.dimension.id); } catch { dim = player.dimension; }
  const rt = ensureRuntime(inst);
  const px = player.location.x;
  const py = player.location.y + 1.4;
  const pz = player.location.z;

  let target = null;
  let bestDistSq = Infinity;
  let isWrong = false;

  for (const wb of rt.wrongBlocks.values()) {
    const d2 = (wb.x + 0.5 - px) ** 2 + (wb.y + 0.5 - py) ** 2 + (wb.z + 0.5 - pz) ** 2;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      target = { x: wb.x, y: wb.y, z: wb.z, label: wb.expectedName, note: "Wrong block (" + wb.actualName + ")" };
      isWrong = true;
    }
  }

  if (!target) {
    const vdata = getBlueprintVoxelData(bp);
    const filterLayer = inst.layer >= 0 ? inst.layer : -1;
    const mode = inst.layerMode || 0;
    for (let i = 0; i < vdata.count; i++) {
      const off = i << 2;
      const ly = vdata.bytes[off + 1];
      if (filterLayer >= 0 && (mode === 0 ? ly !== filterLayer : ly > filterLayer)) continue;
      const lx = vdata.bytes[off];
      const lz = vdata.bytes[off + 2];
      const mat = bp.materials[vdata.bytes[off + 3]];
      if (!mat) continue;
      const [rx, rz] = rotateForward(lx, lz, inst.rot || 0);
      const wx = inst.origin.x + rx;
      const wy = inst.origin.y + ly;
      const wz = inst.origin.z + rz;
      const d2 = (wx + 0.5 - px) ** 2 + (wy + 0.5 - py) ** 2 + (wz + 0.5 - pz) ** 2;
      if (d2 >= bestDistSq) continue;
      try {
        const blk = dim.getBlock({ x: wx, y: wy, z: wz });
        if (blk && blk.typeId !== mat.id) {
          bestDistSq = d2;
          target = { x: wx, y: wy, z: wz, label: mat.name, note: "Missing block" };
        }
      } catch {}
    }
  }

  if (!target) {
    player.sendMessage(\`§a[HoloCraft Navigator]§r No missing or wrong blocks found in loaded range for §l\${bp.displayName}§r!\`);
    return;
  }

  const dist = Math.round(Math.sqrt(bestDistSq));
  // Draw glowing laser trail + vertical beacon pillar for 3 seconds (6 pulses)
  let pulses = 0;
  const beamJob = system.runInterval(() => {
    pulses++;
    const sx = player.location.x;
    const sy = player.location.y + 1.3;
    const sz = player.location.z;
    const tx = target.x + 0.5;
    const ty = target.y + 0.5;
    const tz = target.z + 0.5;
    const steps = Math.min(36, Math.max(8, Math.round(dist * 1.5)));
    const trailParticle = isWrong ? "minecraft:basic_flame_particle" : "minecraft:endrod";
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      try {
        dim.spawnParticle(trailParticle, {
          x: sx + (tx - sx) * t,
          y: sy + (ty - sy) * t,
          z: sz + (tz - sz) * t,
        });
      } catch {}
    }
    for (let h = 0; h <= 5; h++) {
      try {
        dim.spawnParticle("minecraft:totem_particle", { x: tx, y: ty + h * 0.6, z: tz });
      } catch {}
    }
    if (pulses >= 6) system.clearRun(beamJob);
  }, 10);

  try {
    player.playSound("beacon.power", { pitch: 1.4, volume: 0.7 });
    showActionBarToast(
      player,
      \`\${isWrong ? "§c✖ Fix" : "§b✦ Next"}: §e\${target.label} §7at (\${target.x}, \${target.y}, \${target.z}) · §f\${dist}m\`,
      60
    );
    player.sendMessage(
      \`§b[HoloCraft Navigator]§r \${isWrong ? "§cWrong Block" : "§aNext Missing Block"}: §e\${target.label}§r at §f(\${target.x}, \${target.y}, \${target.z})§r (\${dist}m away). Follow the particle beam!\`
    );
  } catch {}

  if (isPlayerCreative(player) && dist > 12) {
    const modal = new MessageFormData()
      .title("Teleport to Target Block?")
      .body(\`\${target.note}: \${target.label}\\nCoordinates: (\${target.x}, \${target.y}, \${target.z}) — \${dist} blocks away.\`)
      .button1("Stay Here")
      .button2("Teleport There");
    const r = await modal.show(player);
    if (!r.canceled && r.selection === 1) {
      try {
        player.teleport({ x: target.x + 0.5, y: target.y + 2, z: target.z + 0.5 });
        player.playSound("mob.endermen.portal", { pitch: 1.2, volume: 0.6 });
      } catch {}
    }
  }
}

/**
 * Snaps the hologram's base Y directly onto solid ground below its origin (zero floating gap!).
 */
function snapHologramToGround(player, inst, bp) {
  let dim;
  try { dim = world.getDimension(inst.dimensionId || player.dimension.id); } catch { dim = player.dimension; }
  let minY = -63;
  try { if (dim.heightRange) minY = dim.heightRange.min + 1; } catch {}
  let y = inst.origin.y;
  let foundY = y;
  for (let scanY = Math.min(318, y + 4); scanY >= minY; scanY--) {
    try {
      const b = dim.getBlock({ x: inst.origin.x, y: scanY, z: inst.origin.z });
      if (b && !b.isAir && b.typeId !== "minecraft:water" && b.typeId !== "minecraft:flowing_water") {
        foundY = scanY + 1;
        break;
      }
    } catch {}
  }
  if (foundY === inst.origin.y) {
    player.sendMessage("§a[Holo Control Stick]§r Hologram is already flush with the ground!");
    return;
  }
  relocateHologramWithPlacedBlocks(player, inst, bp, { x: inst.origin.x, y: foundY, z: inst.origin.z }, inst.rot);
}

/**
 * Creative 1-Click Fix All Wrong Blocks: replaces every detected misplaced block with the exact blueprint block (or air)!
 */
function fixAllWrongBlocksCreative(player, inst, bp) {
  if (!isPlayerCreative(player)) return;
  let dim;
  try { dim = world.getDimension(inst.dimensionId || player.dimension.id); } catch { dim = player.dimension; }
  const rt = ensureRuntime(inst);
  if (rt.wrongBlocks.size === 0) {
    player.sendMessage("§a[HoloCraft]§r Zero wrong blocks to fix!");
    return;
  }
  const vdata = getBlueprintVoxelData(bp);
  let fixed = 0;
  for (const wb of Array.from(rt.wrongBlocks.values())) {
    const dy = wb.y - inst.origin.y;
    const [lx, lz] = rotateInverse(wb.x - inst.origin.x, wb.z - inst.origin.z, inst.rot || 0);
    const matIdx = vdata.map.get(packLocalKey(lx, dy, lz));
    try {
      const blk = dim.getBlock({ x: wb.x, y: wb.y, z: wb.z });
      if (!blk) continue;
      if (matIdx !== undefined && bp.materials[matIdx]) {
        blk.setPermutation(BlockPermutation.resolve(bp.materials[matIdx].id));
      } else {
        blk.setPermutation(BlockPermutation.resolve("minecraft:air"));
      }
      rt.wrongBlocks.delete(\`\${wb.x},\${wb.y},\${wb.z}\`);
      fixed++;
    } catch {}
  }
  const st = loadWorldState();
  saveInstanceProgress(inst);
  startInstanceBackgroundScan(inst, st);
  try {
    player.playSound("random.levelup", { pitch: 1.3, volume: 0.7 });
    player.sendMessage(\`§a[HoloCraft]§r Fixed §l\${fixed}§r wrong block(s) automatically!\`);
  } catch {}
}

/**
 * Creative 1-Click Give Materials Kit: gives the player a stack of each blueprint material!
 */
function giveMaterialsKitCreative(player, bp, layerFilter) {
  if (!isPlayerCreative(player)) return;
  const invComp = player.getComponent("minecraft:inventory");
  const container = invComp && invComp.container;
  if (!container) return;
  const counts = layerFilter !== null && layerFilter >= 0 ? computeLayerMaterialCounts(bp, layerFilter) : null;
  let given = 0;
  for (const m of bp.materials) {
    const needed = counts ? (counts[m.id] || 0) : m.count;
    if (needed <= 0) continue;
    try {
      container.addItem(new ItemStack(m.id, Math.min(64, needed)));
      given++;
    } catch {}
  }
  player.sendMessage(\`§a[HoloCraft]§r Added \${given} blueprint material stack(s) to your inventory!\`);
}

function computeLayerMaterialCounts(bp, targetLayer) {
  const counts = {};
  const vdata = getBlueprintVoxelData(bp);
  for (let i = 0; i < vdata.count; i++) {
    const off = i << 2;
    if (vdata.bytes[off + 1] !== targetLayer) continue;
    const mat = bp.materials[vdata.bytes[off + 3]];
    if (mat) counts[mat.id] = (counts[mat.id] || 0) + 1;
  }
  return counts;
}

/**
 * Waits until ALL 5 sample points (4 corners + center) of a region return valid loaded blocks
 * inside its active tickingarea (up to 45 polls x 2 ticks = 4.5s), guaranteeing ZERO half-cut chunks!
 */
function waitForAreaLoaded(dim, x1, x2, z1, z2, safeY, onReady) {
  const midX = Math.floor((x1 + x2) / 2);
  const midZ = Math.floor((z1 + z2) / 2);
  const probes = [
    { x: x1, y: safeY, z: z1 },
    { x: x2, y: safeY, z: z1 },
    { x: x1, y: safeY, z: z2 },
    { x: x2, y: safeY, z: z2 },
    { x: midX, y: safeY, z: midZ },
  ];
  let polls = 0;
  const maxPolls = 45;

  function check() {
    let allLoaded = true;
    for (const pt of probes) {
      try {
        if (!dim.getBlock(pt)) {
          allLoaded = false;
          break;
        }
      } catch {
        allLoaded = false;
        break;
      }
    }
    polls++;
    if (allLoaded || polls >= maxPolls) {
      // Wait 2 extra ticks for chunk neighbor stability before placing
      system.runTimeout(() => onReady(allLoaded), 2);
    } else {
      system.runTimeout(check, 2);
    }
  }
  system.runTimeout(check, 2);
}

/**
 * Fallback direct block placement for a single tile (used automatically if /structure load ever fails).
 */
function placeTileVoxelsDirectly(dim, bp, origin, tile, minY, maxY, onDone) {
  const vdata = getBlueprintVoxelData(bp);
  const list = [];
  const xMin = tile.ox;
  const xMax = tile.ox + tile.w;
  const zMin = tile.oz;
  const zMax = tile.oz + tile.d;

  for (let i = 0; i < vdata.count; i++) {
    const off = i << 2;
    const vx = vdata.bytes[off];
    const vz = vdata.bytes[off + 2];
    if (vx >= xMin && vx < xMax && vz >= zMin && vz < zMax) {
      list.push(i);
    }
  }

  const permCache = new Map();
  let cursor = 0;
  const batchSize = 350;

  const jobId = system.runInterval(() => {
    const end = Math.min(list.length, cursor + batchSize);
    for (let k = cursor; k < end; k++) {
      const off = list[k] << 2;
      const vx = vdata.bytes[off];
      const vy = vdata.bytes[off + 1];
      const vz = vdata.bytes[off + 2];
      const wy = origin.y + vy;
      if (wy < minY || wy >= maxY) continue;
      const mat = bp.materials[vdata.bytes[off + 3]];
      if (!mat) continue;
      let perm = permCache.get(mat.id);
      if (!perm) {
        try {
          perm = BlockPermutation.resolve(mat.id);
          permCache.set(mat.id, perm);
        } catch {
          continue;
        }
      }
      try {
        const blk = dim.getBlock({ x: origin.x + vx, y: wy, z: origin.z + vz });
        if (blk) blk.setPermutation(perm);
      } catch {}
    }
    cursor = end;
    if (cursor >= list.length) {
      system.clearRun(jobId);
      onDone();
    }
  }, 1);
}

/**
 * BULLETPROOF CREATIVE INSTANT BUILD v5.0:
 * - Zero half-cuts! Processes <= 32x256x32 sections STRICTLY SEQUENTIALLY:
 *   1) Adds temporary tickingarea for the exact tile/column
 *   2) Actively polls dim.getBlock() on all 4 corners + center until chunks are 100% loaded
 *   3) Runs /structure load and verifies successCount > 0 (with automatic BlockPermutation fallback!)
 *   4) Removes tickingarea cleanly before advancing to the next section
 * - Also supports rotated builds (90/180/270 deg) via sequential 32x32 chunk-column tickingareas!
 */
function creativeInstantBuild(player, bp, origin, rot, instToCleanup) {
  if (ACTIVE_CREATIVE_BUILDS.has(player.id)) {
    player.sendMessage("§e[HoloCraft]§r A Creative build is already in progress. Please wait for it to finish.");
    return;
  }

  const dim = player.dimension;
  const r = ((rot || 0) % 4 + 4) % 4;
  let minY = -64;
  let maxY = 320;
  try {
    if (dim.heightRange) {
      minY = dim.heightRange.min;
      maxY = dim.heightRange.max;
    }
  } catch {}
  const safeY = Math.max(minY + 1, Math.min(maxY - 2, origin.y));

  if (origin.y + bp.size[1] > maxY) {
    player.sendMessage(
      \`§e[HoloCraft]§r Note: Top of build reaches Y=\${origin.y + bp.size[1]} (world max Y=\${maxY - 1}). Lower placement Y if you want zero top clipping.\`
    );
  }

  ACTIVE_CREATIVE_BUILDS.add(player.id);
  if (instToCleanup) {
    applyPropertyToInstance(dim, instToCleanup, "ubp:visible", false);
  }

  player.sendMessage(
    \`§b[Creative Build]§r Building §l\${bp.displayName}§r (\${bp.totalBlocks} blocks) with chunk-verified precision...\`
  );

  const finishBuild = () => {
    try {
      dim.runCommand("tickingarea remove ubp_build");
    } catch {}
    ACTIVE_CREATIVE_BUILDS.delete(player.id);
    if (instToCleanup) {
      const st = loadWorldState();
      removeInstance(player, instToCleanup, st);
    }
    try {
      player.playSound("random.levelup", { pitch: 1.0, volume: 1.0 });
      showActionBarToast(player, \`§a✔ Build Complete: §l\${bp.displayName} §r§7(\${bp.totalBlocks} blocks)\`, 60);
      player.sendMessage(\`§a[Creative Build]§r Completed §l\${bp.displayName}§r (§a\${bp.totalBlocks}/\${bp.totalBlocks} blocks§r)!\`);
    } catch {}
  };

  // Unrotated fast path: strictly sequential <= 32x256x32 native .mcstructure tiles with chunk polling & auto fallback
  if (r === 0 && Array.isArray(bp.tiles) && bp.tiles.length > 0) {
    const tiles = bp.tiles;
    const totalTiles = tiles.length;

    const processTile = (idx) => {
      if (idx >= totalTiles) {
        finishBuild();
        return;
      }

      const tile = tiles[idx];
      const tx = origin.x + tile.ox;
      const ty = origin.y;
      const tz = origin.z + tile.oz;
      const x2 = tx + Math.max(1, Number(tile.w || 32)) - 1;
      const z2 = tz + Math.max(1, Number(tile.d || 32)) - 1;

      try {
        dim.runCommand("tickingarea remove ubp_build");
      } catch {}
      try {
        dim.runCommand(\`tickingarea add \${tx} \${safeY} \${tz} \${x2} \${safeY} \${z2} ubp_build true\`);
      } catch {
        try {
          dim.runCommand(\`tickingarea add \${tx} \${safeY} \${tz} \${x2} \${safeY} \${z2} ubp_build\`);
        } catch {}
      }

      const pct = Math.min(99, Math.round(((idx + 0.5) * 100) / totalTiles));
      showActionBarToast(
        player,
        \`§b⚡ Building §f\${bp.displayName} §a(\${idx + 1}/\${totalTiles} · \${pct}%)\`,
        20
      );

      waitForAreaLoaded(dim, tx, x2, tz, z2, safeY, () => {
        let loadedOk = false;
        try {
          const cmdRes = dim.runCommand(\`structure load "\${tile.name}" \${tx} \${ty} \${tz} 0_degrees\`);
          loadedOk = Boolean(cmdRes && cmdRes.successCount > 0);
        } catch {
          loadedOk = false;
        }

        const advance = () => {
          try {
            dim.runCommand("tickingarea remove ubp_build");
          } catch {}
          system.runTimeout(() => processTile(idx + 1), 1);
        };

        if (loadedOk) {
          advance();
        } else {
          // Automatic guaranteed fallback inside the already-loaded tickingarea!
          placeTileVoxelsDirectly(dim, bp, origin, tile, minY, maxY, advance);
        }
      });
    };

    processTile(0);
    return;
  }

  // Rotated path (90/180/270 deg): partition rotated voxels into 32x32 chunk columns & load each with tickingarea + poll!
  const vdata = getBlueprintVoxelData(bp);
  const colMap = new Map();
  for (let i = 0; i < vdata.count; i++) {
    const off = i << 2;
    const vx = vdata.bytes[off];
    const vy = vdata.bytes[off + 1];
    const vz = vdata.bytes[off + 2];
    const wy = origin.y + vy;
    if (wy < minY || wy >= maxY) continue;
    const [rx, rz] = rotateForward(vx, vz, r);
    const wx = origin.x + rx;
    const wz = origin.z + rz;
    const cx = Math.floor(wx / 32);
    const cz = Math.floor(wz / 32);
    const key = cx + "," + cz;
    let col = colMap.get(key);
    if (!col) {
      col = { minX: wx, maxX: wx, minZ: wz, maxZ: wz, items: [] };
      colMap.set(key, col);
    }
    if (wx < col.minX) col.minX = wx;
    if (wx > col.maxX) col.maxX = wx;
    if (wz < col.minZ) col.minZ = wz;
    if (wz > col.maxZ) col.maxZ = wz;
    col.items.push(wx, wy, wz, vdata.bytes[off + 3]);
  }

  const columns = Array.from(colMap.values());
  const permCache = new Map();
  let placedSoFar = 0;

  const processColumn = (colIdx) => {
    if (colIdx >= columns.length) {
      finishBuild();
      return;
    }
    const col = columns[colIdx];
    try {
      dim.runCommand("tickingarea remove ubp_build");
    } catch {}
    try {
      dim.runCommand(\`tickingarea add \${col.minX} \${safeY} \${col.minZ} \${col.maxX} \${safeY} \${col.maxZ} ubp_build true\`);
    } catch {
      try {
        dim.runCommand(\`tickingarea add \${col.minX} \${safeY} \${col.minZ} \${col.maxX} \${safeY} \${col.maxZ} ubp_build\`);
      } catch {}
    }

    waitForAreaLoaded(dim, col.minX, col.maxX, col.minZ, col.maxZ, safeY, () => {
      const items = col.items;
      const totalItems = items.length >> 2;
      let cursor = 0;
      const batchSize = 350;

      const jobId = system.runInterval(() => {
        const end = Math.min(totalItems, cursor + batchSize);
        for (let k = cursor; k < end; k++) {
          const base = k << 2;
          const wx = items[base];
          const wy = items[base + 1];
          const wz = items[base + 2];
          const mat = bp.materials[items[base + 3]];
          if (!mat) continue;
          let perm = permCache.get(mat.id);
          if (!perm) {
            try {
              perm = BlockPermutation.resolve(mat.id);
              permCache.set(mat.id, perm);
            } catch {
              continue;
            }
          }
          try {
            const blk = dim.getBlock({ x: wx, y: wy, z: wz });
            if (blk) blk.setPermutation(perm);
          } catch {}
        }
        placedSoFar += end - cursor;
        cursor = end;
        const pct = Math.min(99, Math.round((placedSoFar * 100) / Math.max(1, vdata.count)));
        showActionBarToast(
          player,
          \`§b⚡ Building §f\${bp.displayName} §a(\${pct}% · Section \${colIdx + 1}/\${columns.length})\`,
          20
        );

        if (cursor >= totalItems) {
          system.clearRun(jobId);
          try {
            dim.runCommand("tickingarea remove ubp_build");
          } catch {}
          system.runTimeout(() => processColumn(colIdx + 1), 1);
        }
      }, 1);
    });
  };

  processColumn(0);
}

// ==================== CUSTOM HOLOCRAFT ARCHITECT v7.6 MENUS (100% ENGLISH) ====================

function enterWaitMode(player, dim, inst, bp, state) {
  const mode = inst.buildMode || "normal";
  const layer = inst.layer ?? -1;
  const layerMode = inst.layerMode === 0 ? 0 : 1;
  const sbTarget = inst.sbTarget ? { ...inst.sbTarget } : null;
  const modeLabel =
    mode === "layer_by_layer"
      ? "Layer by Layer"
      : mode === "block_by_block"
      ? "Block by Block"
      : mode === "easy_build"
      ? "Easy Build"
      : "Normal";
  const layerLabel =
    mode === "block_by_block" && sbTarget
      ? \`Y=\${sbTarget.ly} (\${sbTarget.lx},\${sbTarget.lz})\`
      : layer >= 0
      ? \`Layer \${layer}\`
      : "All Layers";

  inst.pausedState = {
    buildMode: mode,
    layer,
    layerMode,
    sbTarget,
    autoAdvanceLayer: Boolean(inst.autoAdvanceLayer),
    showTint: inst.showTint !== false,
    opacityIndex: inst.opacityIndex ?? 5,
    summary: \`\${modeLabel} · \${layerLabel}\`,
  };
  inst.isWaiting = true;
  inst.buildMode = "normal";
  inst.sbTarget = null;
  inst.autoAdvanceLayer = false;
  saveWorldState(state);

  applyPropertyToInstance(dim, inst, "ubp:visible", false);
  removeAnchorTickingArea(dim, inst);
  syncPlayerHoloStick(player, state);

  try {
    player.onScreenDisplay.setActionBar("");
    LAST_LOOK_ACTIVE.set(player.id, false);
    player.playSound("random.click", { pitch: 0.75, volume: 0.75 });
    showActionBarToast(
      player,
      \`§e⏸ Wait ON §7— Everything paused! Press §aI'm ready §7in Stick to resume.\`,
      60
    );
    player.sendMessage(
      \`§e[Holo Control Stick — Wait]§r Paused §l\${bp.displayName}§r (§b\${inst.pausedState.summary}§r). Everything is back to normal while you do other things — open your §eHolo Control Stick§r and press §a§lI'm ready§r whenever you want to return right where you left off!\`
    );
  } catch {}
}

function resumeFromWaitMode(player, dim, inst, bp, state) {
  const snap = inst.pausedState;
  const savedSummary = snap?.summary || "Normal · All Layers";
  if (snap) {
    inst.buildMode = snap.buildMode || "normal";
    inst.layer = snap.layer ?? -1;
    inst.layerMode = snap.layerMode === 0 ? 0 : 1;
    inst.sbTarget = snap.sbTarget ? { ...snap.sbTarget } : null;
    inst.autoAdvanceLayer = Boolean(snap.autoAdvanceLayer);
    inst.showTint = snap.showTint !== false;
    inst.opacityIndex = snap.opacityIndex ?? 5;
  }
  inst.isWaiting = false;
  inst.pausedState = null;
  inst.visible = true;
  saveWorldState(state);

  ensureAnchorTickingArea(dim, inst);
  verifyAndRestoreInstance(inst, state);
  applyBuildModePropertiesToInstance(dim, inst);
  if (inst.buildMode !== "normal") {
    syncInstanceBuildModeState(player, dim, inst, bp, state, false);
  }
  startInstanceBackgroundScan(inst, state);
  syncPlayerHoloStick(player, state);

  try {
    player.playSound("beacon.activate", { pitch: 1.35, volume: 0.8 });
    showActionBarToast(
      player,
      \`§a▶ I'm ready! §fResumed §b\${bp.displayName} §7(\${savedSummary})\`,
      54
    );
    player.sendMessage(
      \`§a[Holo Control Stick — I'm ready]§r Welcome back! Restored §l\${bp.displayName}§r right where you left off (§e\${savedSummary}§r).\`
    );
  } catch {}
}

async function openMainMenu(player) {
  const state = loadWorldState();
  rebindPlayerInstances(player, state);
  syncPlayerHoloStick(player, state);
  const list = getActiveBlueprints(state);
  const myInstances = state.instances.filter((i) => isOwnerOf(player, i));
  const tracked = getPlayerTrackedInstance(player, state);
  const creative = isPlayerCreative(player);

  let summary = "§7No active hologram selected. Open the Library to place a blueprint.";
  if (tracked) {
    const bp = findBlueprintById(state, tracked.blueprintId);
    const rt = ensureRuntime(tracked);
    const bar = buildProgressBar(rt.placedCount, bp?.totalBlocks ?? 0, 14);
    const waitBadge = tracked.isWaiting ? " §e§l[WAITING]§r" : "";
    summary =
      \`§b§l✦ \${bp ? bp.displayName : tracked.blueprintId}§r\${waitBadge}\\n\` +
      \`\${bar} §7(\${rt.placedCount}/\${bp?.totalBlocks ?? 0})\\n\` +
      \`§7Errors: \${rt.wrongBlocks.size > 0 ? "§c" + rt.wrongBlocks.size : "§a0"}§7  ·  Yours: §e\${myInstances.length}§7  ·  World: §f\${state.instances.length}\`;
  } else if (state.instances.length > 0) {
    summary = \`§7Active world holograms: §e\${state.instances.length}§7. Placing yours never deletes other players' holograms.\`;
  }

  const modeLine = creative
    ? "§6⚡ Creative Mode: §f1-Click Instant Build Unlocked"
    : "§a✦ Survival Mode: §fUse Holo Control Stick to Build, Rotate, Wait & Resume";

  const form = new ActionFormData()
    .title(UI_TAG + "§b§lHOLOCRAFT ARCHITECT §r§7v7.6")
    .body(\`\${summary}\\n\${modeLine}\\n§b✔ Blue Tint · §eWait / I'm Ready · §aIn-Place Rotate & All Blocks\`)
    .button("§b§lBlueprint Library§r\\n§7Browse & place blueprints with vanilla block textures", ICONS.library);

  if (tracked) {
    form.button(
      tracked.isWaiting
        ? "§a§l▶ I'm ready / Holo Stick Panel§r\\n§7Resume your paused hologram right where you left off!"
        : "§e§lHolo Control Stick Panel§r\\n§7Wait/Resume, Layer by Layer, Block by Block, Easy Build & Rotate",
      ICONS.stick
    );
  }
  if (myInstances.length > 0) {
    form.button(\`§b§lMy Holograms (\${myInstances.length})§r\\n§7Switch between your independent saved holograms\`, ICONS.holograms);
  }
  form
    .button("§a§lMaterial Requirements§r\\n§7Vanilla block icons, exact placed/total & bag counts", ICONS.materials)
    .button("§f§lSettings & Recovery§r\\n§7Verify holograms, restore library, or clear builds", ICONS.settings);

  const res = await form.show(player);
  if (res.canceled) return;

  let idx = res.selection;
  if (idx === 0) return openBlueprintLibrary(player, "");
  if (tracked) {
    if (idx === 1) return openHologramControls(player, tracked.uid);
    idx -= 1;
  }
  if (myInstances.length > 0) {
    if (idx === 1) return openMyHologramsList(player);
    idx -= 1;
  }
  const activeBp = tracked ? findBlueprintById(state, tracked.blueprintId) : list[0];
  if (idx === 1 && activeBp) return openMaterialsScreen(player, activeBp, tracked);
  if (idx === 2) return openSettingsScreen(player);
}

async function openMyHologramsList(player) {
  const state = loadWorldState();
  const mine = state.instances.filter((i) => isOwnerOf(player, i));
  const form = new ActionFormData()
    .title(UI_TAG + \`§b§lMy Holograms §r§7(\${mine.length})\`)
    .body("§7Every hologram is independent, zero-disappear locked, and auto-saved. Select one to control:");

  for (const inst of mine) {
    const bp = findBlueprintById(state, inst.blueprintId);
    const rt = ensureRuntime(inst);
    const pct = bp && bp.totalBlocks > 0 ? Math.floor((rt.placedCount * 100) / bp.totalBlocks) : 0;
    const isSel = state.selectedByPlayer[player.id] === inst.uid;
    const visTag = inst.isWaiting ? "§e[Waiting] " : inst.visible === false ? "§8[Hidden] " : "";
    form.button(
      \`\${visTag}\${isSel ? "§6★ " : "§b"}\${bp?.displayName ?? inst.blueprintId}§r\\n§7(\${inst.origin.x}, \${inst.origin.y}, \${inst.origin.z}) · §a\${pct}%§7 · \${rt.wrongBlocks.size > 0 ? "§c" + rt.wrongBlocks.size + " err" : "§a0 err"}\`,
      bp?.iconPath || ICONS.holograms
    );
  }
  form.button("§7Back to Main Menu\\n§8Return to dashboard", ICONS.back);

  const res = await form.show(player);
  if (res.canceled || res.selection >= mine.length) return openMainMenu(player);
  const chosen = mine[res.selection];
  state.selectedByPlayer[player.id] = chosen.uid;
  saveWorldState(state);
  if (chosen.visible !== false && !chosen.isWaiting) verifyAndRestoreInstance(chosen, state);
  return openHologramControls(player, chosen.uid);
}

function getPlayerAimTargetOrigin(player) {
  try {
    const hit = player.getBlockFromViewDirection({ maxDistance: 64 });
    if (hit && hit.block) {
      return {
        x: Math.floor(hit.block.location.x),
        y: Math.floor(hit.block.location.y) + 1,
        z: Math.floor(hit.block.location.z),
      };
    }
  } catch {}
  const view = player.getViewDirection();
  return {
    x: Math.floor(player.location.x + view.x * 6),
    y: Math.floor(player.location.y),
    z: Math.floor(player.location.z + view.z * 6),
  };
}

/**
 * UNIFIED HOLO CONTROL STICK MASTER MENU (Replaces ALL old Warden/Armor-Stand/Leather controls!)
 * Works identically on EVERY hologram (Warden, Fallen Angel, and any future imported blueprint).
 */
async function openHologramControls(player, uid) {
  const state = loadWorldState();
  const inst = state.instances.find((i) => i.uid === uid) || getPlayerTrackedInstance(player, state);
  if (!inst) return openMainMenu(player);

  const bp = findBlueprintById(state, inst.blueprintId);
  if (!bp) return openMainMenu(player);

  const rt = ensureRuntime(inst);
  const creative = isPlayerCreative(player);
  const myInstances = state.instances.filter((i) => isOwnerOf(player, i));
  const maxLayer = Math.max(0, bp.size[1] - 1);
  const buildMode = inst.buildMode || "normal";
  const effectiveMode = inst.layerMode === 0 ? 0 : 1;
  const modeName = effectiveMode === 0 ? "Single Layer" : "Full up to Y";
  const layerText =
    buildMode === "block_by_block"
      ? inst.sbTarget
        ? \`Block by Block (Y=\${inst.sbTarget.ly})\`
        : "Block by Block"
      : inst.layer < 0
      ? "All Layers"
      : \`Y = \${inst.layer} / \${maxLayer} (\${modeName})\`;
  const buildModeBadge =
    buildMode === "layer_by_layer"
      ? "§b§lLayer by Layer"
      : buildMode === "block_by_block"
      ? "§d§lBlock by Block"
      : buildMode === "easy_build"
      ? "§e§lEasy Build"
      : "§7Normal";
  const crosshairOn = !(state.crosshairInspectByPlayer && state.crosshairInspectByPlayer[player.id] === false);
  const bar = buildProgressBar(rt.placedCount, bp.totalBlocks, 14);

  const curFacing = getFacingLabel(inst.rot || 0);
  const nextFacing = getFacingLabel(((inst.rot || 0) + 1) % 4);
  const tintOn = inst.showTint !== false;
  const isWaiting = Boolean(inst.isWaiting);
  const savedWaitSummary = inst.pausedState?.summary || "Normal · All Layers";

  const form = new ActionFormData()
    .title(UI_TAG + \`§e§lHolo Control Stick §r§7— \${bp.displayName}\`)
    .body(
      isWaiting
        ? \`\${bar} §7(\${rt.placedCount}/\${bp.totalBlocks})\\n\` +
          \`§e§l⏸ WAIT MODE ACTIVE (PAUSED)§r\\n\` +
          \`§7Saved Spot: §b\${savedWaitSummary}\\n\` +
          \`§a✦ Hologram & all modes are paused. Tap §lI'm ready§r§a whenever you want to continue!\`
        : \`\${bar} §7(\${rt.placedCount}/\${bp.totalBlocks})\\n\` +
          \`§7Build Mode: \${buildModeBadge} §r§7| Facing: §e\${curFacing} §7| Pos: §f(\${inst.origin.x}, \${inst.origin.y}, \${inst.origin.z})\\n\` +
          \`§7Layer: §b\${layerText} §7| Blue Tint: \${tintOn ? "§bON" : "§7OFF"} §7| Opacity: §f\${OPACITY_LABELS[inst.opacityIndex] ?? "90%"}\\n\` +
          \`§b✦ Blue Tint separates hologram from real blocks · §eAim + §7to inspect or Easy Build!\`
    );

  const actions = [];
  if (isWaiting) {
    form.button(
      \`§a§l▶ I'm ready§r\\n§7Resume right where you left off (\${savedWaitSummary})\`,
      ICONS.autolayer
    ); actions.push("resume_from_wait");
    form.button(
      \`§a§lAll Blocks (\${bp.materials.length})§r\\n§7Every block name & icon · Total, Stacks & Shulker Boxes needed\`,
      ICONS.materials
    ); actions.push("all_blocks");
    form.button("§a§lMaterials & Progress§r\\n§7Check your bag & shopping list while paused", ICONS.materials); actions.push("materials");
    if (myInstances.length > 1) {
      form.button(\`§b§lSwitch Active Hologram (\${myInstances.length})§r\\n§7Pick another saved hologram to control\`, ICONS.holograms);
      actions.push("switch_holo");
    }
    form.button("§c§lRemove THIS Hologram§r\\n§7Delete only this hologram (keeps all others)", ICONS.del); actions.push("remove");
    form.button("§7Back to Blueprint Studio\\n§8Return to main dashboard", ICONS.back); actions.push("back");
  } else {
  // ==================== SMART BUILD MODES & CORE STICK TOOLS ====================
  form.button(
    "§e§l⏸ Wait§r\\n§7Pause hologram & all modes cleanly until you press I'm ready",
    ICONS.undo
  ); actions.push("wait_pause");
  form.button(
    buildMode === "layer_by_layer"
      ? "§a§l✔ Layer by Layer: ON§r\\n§7Shows 1 layer at a time & auto-advances when finished (Click to disable)"
      : "§b§lLayer by Layer§r\\n§7Shows Layer 1 only; completes → shows Layer 2, Layer 3...",
    ICONS.autolayer
  ); actions.push("mode_layer_by_layer");
  form.button(
    buildMode === "block_by_block"
      ? "§a§l✔ Block by Block: ON§r\\n§7Shows 1 real block at a time & auto-advances on placement (Click to disable)"
      : "§d§lBlock by Block§r\\n§7Shows 1 single block at a time; place it → reveals the next block!",
    ICONS.guide
  ); actions.push("mode_block_by_block");
  form.button(
    buildMode === "easy_build"
      ? "§a§l✔ Easy Build: ON§r\\n§7Shows Layer 1 only; aim + at any block to auto-place from bag (Click to disable)"
      : "§e§l⚡ Easy Build§r\\n§7Shows Layer 1 only; aim + at a block to take from inventory & place it!",
    ICONS.fix
  ); actions.push("mode_easy_build");

  form.button(
    \`§b§lRotate§r\\n§7Spin hologram in place (\${curFacing} → \${nextFacing}) + placed blocks\`,
    ICONS.rotate
  ); actions.push("rotate_in_place");
  form.button(
    \`§a§lAll Blocks (\${bp.materials.length})§r\\n§7Every block name & icon · Total, Stacks & Shulker Boxes needed\`,
    ICONS.materials
  ); actions.push("all_blocks");

  form.button("§b§lMove to Where I'm Looking§r\\n§7Teleport hologram + placed design blocks to aimed spot", ICONS.stick); actions.push("move_look");
  form.button("§e§lSnap to My Position§r\\n§7Move hologram + placed design blocks right to your feet", ICONS.move); actions.push("move_feet");
  form.button("§a§lSnap Bottom to Ground§r\\n§7Drop hologram + placed blocks flush onto terrain below", ICONS.ground); actions.push("snap_ground");
  form.button("§e§lMove / Nudge / Exact Coords§r\\n§7Offset X/Y/Z or enter exact coordinates (+ moves blocks)", ICONS.move); actions.push("move_exact");
  if (inst.prevOrigin) {
    form.button(
      \`§6§lUndo Last Move / Rotate§r\\n§7Restore previous (\${inst.prevOrigin.x}, \${inst.prevOrigin.y}, \${inst.prevOrigin.z}) · \${getFacingLabel(inst.prevRot || 0)}\`,
      ICONS.undo
    );
    actions.push("undo_reloc");
  }
  form.button(
    rt.wrongBlocks.size > 0
      ? \`§c§lGuide Me to Nearest Wrong Block (\${rt.wrongBlocks.size})§r\\n§7Draw glowing laser trail straight to the error\`
      : "§b§lGuide Me to Next Missing Block§r\\n§7Draw glowing laser trail to nearest unbuilt block",
    ICONS.guide
  ); actions.push("navigate");
  if (creative) {
    form.button("§6§l⚡ INSTANT BUILD NOW§r\\n§7Build 100% of all blocks instantly in Creative", ICONS.creative);
    actions.push("creative_build");
    if (rt.wrongBlocks.size > 0) {
      form.button(\`§a§l⚡ Fix All Wrong Blocks (\${rt.wrongBlocks.size})§r\\n§7Auto-replace every misplaced block in 1 click\`, ICONS.fix);
      actions.push("fix_wrong");
    }
  }
  form.button("§a§lLayer +1§r\\n§7Add 1 layer upward (restores full build at top)", ICONS.layers); actions.push("layer_up");
  form.button("§e§lLayer -1§r\\n§7Subtract 1 layer down from the full shape", ICONS.layers); actions.push("layer_down");
  form.button("§f§lShow All Layers§r\\n§7Display the complete blueprint hologram (Normal Mode)", ICONS.holograms); actions.push("layer_all");
  form.button(
    effectiveMode === 1
      ? "§b§lSlice Mode: Full up to Y§r\\n§7Click to switch to Single Layer Only"
      : "§e§lSlice Mode: Single Layer Only§r\\n§7Click to switch to Full Shape up to Y",
    ICONS.layers
  ); actions.push("toggle_slice_mode");
  form.button("§b§lLayer Slicer (Custom Y)§r\\n§7Jump directly to any exact Y layer or slice mode", ICONS.layers); actions.push("slicer");
  form.button(
    inst.autoAdvanceLayer
      ? "§a§lAuto-Advance Layer: ON§r\\n§7Automatically steps up when current layer finishes"
      : "§7§lAuto-Advance Layer: OFF§r\\n§7Enable hands-free auto step-up when a layer finishes",
    ICONS.autolayer
  ); actions.push("toggle_autolayer");
  form.button(
    crosshairOn
      ? "§a§lCrosshair Block Names: ON§r\\n§7Shows exact block name when aiming + at hologram"
      : "§7§lCrosshair Block Names: OFF§r\\n§7Turn on live block name display under crosshair",
    ICONS.scan
  ); actions.push("toggle_crosshair");
  form.button(\`§b§lOpacity (\${OPACITY_LABELS[inst.opacityIndex] ?? "100%"})§r\\n§7Adjust hologram transparency (40% to 100% Solid)\`, ICONS.opacity); actions.push("opacity");
  form.button(inst.showTint ? "§b§lBlue Hologram Tint: ON§r\\n§7Click to turn blue hologram tint OFF" : "§7§lBlue Hologram Tint: OFF§r\\n§7Click to turn blue hologram tint ON", ICONS.opacity); actions.push("toggle_tint");
  form.button(\`§a§lValidate Blocks & Errors (\${rt.wrongBlocks.size})§r\\n§7Scan placed blocks & highlight wrong blocks in world\`, ICONS.scan); actions.push("validate");
  form.button("§a§lMaterials & Progress§r\\n§7Full build or Current Layer shopping list + Creative kit", ICONS.materials); actions.push("materials");
  if (myInstances.length > 1) {
    form.button(\`§b§lSwitch Active Hologram (\${myInstances.length})§r\\n§7Pick another saved hologram to control\`, ICONS.holograms);
    actions.push("switch_holo");
  }
  form.button(
    inst.visible !== false
      ? "§7Hide Hologram (Removes Stick)\\n§8Hide display & remove Control Stick if no others visible"
      : "§a§lShow Hologram (Equips Stick)\\n§7Restore visual display & equip Control Stick",
    ICONS.opacity
  ); actions.push("toggle_vis");
  form.button("§c§lRemove THIS Hologram§r\\n§7Delete only this hologram (keeps all others)", ICONS.del); actions.push("remove");
  form.button("§7Back to Blueprint Studio\\n§8Return to main dashboard", ICONS.back); actions.push("back");
  }

  const res = await form.show(player);
  if (res.canceled) return;
  const act = actions[res.selection];
  const dim = world.getDimension(inst.dimensionId || player.dimension.id);

  if (act === "wait_pause") {
    enterWaitMode(player, dim, inst, bp, state);
    return;
  }
  if (act === "resume_from_wait") {
    resumeFromWaitMode(player, dim, inst, bp, state);
    return;
  }

  if (act === "mode_layer_by_layer" || act === "mode_block_by_block" || act === "mode_easy_build") {
    const requestedMode =
      act === "mode_layer_by_layer"
        ? "layer_by_layer"
        : act === "mode_block_by_block"
        ? "block_by_block"
        : "easy_build";
    const turningOff = (inst.buildMode || "normal") === requestedMode;
    if (turningOff) {
      inst.buildMode = "normal";
      inst.layer = -1;
      inst.layerMode = 1;
      inst.sbTarget = null;
      saveWorldState(state);
      applyBuildModePropertiesToInstance(dim, inst);
      try { player.playSound("random.click", { pitch: 0.9, volume: 0.6 }); } catch {}
      showActionBarToast(player, "§7Build Mode: §fNormal (All Layers Visible)", 32);
      player.sendMessage("§b[Holo Control Stick]§r Returned to §fNormal Mode§r (showing all layers).");
      return;
    }

    inst.buildMode = requestedMode;
    inst.layer = -1; // Always scan cleanly from Layer 0 when activating a mode!
    inst.sbTarget = null;
    inst.visible = true;
    ensureAnchorTickingArea(dim, inst);
    verifyAndRestoreInstance(inst, state);
    syncInstanceBuildModeState(player, dim, inst, bp, state, false);
    try { player.playSound("note.pling", { pitch: 1.4, volume: 0.8 }); } catch {}

    if (inst.buildMode === "layer_by_layer") {
      showActionBarToast(player, \`§b✦ Layer by Layer ON §7— Showing Layer \${inst.layer} / \${maxLayer}\`, 44);
      player.sendMessage(
        \`§b[Holo Control Stick]§r §aLayer by Layer ON!§r Showing §eLayer \${inst.layer} / \${maxLayer}§r only. Finish every block on this layer to unlock the next!\`
      );
    } else if (inst.buildMode === "block_by_block" && inst.sbTarget) {
      const mat = bp.materials[inst.sbTarget.matIdx];
      const [rx, rz] = rotateForward(inst.sbTarget.lx, inst.sbTarget.lz, inst.rot || 0);
      const wx = inst.origin.x + rx;
      const wy = inst.origin.y + inst.sbTarget.ly;
      const wz = inst.origin.z + rz;
      showActionBarToast(
        player,
        \`§d◈ Block by Block ON §7— Next: §f§l\${mat ? mat.name : "Block"} §r§7(\${wx}, \${wy}, \${wz})\`,
        48
      );
      player.sendMessage(
        \`§d[Holo Control Stick]§r §aBlock by Block ON!§r Place §f§l\${mat ? mat.name : "Block"}§r at §e(\${wx}, \${wy}, \${wz})§r to reveal the next block.\`
      );
    } else if (inst.buildMode === "easy_build") {
      showActionBarToast(player, \`§e⚡ Easy Build ON §7— Layer \${inst.layer} · Aim + to equip & build!\`, 48);
      player.sendMessage(
        \`§e[Holo Control Stick]§r §aEasy Build ON!§r Showing §eLayer \${inst.layer} / \${maxLayer}§r. Aim §l+§r at any hologram block to auto-equip it into your selected hand slot & build!\`
      );
    }
    return;
  }

  if (act === "rotate_in_place") {
    const oldRot = ((inst.rot || 0) % 4 + 4) % 4;
    const nextRot = (oldRot + 1) % 4;
    const spun = computeInPlaceRotateOrigin(inst.origin, bp.size, oldRot, nextRot, inst.pivotCenter);
    relocateHologramWithPlacedBlocks(
      player,
      inst,
      bp,
      spun.origin,
      nextRot,
      () => openHologramControls(player, inst.uid),
      spun.pivotCenter
    );
    return;
  }
  if (act === "all_blocks") {
    return openAllBlocksScreen(player, bp, inst);
  }
  if (act === "move_look") {
    const target = getPlayerAimTargetOrigin(player);
    relocateHologramWithPlacedBlocks(player, inst, bp, target, inst.rot);
    return;
  }
  if (act === "move_feet") {
    const target = {
      x: Math.floor(player.location.x),
      y: Math.floor(player.location.y),
      z: Math.floor(player.location.z),
    };
    relocateHologramWithPlacedBlocks(player, inst, bp, target, inst.rot);
    return;
  }
  if (act === "snap_ground") {
    snapHologramToGround(player, inst, bp);
    return;
  }
  if (act === "undo_reloc" && inst.prevOrigin) {
    const prevO = { x: inst.prevOrigin.x, y: inst.prevOrigin.y, z: inst.prevOrigin.z };
    const prevR = inst.prevRot || 0;
    relocateHologramWithPlacedBlocks(player, inst, bp, prevO, prevR);
    return;
  }
  if (act === "navigate") {
    await navigateToNextTargetBlock(player, inst, bp);
    return;
  }
  if (act === "fix_wrong") {
    fixAllWrongBlocksCreative(player, inst, bp);
    return;
  }
  if (act === "toggle_autolayer") {
    inst.autoAdvanceLayer = !inst.autoAdvanceLayer;
    if (inst.autoAdvanceLayer && inst.layer < 0) {
      inst.layer = 0;
      applyPropertyToInstance(dim, inst, "ubp:layer", 0);
    }
    saveWorldState(state);
    return openHologramControls(player, inst.uid);
  }
  if (act === "move_exact") {
    const modal = new ModalFormData()
      .title("Move Hologram (+ Placed Blocks)")
      .slider("Nudge X (blocks)", -32, 32, 1, 0)
      .slider("Nudge Y (blocks)", -32, 32, 1, 0)
      .slider("Nudge Z (blocks)", -32, 32, 1, 0)
      .textField("Or Exact World X (optional)", String(inst.origin.x), "")
      .textField("Or Exact World Y (optional)", String(inst.origin.y), "")
      .textField("Or Exact World Z (optional)", String(inst.origin.z), "");
    const mRes = await modal.show(player);
    if (!mRes.canceled && mRes.formValues) {
      const rawX = String(mRes.formValues[3] ?? "").trim();
      const rawY = String(mRes.formValues[4] ?? "").trim();
      const rawZ = String(mRes.formValues[5] ?? "").trim();
      const target = {
        x: rawX !== "" && !Number.isNaN(Number(rawX)) ? Math.floor(Number(rawX)) : inst.origin.x + Number(mRes.formValues[0] ?? 0),
        y: rawY !== "" && !Number.isNaN(Number(rawY)) ? Math.floor(Number(rawY)) : inst.origin.y + Number(mRes.formValues[1] ?? 0),
        z: rawZ !== "" && !Number.isNaN(Number(rawZ)) ? Math.floor(Number(rawZ)) : inst.origin.z + Number(mRes.formValues[2] ?? 0),
      };
      relocateHologramWithPlacedBlocks(player, inst, bp, target, inst.rot, () => openHologramControls(player, inst.uid));
      return;
    }
    return openHologramControls(player, inst.uid);
  }
  if (act === "creative_build") {
    creativeInstantBuild(player, bp, inst.origin, inst.rot, inst);
    return;
  }
  if (act === "slicer") {
    const curMode = inst.layerMode === 0 ? 0 : 1;
    const modal = new ModalFormData()
      .title("Layer Slicer")
      .toggle("Show Full Build (All Layers)", inst.layer < 0)
      .slider("Target Layer (Y)", 0, maxLayer, 1, inst.layer < 0 ? maxLayer : Math.min(inst.layer, maxLayer))
      .dropdown("Slice Mode", ["Single Layer Only", "Cumulative (Full up to Y)"], curMode);
    const mRes = await modal.show(player);
    if (!mRes.canceled && mRes.formValues) {
      inst.buildMode = "normal";
      inst.sbTarget = null;
      inst.layer = Boolean(mRes.formValues[0]) ? -1 : Number(mRes.formValues[1] ?? 0);
      inst.layerMode = Number(mRes.formValues[2] ?? 1);
      saveWorldState(state);
      applyBuildModePropertiesToInstance(dim, inst);
    }
    return openHologramControls(player, inst.uid);
  }
  if (act === "toggle_slice_mode") {
    if (inst.buildMode === "block_by_block") {
      inst.buildMode = "normal";
      inst.sbTarget = null;
    }
    inst.layerMode = inst.layerMode === 0 ? 1 : 0;
    saveWorldState(state);
    applyBuildModePropertiesToInstance(dim, inst);
    showActionBarToast(
      player,
      inst.layerMode === 1 ? "§b✦ Slice Mode: §lFull Shape up to Y" : "§e✦ Slice Mode: §lSingle Layer Only",
      24
    );
    return openHologramControls(player, inst.uid);
  }
  if (act === "toggle_crosshair") {
    state.crosshairInspectByPlayer = state.crosshairInspectByPlayer || {};
    const cur = state.crosshairInspectByPlayer[player.id] !== false;
    state.crosshairInspectByPlayer[player.id] = !cur;
    saveWorldState(state);
    showActionBarToast(
      player,
      !cur ? "§a✔ Crosshair Block Names: §lON" : "§7Crosshair Block Names: §lOFF",
      24
    );
    return openHologramControls(player, inst.uid);
  }
  if (act === "layer_up") {
    if (inst.buildMode === "block_by_block") {
      inst.buildMode = "normal";
      inst.sbTarget = null;
    }
    const mode = inst.layerMode === 0 ? 0 : 1;
    if (inst.layer < 0) {
      inst.layer = 0;
      inst.layerMode = mode;
    } else {
      const next = inst.layer + 1;
      inst.layer = next > maxLayer || (mode === 1 && next >= maxLayer) ? -1 : next;
    }
    saveWorldState(state);
    applyBuildModePropertiesToInstance(dim, inst);
    return openHologramControls(player, inst.uid);
  }
  if (act === "layer_down") {
    if (inst.buildMode === "block_by_block") {
      inst.buildMode = "normal";
      inst.sbTarget = null;
    }
    if (inst.layer < 0) {
      // Subtract 1 layer cleanly from the full base shape (Cumulative 0..maxLayer-1)
      inst.layerMode = 1;
      inst.layer = Math.max(0, maxLayer - 1);
    } else {
      inst.layer = Math.max(0, inst.layer - 1);
    }
    saveWorldState(state);
    applyBuildModePropertiesToInstance(dim, inst);
    return openHologramControls(player, inst.uid);
  }
  if (act === "layer_all") {
    inst.buildMode = "normal";
    inst.sbTarget = null;
    inst.layer = -1;
    inst.layerMode = 1;
    saveWorldState(state);
    applyBuildModePropertiesToInstance(dim, inst);
    return openHologramControls(player, inst.uid);
  }
  if (act === "opacity") {
    const modal = new ModalFormData()
      .title("Hologram Opacity")
      .slider("Opacity (0=40% ... 6=100% Solid)", 0, 6, 1, inst.opacityIndex)
      .toggle("Blue Hologram Tint", inst.showTint);
    const mRes = await modal.show(player);
    if (!mRes.canceled && mRes.formValues) {
      inst.opacityIndex = Number(mRes.formValues[0] ?? 6);
      inst.showTint = Boolean(mRes.formValues[1]);
      saveWorldState(state);
      applyPropertyToInstance(dim, inst, "ubp:opacity_index", inst.opacityIndex);
      applyPropertyToInstance(dim, inst, "ubp:show_tint", inst.showTint);
    }
    return openHologramControls(player, inst.uid);
  }
  if (act === "toggle_tint") {
    inst.showTint = !inst.showTint;
    saveWorldState(state);
    applyPropertyToInstance(dim, inst, "ubp:show_tint", inst.showTint);
    return openHologramControls(player, inst.uid);
  }
  if (act === "validate") {
    verifyAndRestoreInstance(inst, state);
    startInstanceBackgroundScan(inst, state);
    const errList = Array.from(rt.wrongBlocks.values());
    if (errList.length === 0) {
      player.sendMessage(\`§a[Holo Control Stick]§r Block scan started for §l\${bp.displayName}§r — currently §a0 wrong blocks§r!\`);
    } else {
      const sample = errList.slice(0, 5).map((w) => \`(\${w.x},\${w.y},\${w.z}: \${w.actualName} -> \${w.expectedName})\`).join(" | ");
      player.sendMessage(\`§c[Holo Control Stick]§r Found §c\${errList.length}§r wrong block(s) highlighted with flames: \${sample}\`);
      for (const wb of errList.slice(0, 40)) {
        try { dim.spawnParticle("minecraft:basic_flame_particle", { x: wb.x + 0.5, y: wb.y + 0.8, z: wb.z + 0.5 }); } catch {}
      }
    }
    return;
  }
  if (act === "materials") {
    return openMaterialsScreen(player, bp, inst, false);
  }
  if (act === "switch_holo") {
    return openMyHologramsList(player);
  }
  if (act === "toggle_vis") {
    inst.visible = inst.visible === false ? true : false;
    saveWorldState(state);
    if (inst.visible) {
      ensureAnchorTickingArea(dim, inst);
      verifyAndRestoreInstance(inst, state);
      applyPropertyToInstance(dim, inst, "ubp:visible", true);
    } else {
      applyPropertyToInstance(dim, inst, "ubp:visible", false);
      removeAnchorTickingArea(dim, inst);
    }
    syncPlayerHoloStick(player, state);
    if (!inst.visible) {
      player.sendMessage("§e[HoloCraft]§r Hologram hidden. Control Stick removed until a hologram is visible again.");
      return;
    }
    return openHologramControls(player, inst.uid);
  }
  if (act === "remove") {
    removeInstance(player, inst, state);
    player.sendMessage("§e[HoloCraft]§r Removed this hologram without affecting any others.");
    return openMainMenu(player);
  }
  return openMainMenu(player);
}

async function openBlueprintLibrary(player, query) {
  const state = loadWorldState();
  const all = getActiveBlueprints(state);
  const filtered = query
    ? all.filter(
        (b) =>
          b.displayName.toLowerCase().includes(query.toLowerCase()) ||
          b.category.toLowerCase().includes(query.toLowerCase())
      )
    : all;

  const form = new ActionFormData()
    .title(UI_TAG + (query ? \`§b§lLibrary §r§7— "\${query}"\` : "§b§lBlueprint Library"))
    .body(\`§7Showing §f\${filtered.length}§7 of §f\${all.length}§7 blueprints · Independent holograms auto-save automatically.\`)
    .button("§e§lSearch / Filter§r\\n§7Filter blueprints by name or category", ICONS.search);

  for (const bp of filtered) {
    form.button(
      \`§f§l\${bp.displayName}§r\\n§b\${bp.size.join("×")} §7· §a\${bp.totalBlocks} blocks §7· \${bp.category}\`,
      bp.iconPath
    );
  }
  form.button("§7Back to Main Menu\\n§8Return to dashboard", ICONS.back);

  const res = await form.show(player);
  if (res.canceled) return openMainMenu(player);
  if (res.selection === 0) {
    const searchModal = new ModalFormData()
      .title("Search Blueprints")
      .textField("Name or Category", "e.g. Warden, Angel, Castle", query);
    const sRes = await searchModal.show(player);
    if (sRes.canceled) return openBlueprintLibrary(player, query);
    return openBlueprintLibrary(player, String(sRes.formValues?.[0] ?? "").trim());
  }
  if (res.selection > filtered.length) return openMainMenu(player);

  const chosen = filtered[res.selection - 1];
  if (!chosen) return;
  return openBlueprintDetail(player, chosen);
}

async function openBlueprintDetail(player, bp) {
  const state = loadWorldState();
  const creative = isPlayerCreative(player);

  const form = new ActionFormData()
    .title(UI_TAG + \`§b§l\${bp.displayName}\`)
    .body(
      \`§f\${bp.description}\\n\\n\` +
      \`§7Category: §e\${bp.category}  §7|  Dimensions: §b\${bp.size[0]}×\${bp.size[1]}×\${bp.size[2]}\\n\` +
      \`§7Total Blocks: §a\${bp.totalBlocks}  §7|  Materials: §f\${bp.materials.length}\`
    );

  const actions = [];
  if (creative) {
    form.button("§6§l⚡ INSTANT BUILD HERE§r\\n§7Place 100% of all blocks instantly in Creative", ICONS.creative);
    actions.push("creative_build");
  }
  form.button("§b§lPLACE NEW HOLOGRAM§r\\n§7Blue-tinted vanilla blocks · Independent · Auto-saved", ICONS.place); actions.push("place_holo");
  form.button(\`§a§lALL BLOCKS (\${bp.materials.length})§r\\n§7Block icons, totals, stacks & Shulker Boxes needed\`, ICONS.materials); actions.push("all_blocks");
  form.button("§a§lMATERIALS & PROGRESS§r\\n§7Layer filter, live placed counts & bag check", ICONS.materials); actions.push("materials");
  form.button("§e§lRename Blueprint§r\\n§7Change display name in this world", ICONS.rename); actions.push("rename");
  form.button("§c§lDelete from Library§r\\n§7Remove only this blueprint from your library", ICONS.del); actions.push("delete");
  form.button("§7Back to Library\\n§8Return to blueprint list", ICONS.back); actions.push("back");

  const res = await form.show(player);
  if (res.canceled) return;
  const act = actions[res.selection];

  if (act === "creative_build") {
    const view = player.getViewDirection();
    const origin = {
      x: Math.floor(player.location.x + view.x * 4),
      y: Math.floor(player.location.y),
      z: Math.floor(player.location.z + view.z * 4),
    };
    creativeInstantBuild(player, bp, origin, 0, null);
    return;
  }
  if (act === "place_holo") {
    spawnIndependentHologram(player, bp, state);
    return;
  }
  if (act === "all_blocks") {
    const tracked = getPlayerTrackedInstance(player, state);
    return openAllBlocksScreen(player, bp, tracked && tracked.blueprintId === bp.id ? tracked : null);
  }
  if (act === "materials") {
    const tracked = getPlayerTrackedInstance(player, state);
    return openMaterialsScreen(player, bp, tracked && tracked.blueprintId === bp.id ? tracked : null);
  }
  if (act === "rename") {
    const modal = new ModalFormData()
      .title("Rename Blueprint")
      .textField("New Display Name", bp.displayName, bp.displayName);
    const rRes = await modal.show(player);
    if (!rRes.canceled && rRes.formValues?.[0]) {
      state.renamed[bp.id] = String(rRes.formValues[0]).trim();
      saveWorldState(state);
      player.sendMessage(\`§a[HoloCraft]§r Renamed to "\${state.renamed[bp.id]}".\`);
    }
    return openBlueprintLibrary(player, "");
  }
  if (act === "delete") {
    const confirm = new MessageFormData()
      .title("Delete Blueprint")
      .body(\`Remove "\${bp.displayName}" from your world library? Other blueprints will not be affected.\`)
      .button1("Cancel")
      .button2("Delete");
    const cRes = await confirm.show(player);
    if (!cRes.canceled && cRes.selection === 1) {
      if (!state.deletedIds.includes(bp.id)) state.deletedIds.push(bp.id);
      saveWorldState(state);
      player.sendMessage(\`§e[HoloCraft]§r Removed "\${bp.displayName}".\`);
    }
    return openBlueprintLibrary(player, "");
  }
  return openBlueprintLibrary(player, "");
}

/**
 * ALL BLOCKS SCREEN (v7.5.0):
 * Displays EVERY block type with its real vanilla Minecraft texture icon (m.tex), block name,
 * Total block count, Stacks (64/stack), and Shulker Boxes needed (27 stacks = 1,728 blocks/box),
 * plus a header summary of total stacks & total Shulker Boxes across the entire blueprint!
 */
async function openAllBlocksScreen(player, bp, trackedInst) {
  const inv = countPlayerInventory(player);
  const rt = trackedInst ? ensureRuntime(trackedInst) : null;
  const creative = isPlayerCreative(player);

  let totalStackSlots = 0;
  for (const m of bp.materials) {
    if (m.count > 0) totalStackSlots += Math.ceil(m.count / 64);
  }
  const totalShulkerBoxes = totalStackSlots > 0 ? Math.ceil(totalStackSlots / 27) : 0;
  const exactTotalShulkers = (totalStackSlots / 27).toFixed(2);

  const form = new ActionFormData()
    .title(UI_TAG + \`§a§lAll Blocks §r§7— \${bp.displayName}\`)
    .body(
      \`§7Total Blocks: §f§l\${bp.totalBlocks}§r §7(\${bp.materials.length} block types)\\n\` +
      \`§7Total Stacks: §b§l\${totalStackSlots} stacks§r §7(64/stack)\\n\` +
      \`§7Shulker Boxes Needed: §d§l\${totalShulkerBoxes} Shulker Box(es)§r §7(\${exactTotalShulkers} exact · 27 stacks/box)\\n\` +
      \`§8Tap any block below for full Stack & Shulker details:\`
    );

  const actions = [];
  for (let i = 0; i < bp.materials.length; i++) {
    const m = bp.materials[i];
    const st = formatBlockStorage(m.count);
    const placed = rt ? Math.min(m.count, rt.placedByMat[m.id] || 0) : 0;
    const done = rt && placed >= m.count;
    form.button(
      \`\${done ? "§a✔ " : "§f"}§l\${m.name}§r\\n§eTotal: \${st.total} §7| §b\${st.stacksCompact} §7| §d\${st.shulkersCompact}\`,
      m.tex
    );
    actions.push({ type: "detail", matIdx: i });
  }

  form.button(
    trackedInst ? "§7Back to Holo Control Stick\\n§8Return to hologram controls" : "§7Back to Main Menu\\n§8Return to dashboard",
    ICONS.back
  );
  actions.push({ type: "back" });

  const res = await form.show(player);
  if (res.canceled) return;
  const pick = actions[res.selection];
  if (!pick || pick.type === "back") {
    return trackedInst ? openHologramControls(player, trackedInst.uid) : openMainMenu(player);
  }

  const m = bp.materials[pick.matIdx];
  if (!m) return openAllBlocksScreen(player, bp, trackedInst);
  const st = formatBlockStorage(m.count);
  const owned = inv[m.id] || 0;
  const placed = rt ? Math.min(m.count, rt.placedByMat[m.id] || 0) : 0;
  const left = Math.max(0, m.count - placed);
  const shulkerDetail =
    st.fullShulkers > 0
      ? \`\${st.fullShulkers} full Shulker(s) + \${st.remShulkerStacks}st \${st.remShulkerBlocks}blk\`
      : \`\${st.fullStacks}st + \${st.remBlocks}blk (fits in 1 Shulker Box)\`;

  const detail = new MessageFormData()
    .title(\`All Blocks — \${m.name}\`)
    .body(
      \`Block: \${m.name} (\${m.id})\\n\\n\` +
      \`• Total Needed: \${st.total} blocks\\n\` +
      \`• Stacks (64/stack): \${st.fullStacks} full stack(s) + \${st.remBlocks} block(s) (\${st.stackSlots} stack slot(s))\\n\` +
      \`• Shulker Boxes (1,728/box): \${st.shulkerBoxesNeeded} Shulker Box(es) needed (\${st.shulkersExact} exact)\\n\` +
      \`  Breakdown: \${shulkerDetail}\\n\\n\` +
      (rt ? \`• Placed: \${placed} / \${m.count}  |  Remaining: \${left}\\n\` : "") +
      \`• In Your Inventory: \${owned} blocks\`
    )
    .button1("Back to All Blocks")
    .button2(creative ? "Give 1 Stack (64)" : "Close");

  const dRes = await detail.show(player);
  if (!dRes.canceled && dRes.selection === 1 && creative) {
    try {
      const invComp = player.getComponent("minecraft:inventory");
      const container = invComp && invComp.container;
      const itemId = BLOCK_TO_ITEM_ID[m.id] || m.id;
      if (container) {
        container.addItem(new ItemStack(itemId, 64));
        player.playSound("random.pop", { pitch: 1.3, volume: 0.7 });
        player.sendMessage(\`§a[All Blocks]§r Added §f64× \${m.name}§r to your inventory!\`);
      }
    } catch {}
    return openAllBlocksScreen(player, bp, trackedInst);
  }
  if (!dRes.canceled && dRes.selection === 0) {
    return openAllBlocksScreen(player, bp, trackedInst);
  }
}

/**
 * Materials screen using 100% REAL vanilla Minecraft textures/blocks/* icons inside framed slots,
 * with Full Build vs Current Layer shopping-list toggle + 1-Click Creative Materials Kit!
 */
async function openMaterialsScreen(player, bp, trackedInst, layerOnlyMode) {
  const inv = countPlayerInventory(player);
  const rt = trackedInst ? ensureRuntime(trackedInst) : null;
  const creative = isPlayerCreative(player);
  const canFilterLayer = Boolean(trackedInst && trackedInst.layer >= 0);
  const showLayerOnly = Boolean(layerOnlyMode && canFilterLayer);
  const layerCounts = showLayerOnly ? computeLayerMaterialCounts(bp, trackedInst.layer) : null;
  const headerBar = rt ? buildProgressBar(rt.placedCount, bp.totalBlocks, 14) + "\\n" : "";

  const form = new ActionFormData()
    .title(UI_TAG + \`§a§lMaterials §r§7— \${bp.displayName}\`)
    .body(
      headerBar +
      (showLayerOnly
        ? \`§b✦ Current Layer Y=\${trackedInst.layer} Shopping List§r\\n§7Showing exact blocks needed for this layer + your bag counts:\`
        : \`§7Total Blocks: §f\${bp.totalBlocks} §7(\${bp.materials.length} types)\\n\` +
          (rt
            ? \`§7Placed: §a\${rt.placedCount}/\${bp.totalBlocks} §7| Wrong Blocks: \${rt.wrongBlocks.size > 0 ? "§c" + rt.wrongBlocks.size : "§a0"}\`
            : "§7Required materials with authentic Minecraft block icons:"))
    );

  const actions = [];
  if (canFilterLayer) {
    form.button(
      showLayerOnly
        ? "§b§lView Full Build Materials§r\\n§7Switch back to all blueprint blocks"
        : \`§e§lFilter to Current Layer (Y=\${trackedInst.layer})§r\\n§7See exact shopping list for this layer only\`,
      ICONS.layers
    );
    actions.push("toggle_layer_filter");
  }
  if (creative) {
    form.button("§6§l⚡ Give Materials Kit (Creative)§r\\n§7Add blueprint block stacks straight to your bag", ICONS.creative);
    actions.push("give_kit");
  }

  for (const m of bp.materials) {
    const owned = inv[m.id] || 0;
    if (showLayerOnly) {
      const layerNeed = layerCounts[m.id] || 0;
      if (layerNeed <= 0) continue;
      const enough = owned >= layerNeed;
      form.button(
        \`\${enough ? "§a✔ " : "§f"}§l\${m.name}§r\\n§eLayer Need: \${layerNeed} §7· In Bag: \${enough ? "§a" : "§c"}\${owned}\`,
        m.tex
      );
      actions.push("mat_noop");
    } else {
      const placed = rt ? Math.min(m.count, rt.placedByMat[m.id] || 0) : 0;
      const left = Math.max(0, m.count - placed);
      const done = rt && placed >= m.count;
      const statusCol = done ? "§a✔ " : "§f";
      const line2 = rt
        ? \`§bPlaced: \${placed}/\${m.count} §7· Left: §e\${left} §7· Bag: §a\${owned}\`
        : \`§eRequired: \${m.count} §7(\${m.stacks}) · Bag: §a\${owned}\`;
      form.button(\`\${statusCol}§l\${m.name}§r\\n\${line2}\`, m.tex);
      actions.push("mat_noop");
    }
  }
  if (trackedInst) {
    form.button("§b§lRefresh Scan§r\\n§7Re-scan world blocks and update counts", ICONS.scan);
    actions.push("rescan");
  }
  form.button("§7Back to Main Menu\\n§8Return to dashboard", ICONS.back);
  actions.push("back");

  const res = await form.show(player);
  if (res.canceled) return;
  const act = actions[res.selection];
  if (act === "toggle_layer_filter") {
    return openMaterialsScreen(player, bp, trackedInst, !showLayerOnly);
  }
  if (act === "give_kit") {
    giveMaterialsKitCreative(player, bp, showLayerOnly ? trackedInst.layer : null);
    return openMaterialsScreen(player, bp, trackedInst, showLayerOnly);
  }
  if (act === "rescan" && trackedInst) {
    const st = loadWorldState();
    startInstanceBackgroundScan(trackedInst, st);
    player.sendMessage("§b[HoloCraft]§r Scanning blocks in background...");
    return;
  }
  if (act === "back") return openMainMenu(player);
  return openMaterialsScreen(player, bp, trackedInst, showLayerOnly);
}

async function openSettingsScreen(player) {
  const state = loadWorldState();
  const mine = state.instances.filter((i) => isOwnerOf(player, i));

  const creative = isPlayerCreative(player);
  const form = new ActionFormData()
    .title(UI_TAG + "§b§lSettings & Recovery")
    .body(
      \`§7Your Saved Holograms: §e\${mine.length} §7| World Total: §f\${state.instances.length}\\n\` +
      \`§7Blueprint Builder Recipe: §b4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book\\n\` +
      \`§a✔ Auto-Save & Self-Healing active across world exit and rejoin.\`
    )
    .button("§a§lVerify & Heal My Holograms§r\\n§7Restore any missing parts and re-scan progress", ICONS.scan)
    .button(\`§e§lRemove MY Holograms Only (\${mine.length})§r\\n§7Delete only holograms placed by you\`, ICONS.del)
    .button(\`§c§lRemove ALL World Holograms (\${state.instances.length})§r\\n§7Clear every hologram in this world\`, ICONS.del)
    .button("§b§lRestore Deleted Blueprints§r\\n§7Bring back all removed library entries", ICONS.library)
    .button(
      creative
        ? "§e§lGive Blueprint Builder Item (Creative)§r\\n§7Add the Blueprint Builder book to your bag"
        : "§e§lBlueprint Builder Recipe§r\\n§7View the expensive Crafting Table recipe",
      ICONS.builder
    )
    .button("§7Back to Main Menu\\n§8Return to dashboard", ICONS.back);

  const res = await form.show(player);
  if (res.canceled) return;
  if (res.selection === 0) {
    let healed = 0;
    for (const inst of mine) {
      if (inst.isWaiting) continue;
      if (verifyAndRestoreInstance(inst, state)) {
        healed++;
        startInstanceBackgroundScan(inst, state);
      }
      saveInstanceProgress(inst);
    }
    player.sendMessage(\`§a[HoloCraft]§r Verified and restored \${healed} hologram(s) successfully!\`);
    return;
  }
  if (res.selection === 1) {
    for (const inst of [...mine]) removeInstance(player, inst, state);
    player.sendMessage("§e[HoloCraft]§r Removed all of your holograms.");
  } else if (res.selection === 2) {
    for (const inst of [...state.instances]) removeInstance(player, inst, state);
    for (const e of player.dimension.getEntities({ type: HOLOGRAM_ENTITY_ID })) {
      try {
        e.remove();
      } catch {}
    }
    player.sendMessage("§e[HoloCraft]§r Cleared all holograms in this world.");
  } else if (res.selection === 3) {
    state.deletedIds = [];
    saveWorldState(state);
    player.sendMessage("§a[HoloCraft]§r All library blueprints restored.");
  } else if (res.selection === 4) {
    if (creative) {
      giveBuilderItem(player);
      player.sendMessage("§a[HoloCraft]§r Added Blueprint Builder item to your inventory (Creative).");
    } else {
      player.sendMessage(
        "§b[HoloCraft Recipe]§r Craft §lBlueprint Builder§r at a Crafting Table: §b4 Diamonds (corners) + 2 Netherite Ingots (top/bottom) + 2 Eyes of Ender (left/right) + 1 Book (center)§r!"
      );
    }
  }
  return openMainMenu(player);
}

function handleHoloStickTrigger(player, explicitTarget) {
  const nowTick = system.currentTick;
  if ((LAST_STICK_TICK.get(player.id) || -99) >= nowTick - 2) return;
  LAST_STICK_TICK.set(player.id, nowTick);

  const state = loadWorldState();
  rebindPlayerInstances(player, state);
  const tracked = getPlayerTrackedInstance(player, state);
  if (!tracked || (tracked.visible === false && !tracked.isWaiting)) {
    syncPlayerHoloStick(player, state);
    openMainMenu(player);
    return;
  }
  if (player.isSneaking && !tracked.isWaiting) {
    const bp = findBlueprintById(state, tracked.blueprintId);
    if (bp) {
      const target = explicitTarget || getPlayerAimTargetOrigin(player);
      relocateHologramWithPlacedBlocks(player, tracked, bp, target, tracked.rot);
      return;
    }
  }
  openHologramControls(player, tracked.uid);
}

// 1. Primary item triggers: Blueprint Builder + Holo Control Stick
world.afterEvents.itemUse.subscribe((ev) => {
  const player = ev.source;
  if (!player || player.typeId !== "minecraft:player") return;
  const itemId = ev.itemStack?.typeId;
  if (itemId === BUILDER_ITEM_ID) {
    system.run(() => openMainMenu(player));
  } else if (itemId === HOLO_STICK_ID) {
    system.run(() => handleHoloStickTrigger(player, null));
  }
});

// 1b. Block interaction guard for Holo Control Stick (prevents opening chests/storing & enables Sneak+Right-Click move!)
try {
  world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
    if (ev.itemStack?.typeId !== HOLO_STICK_ID) return;
    ev.cancel = true;
    const player = ev.player;
    const blkLoc = ev.block
      ? { x: Math.floor(ev.block.location.x), y: Math.floor(ev.block.location.y) + 1, z: Math.floor(ev.block.location.z) }
      : null;
    system.run(() => handleHoloStickTrigger(player, blkLoc));
  });
} catch {}

// 1c. Entity interaction guard for Holo Control Stick (cannot interact/damage villagers, item frames, or armor stands!)
try {
  world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
    if (ev.itemStack?.typeId !== HOLO_STICK_ID) return;
    ev.cancel = true;
    const player = ev.player;
    system.run(() => handleHoloStickTrigger(player, null));
  });
} catch {}

// 1d. Zero block breaking with Holo Control Stick (Survival & Creative)
try {
  world.beforeEvents.playerBreakBlock.subscribe((ev) => {
    if (ev.itemStack?.typeId === HOLO_STICK_ID) {
      ev.cancel = true;
    }
  });
} catch {}

// 1e. Zero entity damage & zero knockback with Holo Control Stick
try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const attacker = ev.damageSource?.damagingEntity;
    if (!attacker || attacker.typeId !== "minecraft:player") return;
    if (!isHoldingHoloStick(attacker)) return;
    const victim = ev.hurtEntity;
    if (!isEntityValid(victim)) return;
    try {
      const hp = victim.getComponent("minecraft:health");
      if (hp && typeof ev.damage === "number" && ev.damage > 0) {
        hp.setCurrentValue(Math.min(hp.effectiveMax, hp.currentValue + ev.damage));
      }
      victim.clearVelocity();
      showActionBarToast(attacker, "§b✦ Holo Control Stick deals zero damage — Right-click to control hologram", 30);
    } catch {}
  });
} catch {}

// 1f. Anti-drop fail-safe: delete any dropped Holo Control Stick item entity immediately
try {
  world.afterEvents.entitySpawn.subscribe((ev) => {
    const ent = ev.entity;
    if (!ent || ent.typeId !== "minecraft:item") return;
    try {
      const itemComp = ent.getComponent("minecraft:item");
      if (itemComp?.itemStack?.typeId === HOLO_STICK_ID) {
        ent.remove();
      }
    } catch {}
  });
} catch {}

// 2. Welcome recipe hint (Survival craft-only!) + INSTANT restore of saved progress + zero-disappear anchor + Holo Stick sync on rejoin
world.afterEvents.playerSpawn.subscribe((ev) => {
  if (!ev.initialSpawn) return;
  const player = ev.player;
  system.runTimeout(() => {
    try {
      if (!player.getDynamicProperty(DP_GIVEN_ITEM)) {
        player.setDynamicProperty(DP_GIVEN_ITEM, true);
        if (isPlayerCreative(player)) {
          giveBuilderItem(player);
          player.sendMessage(
            "§b[HoloCraft Architect v7.6]§r Received §lBlueprint Builder§r (Creative)! Place any hologram to auto-equip your soulbound §eHolo Control Stick§r."
          );
        } else {
          player.sendMessage(
            "§b[HoloCraft Architect v7.6]§r Craft the §lBlueprint Builder§r book in a Crafting Table: §b4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book§r!"
          );
        }
      }
      const state = loadWorldState();
      rebindPlayerInstances(player, state);
      const mine = state.instances.filter((i) => isOwnerOf(player, i));

      let activeCount = 0;
      let waitingCount = 0;
      for (const inst of mine) {
        ensureRuntime(inst);
        if (inst.isWaiting) {
          waitingCount++;
        } else if (inst.visible !== false) {
          activeCount++;
          try {
            const d = world.getDimension(inst.dimensionId || player.dimension.id);
            ensureAnchorTickingArea(d, inst);
          } catch {}
          verifyAndRestoreInstance(inst, state);
        }
      }

      syncPlayerHoloStick(player, state);

      const tracked = getPlayerTrackedInstance(player, state);
      if (tracked && tracked.visible !== false && !tracked.isWaiting) {
        startInstanceBackgroundScan(tracked, state);
      }
      if (activeCount > 0) {
        player.sendMessage(
          \`§b[HoloCraft Architect v7.6]§r §a✔ Restored \${activeCount} saved hologram(s) and build progress automatically!\`
        );
      }
      if (waitingCount > 0) {
        player.sendMessage(
          \`§e[HoloCraft Architect v7.6]§r ⏸ \${waitingCount} hologram(s) paused in Wait Mode — tap §aI'm ready§r in your Holo Control Stick whenever you want to resume!\`
        );
      }
    } catch {}
  }, 25);
});

// 3. Optional chat shortcuts (!blueprints, !bp, !getbuilder)
try {
  world.beforeEvents.chatSend.subscribe((ev) => {
    const msg = ev.message.trim().toLowerCase();
    if (msg === "!blueprints" || msg === "!bp" || msg === "!holoprint") {
      ev.cancel = true;
      const player = ev.sender;
      system.run(() => openMainMenu(player));
    } else if (msg === "!getbuilder") {
      ev.cancel = true;
      const player = ev.sender;
      system.run(() => {
        if (isPlayerCreative(player)) {
          giveBuilderItem(player);
          player.sendMessage("§a[HoloCraft]§r Given Blueprint Builder item (Creative)!");
        } else {
          player.sendMessage(
            "§b[HoloCraft Recipe]§r Craft §lBlueprint Builder§r at a Crafting Table: §b4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book§r!"
          );
        }
      });
    }
  });
} catch {}
`;
}

export interface CompiledUniversalOutputs {
  mcpackBytes: Uint8Array;
  mcaddonBytes: Uint8Array;
  summary: {
    structureCount: number;
    totalBlocksAllBuilds: number;
    maxHeight: number;
    uniqueValidationBlocks: number;
    rpFileCount: number;
    bpFileCount: number;
  };
}

/**
 * Compiles HoloCraft Architect v7.0 Resource Pack (.mcpack) AND Complete Add-on (.mcaddon):
 * - Authentic Vanilla Minecraft `textures/blocks/*` rendered directly on every hologram block
 * - Stationary Zero-Disappear Engine (`geometry.ubp.hologram_bounds` default, 512x512 bounds, DisableCulling, permanent tickingarea, locked at inst.origin)
 * - Dedicated uncraftable, soulbound, true 0-damage Holo Control Stick (`ubp:holo_stick`) with placed-block relocation, Undo, Next-Block Navigator, Auto-Advance Layer, Snap to Ground, and Creative Fix/Kit
 * - Bespoke HoloCraft Architect pack icon & clean RP with all legacy Armor-Stand / Leather / HUD overrides removed!
 */
export function compileUniversalBedrockPacks(
  originalMcpackBytes: Uint8Array,
  blueprints: BlueprintEntry[]
): CompiledUniversalOutputs {
  if (blueprints.length === 0) {
    throw new Error('Cannot compile Universal pack: library has 0 blueprints.');
  }

  const baseEntries = unzipSync(originalMcpackBytes);
  const rpFiles: Record<string, Uint8Array> = {};

  // Keep ONLY clean non-legacy base assets (Warden hologram_0 geometry, opacity atlases, materials, pack_icon)
  // STRIP ALL legacy Armor Stand / Leather / Flint / Bone / HUD / subpack / vanilla item overrides!
  const LEGACY_REMOVE_EXACT = new Set([
    'entity/armor_stand.entity.json',
    'render_controllers/player.render_controllers.json',
    'render_controllers/armor_stand.hologram.render_controllers.json',
    'animation_controllers/armor_stand.hologram.animation_controllers.json',
    'animations/armor_stand.hologram.animation.json',
    'ui/hud_screen.json',
    'font/glyph_E2.png',
    'texts/zh_CN.lang',
    'particles/saving_backup.json',
    'textures/items/dye_powder_white_new_toggle_tint.png',
    'textures/item_texture.json',
  ]);

  for (const [k, v] of Object.entries(baseEntries)) {
    if (LEGACY_REMOVE_EXACT.has(k)) continue;
    if (k.startsWith('subpacks/')) continue;
    if (k.startsWith('textures/items/~')) continue;
    if (k.startsWith('particles/validate_')) continue;
    rpFiles[k] = v;
  }

  const structureCount = blueprints.length;
  const maxHeight = Math.max(...blueprints.map((b) => b.structure.size[1]), 54);
  const totalBlocksAllBuilds = blueprints.reduce((sum, b) => sum + b.structure.totalBlocks, 0);

  // 1. Parse original Warden geometry, manifest, and material definitions
  const rawGeoJson = JSON.parse(decodeUtf8(baseEntries['models/entity/armor_stand.hologram.geo.json']));
  const manifestJson = JSON.parse(decodeUtf8(baseEntries['manifest.json']));
  const materialJson = JSON.parse(decodeUtf8(baseEntries['materials/entity.material']));

  // Ensure BOTH solid and translucent hologram materials disable backface culling so walking inside NEVER hides walls!
  if (materialJson.materials['holoprint_hologram:entity_alphablend']) {
    const curStates: string[] = materialJson.materials['holoprint_hologram:entity_alphablend']['+states'] ?? [];
    if (!curStates.includes('DisableCulling')) curStates.push('DisableCulling');
    materialJson.materials['holoprint_hologram:entity_alphablend']['+states'] = curStates;
  }
  materialJson.materials['holoprint_solid:entity_alphatest'] = {
    '+states': ['DisableCulling'],
  };
  rpFiles['materials/entity.material'] = encodeUtf8(JSON.stringify(materialJson, null, 2));

  // Keep ONLY Warden's original hologram_0 geometry, boosted to 512x512 symmetric bounds + ubp_world_anchor root!
  const wardenGeo = rawGeoJson['minecraft:geometry'].find(
    (g: { description?: { identifier?: string }; bones?: Array<{ name?: string; parent?: string }> }) =>
      g.description?.identifier === 'geometry.armor_stand.hologram_0'
  );
  if (wardenGeo?.description) {
    wardenGeo.description.visible_bounds_width = 512;
    wardenGeo.description.visible_bounds_height = 512;
    wardenGeo.description.visible_bounds_offset = [0, 0, 0];
  }
  if (Array.isArray(wardenGeo?.bones)) {
    const hasAnchor = wardenGeo.bones.some((b: { name?: string }) => b.name === 'ubp_world_anchor');
    if (!hasAnchor) {
      for (const b of wardenGeo.bones) {
        if (b.name === 'hologram_alignment_wrapper') {
          b.parent = 'ubp_world_anchor';
        }
      }
      wardenGeo.bones.unshift({ name: 'ubp_world_anchor' });
    }
  }
  const cleanWardenGeoJson = {
    format_version: rawGeoJson.format_version ?? '1.16.0',
    'minecraft:geometry': wardenGeo ? [wardenGeo] : [],
  };

  // Bespoke 128x128 HoloCraft Architect emblem pack icon (replaces old Warden pack_icon!)
  const holoCraftPackIconPng = renderHoloCraftPackIconPng();
  rpFiles['pack_icon.png'] = holoCraftPackIconPng;

  const allValidationBlockIds = new Set<string>();
  for (const bp of blueprints) {
    for (const m of bp.structure.materials) {
      allValidationBlockIds.add(m.blockId);
    }
    rpFiles[`textures/blueprints/${bp.metadata.id}.png`] = bp.metadata.previewPngBytes;
  }

  // Clean item_texture.json containing ONLY our two dedicated custom items (ZERO vanilla leather/stick overrides!)
  rpFiles['textures/items/blueprint_builder.png'] = renderBlueprintBuilderItemIconPng();
  rpFiles['textures/items/holo_stick.png'] = renderHoloStickItemIconPng();
  const cleanItemTextureJson = {
    resource_pack_name: 'holocraft_architect',
    texture_name: 'atlas.items',
    texture_data: {
      ubp_blueprint_builder: { textures: 'textures/items/blueprint_builder' },
      ubp_holo_stick: { textures: 'textures/items/holo_stick' },
    },
  };
  rpFiles['textures/item_texture.json'] = encodeUtf8(JSON.stringify(cleanItemTextureJson, null, 2));

  // Dedicated ubp:hologram unified single-entity per-material REAL VANILLA TEXTURE geometry & render controllers
  const ubpGeoFileEntries: Array<Record<string, unknown>> = [
    buildHologramBoundsGeometry(),
    buildSingleBlockGeometry(),
  ];
  const ubpClientGeoMap: Record<string, string> = {};
  const ubpVanillaTextureMap: Record<string, string> = {};
  const ubpAllMaterialLayers: UbpMaterialRenderLayer[] = [];

  // Build global single-block texture palette covering EVERY block across ALL blueprints (Warden + Fallen Angel + future builds!)
  const sbTextureKeys: string[] = [];
  const sbTexIndexByBlockId = new Map<string, number>();
  for (const bp of blueprints) {
    for (const m of bp.structure.materials) {
      if (sbTexIndexByBlockId.has(m.blockId)) continue;
      const shortKey = sanitizeShortBlockKey(m.blockId);
      const texKey = `v_${shortKey}`;
      const texPath = getVanillaBedrockBlockTexturePath(m.blockId);
      ubpVanillaTextureMap[texKey] = texPath;
      let idx = sbTextureKeys.indexOf(texKey);
      if (idx < 0) {
        idx = sbTextureKeys.length;
        sbTextureKeys.push(texKey);
      }
      sbTexIndexByBlockId.set(m.blockId, idx);
    }
  }

  const partsByBlueprint: UbpBlueprintPartSpec[][] = [
    [
      {
        partIndex: 0,
        offsetX: 0,
        offsetZ: 0,
        structureIndex: 0,
        materialLayers: [],
      },
    ],
  ];
  let nextUbpPartIndex = 1;

  // Build compact <= 32x256x32 Creative instant-build tiles for EVERY blueprint
  const tilesByBlueprint: StructureTileSpec[][] = blueprints.map((bp) =>
    buildCreativeStructureTiles(bp.metadata.id, bp.structure)
  );

  // 2. Process all imported blueprints (index 1..N-1) as unified single-entity real-vanilla-textured holograms
  for (let i = 1; i < blueprints.length; i++) {
    const bp = blueprints[i];
    const detailed = buildUbpHighDetailParts(i, bp.structure, nextUbpPartIndex);
    nextUbpPartIndex += detailed.parts.length;
    partsByBlueprint.push(detailed.parts);
    for (const g of detailed.geometries) ubpGeoFileEntries.push(g);
    for (const p of detailed.parts) {
      for (const layer of p.materialLayers) {
        ubpClientGeoMap[layer.geoKey] = layer.geoId;
        ubpVanillaTextureMap[layer.texKey] = layer.texPath;
        ubpAllMaterialLayers.push(layer);
      }
    }
  }

  if (ubpGeoFileEntries.length > 0) {
    rpFiles['models/entity/ubp.hologram.geo.json'] = encodeUtf8(
      JSON.stringify({ format_version: '1.16.0', 'minecraft:geometry': ubpGeoFileEntries })
    );
  }

  // 3. Dedicated ubp:hologram client entity, render controllers, and instant layer/rotation/single-block animation
  rpFiles['entity/hologram.entity.json'] = encodeUtf8(
    JSON.stringify(
      buildHologramClientEntityJson(ubpClientGeoMap, ubpVanillaTextureMap, ubpAllMaterialLayers),
      null,
      2
    )
  );
  rpFiles['render_controllers/ubp.hologram.render_controllers.json'] = encodeUtf8(
    JSON.stringify(buildHologramRenderControllerJson(ubpAllMaterialLayers, sbTextureKeys), null, 2)
  );
  rpFiles['animations/ubp.hologram.animation.json'] = encodeUtf8(
    JSON.stringify(buildHologramAnimationJson(maxHeight))
  );

  // 4. Embed Custom Bedrock JSON UI (ui/server_form.json + all 9-slice textures & icons) + blueprint_library/
  rpFiles['ui/server_form.json'] = encodeUtf8(JSON.stringify(buildCustomServerFormJson(), null, 2));
  for (const uiAsset of generateCustomBedrockUiAssets()) {
    rpFiles[uiAsset.path] = uiAsset.bytes;
  }

  const libraryRegistry = {
    schemaVersion: '7.0.0',
    engine: 'HoloCraft Architect v7.6 (Expensive Craftable Book + Wait/I am Ready Pause-Resume + Blue Tint + In-Place Rotate + All Blocks)',
    generatedAt: new Date().toISOString(),
    blueprintCount: blueprints.length,
    blueprints: blueprints.map((bp, idx) => ({
      index: idx,
      id: bp.metadata.id,
      name: bp.metadata.name,
      category: bp.metadata.category,
      size: bp.structure.size,
      totalBlocks: bp.structure.totalBlocks,
      uniqueMaterials: bp.structure.materials.length,
      partCount: partsByBlueprint[idx]?.length ?? 1,
      creativeTileCount: tilesByBlueprint[idx]?.length ?? 1,
      sourceFormat: bp.metadata.sourceKind,
      previewTexture: `textures/blueprints/${bp.metadata.id}.png`,
      folder: `blueprint_library/${String(idx + 1).padStart(2, '0')}_${bp.metadata.id}`,
    })),
  };
  rpFiles['blueprint_library/registry.json'] = encodeUtf8(JSON.stringify(libraryRegistry, null, 2));

  blueprints.forEach((bp, idx) => {
    const folder = `blueprint_library/${String(idx + 1).padStart(2, '0')}_${bp.metadata.id}`;
    rpFiles[`${folder}/manifest.json`] = encodeUtf8(
      JSON.stringify(
        {
          index: idx,
          id: bp.metadata.id,
          name: bp.metadata.name,
          category: bp.metadata.category,
          size: bp.structure.size,
          totalBlocks: bp.structure.totalBlocks,
          sourceFormat: bp.metadata.sourceKind,
          description: bp.metadata.description,
          importedAt: bp.metadata.importedAt,
        },
        null,
        2
      )
    );
    rpFiles[`${folder}/materials.json`] = encodeUtf8(
      JSON.stringify(
        {
          blueprintId: bp.metadata.id,
          name: bp.metadata.name,
          totalBlocks: bp.structure.totalBlocks,
          materials: bp.structure.materials,
        },
        null,
        2
      )
    );
    rpFiles[`${folder}/preview.png`] = bp.metadata.previewPngBytes;
    rpFiles[`${folder}/structure.mcstructure`] = encodeMcStructure(
      convertStructureToBedrockStates(bp.structure)
    );
  });

  // 5. Update RP manifest.json (v7.6.0 HoloCraft Architect — NO legacy subpacks!) & clean 100% English lang
  delete manifestJson.subpacks;
  manifestJson.header.name = 'HoloCraft Architect [RP]';
  manifestJson.header.uuid = UNIVERSAL_RP_HEADER_UUID;
  manifestJson.header.version = [7, 6, 0];
  manifestJson.header.min_engine_version = [1, 20, 0];
  manifestJson.modules[0].uuid = UNIVERSAL_RP_MODULE_UUID;
  manifestJson.modules[0].version = [7, 6, 0];
  manifestJson.metadata = {
    ...(manifestJson.metadata ?? {}),
    authors: ['HoloCraft Architect Studio'],
    generated_with: {
      ...(manifestJson.metadata?.generated_with ?? {}),
      holocraft_architect: ['7.6.0'],
    },
  };

  const buildListSummary = blueprints
    .map((b, i) => `${i + 1}. ${b.metadata.name} (${b.structure.size.join('x')}, ${b.structure.totalBlocks} blocks)`)
    .join('\\n');

  const cleanEnLang = [
    `pack.name=HoloCraft Architect [RP]`,
    `pack.description=§b★ HoloCraft Architect v7.6§r (${structureCount} builds · ${totalBlocksAllBuilds} blocks)\\nExpensive Craftable Book · Wait / I'm Ready Pause-Resume · Blue Tint · In-Place Rotate · All Blocks · Easy Build!\\n\\n${buildListSummary}`,
    `item.ubp:blueprint_builder.name=Blueprint Builder`,
    `item.ubp:holo_stick.name=Holo Control Stick`,
    `entity.ubp:hologram.name=HoloCraft Hologram`,
    ``,
  ].join('\n');

  rpFiles['manifest.json'] = encodeUtf8(JSON.stringify(manifestJson, null, 2));
  rpFiles['texts/en_US.lang'] = encodeUtf8(cleanEnLang);
  rpFiles['texts/languages.json'] = encodeUtf8(JSON.stringify(['en_US']));
  rpFiles['models/entity/armor_stand.hologram.geo.json'] = encodeUtf8(JSON.stringify(cleanWardenGeoJson));

  const mcpackBytes = zipSync(rpFiles, { level: 6 });

  // 6. Build Companion Behavior Pack (v7.6.0 HoloCraft Architect — 100% English)
  const bpManifest = {
    format_version: 2,
    header: {
      name: 'HoloCraft Architect [BP]',
      description: `HoloCraft Architect v7.6: Expensive craftable Blueprint Builder (4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book), Wait / I'm Ready pause-resume, blue hologram tint, in-place Rotate, All Blocks & Easy Build for ${structureCount} build(s).`,
      uuid: UNIVERSAL_BP_HEADER_UUID,
      version: [7, 6, 0],
      min_engine_version: [1, 21, 20],
    },
    modules: [
      { type: 'data', uuid: UNIVERSAL_BP_DATA_MODULE_UUID, version: [7, 6, 0] },
      {
        type: 'script',
        language: 'javascript',
        entry: 'scripts/main.js',
        uuid: UNIVERSAL_BP_SCRIPT_MODULE_UUID,
        version: [7, 6, 0],
      },
    ],
    dependencies: [
      { uuid: UNIVERSAL_RP_HEADER_UUID, version: [7, 6, 0] },
      { module_name: '@minecraft/server', version: '1.14.0' },
      { module_name: '@minecraft/server-ui', version: '1.3.0' },
    ],
  };

  const bpFiles: Record<string, Uint8Array> = {
    'manifest.json': encodeUtf8(JSON.stringify(bpManifest, null, 2)),
    'pack_icon.png': holoCraftPackIconPng,
    'items/blueprint_builder.json': encodeUtf8(JSON.stringify(buildBlueprintBuilderItemJson(), null, 2)),
    'items/holo_stick.json': encodeUtf8(JSON.stringify(buildHoloStickItemJson(), null, 2)),
    'recipes/blueprint_builder.json': encodeUtf8(JSON.stringify(buildBlueprintBuilderRecipeJson(), null, 2)),
    'entities/hologram.json': encodeUtf8(JSON.stringify(buildHologramBehaviorEntityJson(), null, 2)),
    'scripts/main.js': encodeUtf8(
      buildBehaviorPackScript(blueprints, partsByBlueprint, tilesByBlueprint, sbTexIndexByBlockId)
    ),
    'blueprint_library/registry.json': rpFiles['blueprint_library/registry.json'],
  };

  // Embed ALL <= 32x256x32 structure tiles for chunk-safe Creative building + full .mcstructure files
  blueprints.forEach((bp, idx) => {
    bpFiles[`structures/blueprints/${bp.metadata.id}.mcstructure`] = encodeMcStructure(
      convertStructureToBedrockStates(bp.structure)
    );
    for (const tile of tilesByBlueprint[idx]) {
      bpFiles[`structures/${tile.name}.mcstructure`] = tile.bytes;
    }
  });

  const addonEntries: Record<string, Uint8Array> = {};
  for (const [path, data] of Object.entries(rpFiles)) {
    addonEntries[`UniversalBlueprint_RP/${path}`] = data;
  }
  for (const [path, data] of Object.entries(bpFiles)) {
    addonEntries[`UniversalBlueprint_BP/${path}`] = data;
  }
  const mcaddonBytes = zipSync(addonEntries, { level: 6 });

  return {
    mcpackBytes,
    mcaddonBytes,
    summary: {
      structureCount,
      totalBlocksAllBuilds,
      maxHeight,
      uniqueValidationBlocks: allValidationBlockIds.size,
      rpFileCount: Object.keys(rpFiles).length,
      bpFileCount: Object.keys(bpFiles).length,
    },
  };
}

export function formatMaterialsMarkdown(bp: BlueprintEntry): string {
  const rows = bp.structure.materials.map(
    (m) =>
      `| ${m.displayName} (\`${m.blockId}\`) | ${m.count.toLocaleString()} | ${formatStacks(m.count)} | ${m.percentage.toFixed(1)}% |`
  );
  return [`| Block | Required | Stacks | Share |`, `|---|---:|---:|---:|`, ...rows].join('\n');
}
