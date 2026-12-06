import { zlibSync } from 'fflate';
import { ParsedStructure } from './nbtParser';
import { getBlockVisualSpec } from './blockCatalog';

// CRC32 table for standard PNG chunk encoding
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

/** Pure TypeScript RGBA buffer -> standard PNG encoder (works in Browser + Node.js) */
export function encodeRgbaToPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const compressed = zlibSync(raw, { level: 6 });

  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', compressed);
  const cIend = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(signature.length + cIhdr.length + cIdat.length + cIend.length);
  let off = 0;
  out.set(signature, off);
  off += signature.length;
  out.set(cIhdr, off);
  off += cIhdr.length;
  out.set(cIdat, off);
  off += cIdat.length;
  out.set(cIend, off);
  return out;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function pngBytesToDataUrl(pngBytes: Uint8Array): string {
  return `data:image/png;base64,${uint8ToBase64(pngBytes)}`;
}

/**
 * Renders a genuine shaded 3D isometric voxel preview PNG directly from a ParsedStructure.
 * Works identically in Node.js (CLI) and Browser (Web Studio) with zero native dependencies.
 */
export function renderStructurePreviewPng(
  structure: ParsedStructure,
  imgSize = 256
): Uint8Array {
  const rgba = new Uint8Array(imgSize * imgSize * 4);
  const [sx, sy, sz] = structure.size;

  // Clean obsidian-teal subtle studio gradient backdrop
  for (let y = 0; y < imgSize; y++) {
    const t = y / (imgSize - 1);
    for (let x = 0; x < imgSize; x++) {
      const dx = (x - imgSize * 0.5) / imgSize;
      const dy = (y - imgSize * 0.45) / imgSize;
      const radial = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 1.45);
      const idx = (y * imgSize + x) * 4;
      rgba[idx] = clampByte(11 + radial * 14 + t * 4);
      rgba[idx + 1] = clampByte(18 + radial * 24 + t * 5);
      rgba[idx + 2] = clampByte(26 + radial * 30 + t * 8);
      rgba[idx + 3] = 255;
    }
  }

  // Isometric projection bounds
  // Screen X = (x - z) * cos30, Screen Y = (x + z) * sin30 - y
  const cos30 = 0.8660254;
  const sin30 = 0.5;
  const minProjX = -sz * cos30;
  const maxProjX = sx * cos30;
  const minProjY = -sy - 1;
  const maxProjY = (sx + sz) * sin30 + 1;

  const spanX = Math.max(1, maxProjX - minProjX);
  const spanY = Math.max(1, maxProjY - minProjY);
  const pad = imgSize * 0.12;
  const scale = Math.min((imgSize - pad * 2) / spanX, (imgSize - pad * 2) / spanY);

  const originPx = imgSize * 0.5 - ((minProjX + maxProjX) * 0.5) * scale;
  const originPy = imgSize * 0.5 - ((minProjY + maxProjY) * 0.5) * scale;

  // Sort voxels painter's order (back to front: low x+z first, low y first)
  const sorted = [...structure.voxels].sort((a, b) => {
    const da = a.x + a.z;
    const db = b.x + b.z;
    if (da !== db) return da - db;
    if (a.y !== b.y) return a.y - b.y;
    return a.x - b.x;
  });

  // Pre-cache RGB colors per blockId
  const colorCache = new Map<string, [number, number, number]>();
  for (const m of structure.materials) {
    colorCache.set(m.blockId, hexToRgb(getBlockVisualSpec(m.blockId).baseColor));
  }

  const fillConvexQuad = (
    p0: [number, number],
    p1: [number, number],
    p2: [number, number],
    p3: [number, number],
    r: number,
    g: number,
    b: number
  ) => {
    const minX = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0], p3[0])));
    const maxX = Math.min(imgSize - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0], p3[0])));
    const minY = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1], p3[1])));
    const maxY = Math.min(imgSize - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1], p3[1])));

    const poly = [p0, p1, p2, p3];
    const rc = clampByte(r);
    const gc = clampByte(g);
    const bc = clampByte(b);

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        let inside = true;
        let sign = 0;
        for (let e = 0; e < 4; e++) {
          const a = poly[e];
          const bPt = poly[(e + 1) & 3];
          const cross = (bPt[0] - a[0]) * (cy - a[1]) - (bPt[1] - a[1]) * (cx - a[0]);
          if (Math.abs(cross) > 1e-4) {
            const s = cross > 0 ? 1 : -1;
            if (sign === 0) sign = s;
            else if (sign !== s) {
              inside = false;
              break;
            }
          }
        }
        if (inside) {
          const idx = (py * imgSize + px) * 4;
          rgba[idx] = rc;
          rgba[idx + 1] = gc;
          rgba[idx + 2] = bc;
          rgba[idx + 3] = 255;
        }
      }
    }
  };

  const proj = (x: number, y: number, z: number): [number, number] => [
    originPx + (x - z) * cos30 * scale,
    originPy + ((x + z) * sin30 - y) * scale,
  ];

  // Subtle floor base grid diamond under the build
  const f0 = proj(0, 0, 0);
  const f1 = proj(sx, 0, 0);
  const f2 = proj(sx, 0, sz);
  const f3 = proj(0, 0, sz);
  fillConvexQuad(f0, f1, f2, f3, 18, 30, 40);

  const voxelMap = structure.voxelIndexByCoord;

  for (const v of sorted) {
    // Skip completely occluded internal blocks for speed & crispness
    const hasTop = voxelMap.has(`${v.x},${v.y + 1},${v.z}`);
    const hasFrontX = voxelMap.has(`${v.x + 1},${v.y},${v.z}`);
    const hasFrontZ = voxelMap.has(`${v.x},${v.y},${v.z + 1}`);
    if (hasTop && hasFrontX && hasFrontZ) continue;

    const [br, bg, bb] = colorCache.get(v.blockId) ?? [140, 150, 160];
    // Height ambient occlusion cue
    const heightBoost = 0.88 + (v.y / Math.max(1, sy)) * 0.22;

    const p000 = proj(v.x, v.y, v.z);
    const p100 = proj(v.x + 1, v.y, v.z);
    const p101 = proj(v.x + 1, v.y, v.z + 1);
    const p001 = proj(v.x, v.y, v.z + 1);

    const p010 = proj(v.x, v.y + 1, v.z);
    const p110 = proj(v.x + 1, v.y + 1, v.z);
    const p111 = proj(v.x + 1, v.y + 1, v.z + 1);
    const p011 = proj(v.x, v.y + 1, v.z + 1);

    // Top face (brightest)
    if (!hasTop) {
      fillConvexQuad(p010, p110, p111, p011, br * 1.12 * heightBoost, bg * 1.12 * heightBoost, bb * 1.12 * heightBoost);
    }
    // Right (+X) face (medium warm)
    if (!hasFrontX) {
      fillConvexQuad(p100, p101, p111, p110, br * 0.9 * heightBoost, bg * 0.9 * heightBoost, bb * 0.9 * heightBoost);
    }
    // Left (+Z) face (cool shadow)
    if (!hasFrontZ) {
      fillConvexQuad(p001, p101, p111, p011, br * 0.72 * heightBoost, bg * 0.72 * heightBoost, bb * 0.72 * heightBoost);
    }

    // Avoid unused corner warning
    void p000;
  }

  return encodeRgbaToPng(imgSize, imgSize, rgba);
}

/** Deterministic fast integer hash in [0, 1) for authentic pixel-art stone speckle */
function pixelHash(seed: number, x: number, y: number): number {
  let h = (seed * 374761393 + x * 668265263 + y * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generates an authentic 16x16 Minecraft-style pixel-art RGB grid for a blockId
 * so every individual block in the Bedrock hologram looks crisp and immediately recognizable
 * (Smooth Stone, Polished Andesite, Polished Diorite, Polished Blackstone, Blackstone Bricks,
 * Cracked Stone Bricks, Basalt, Polished Basalt, Ochre Froglight, planks, bricks, logs, etc.).
 */
function paintMinecraftBlock16x16(blockId: string): Uint8Array {
  const rgb = new Uint8Array(16 * 16 * 3);
  const spec = getBlockVisualSpec(blockId);
  const [br, bg, bb] = hexToRgb(spec.baseColor);
  const [sr, sg, sb] = hexToRgb(spec.secondaryColor);
  const [ar, ag, ab] = hexToRgb(spec.accentColor);

  const short = (blockId.includes(':') ? blockId.split(':')[1] : blockId).toLowerCase();
  let seed = 17;
  for (let i = 0; i < short.length; i++) seed = (seed * 31 + short.charCodeAt(i)) | 0;

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const idx = (y * 16 + x) * 3;
    rgb[idx] = clampByte(r);
    rgb[idx + 1] = clampByte(g);
    rgb[idx + 2] = clampByte(b);
  };

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const n = pixelHash(seed, x, y);
      const isOuter = x === 0 || y === 0 || x === 15 || y === 15;
      const isInnerRim = x === 1 || y === 1 || x === 14 || y === 14;

      if (short === 'ochre_froglight' || short.includes('froglight') || short.includes('glowstone') || short.includes('sea_lantern')) {
        // Luminous glowing lamp block with warm frame & bright incandescent core
        const dist = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (isOuter) {
          setPx(x, y, sr * 0.92, sg * 0.9, sb * 0.85);
        } else if (dist > 5.2) {
          setPx(x, y, ar, ag, ab);
        } else if (dist > 2.8) {
          setPx(x, y, br, bg, bb);
        } else {
          setPx(x, y, Math.min(255, br + 16), Math.min(255, bg + 14), Math.min(255, bb + 18));
        }
      } else if (short.includes('brick')) {
        // Staggered 2-course Minecraft brick pattern (mortar + beveled faces + optional cracks)
        const isMortarH = y === 0 || y === 7 || y === 8 || y === 15;
        const isMortarV =
          (y < 8 && (x === 0 || x === 7 || x === 8 || x === 15)) ||
          (y >= 8 && (x === 3 || x === 4 || x === 11 || x === 12));
        const isHighlight =
          (y === 1 || y === 9) ||
          (y < 8 && (x === 1 || x === 9)) ||
          (y >= 8 && (x === 5 || x === 13));
        const isCrack =
          short.includes('cracked') &&
          ((y === 3 && x >= 3 && x <= 5) ||
            (y === 4 && x >= 5 && x <= 7) ||
            (y === 5 && x === 6) ||
            (y === 10 && x >= 9 && x <= 11) ||
            (y === 11 && x >= 7 && x <= 9) ||
            (y === 12 && x >= 6 && x <= 8) ||
            (y === 13 && x === 10));

        if (isCrack) {
          setPx(x, y, sr * 0.58, sg * 0.58, sb * 0.6);
        } else if (isMortarH || isMortarV) {
          setPx(x, y, sr * 0.72, sg * 0.72, sb * 0.74);
        } else if (isHighlight) {
          setPx(x, y, ar * 1.06, ag * 1.06, ab * 1.06);
        } else {
          const jitter = (n - 0.5) * 18;
          setPx(x, y, br + jitter, bg + jitter, bb + jitter);
        }
      } else if (short.includes('basalt') || short.includes('pillar') || short.includes('log')) {
        // Crisp vertical fluted / columnar volcanic streaks
        const colNoise = pixelHash(seed + 9, x, 0);
        const stripe = short.includes('polished')
          ? x % 4 === 0
            ? -18
            : x % 4 === 1
              ? 16
              : (n - 0.5) * 10
          : (colNoise - 0.5) * 34 + (n - 0.5) * 14;
        const rimDark = y === 0 || y === 15 ? -14 : 0;
        setPx(x, y, br + stripe + rimDark, bg + stripe + rimDark, bb + stripe + rimDark);
      } else if (short === 'smooth_stone') {
        // Authentic Minecraft Smooth Stone: clean bright stone with unmistakable 1px dark rim & light inner bevel
        if (x === 0 || y === 0) {
          setPx(x, y, ar * 1.06, ag * 1.06, ab * 1.06);
        } else if (x === 15 || y === 15) {
          setPx(x, y, sr * 0.8, sg * 0.8, sb * 0.82);
        } else if (isInnerRim) {
          setPx(x, y, br * 0.96, bg * 0.96, bb * 0.97);
        } else {
          const jitter = (n - 0.5) * 12;
          setPx(x, y, br + jitter, bg + jitter, bb + jitter);
        }
      } else if (short.includes('polished_')) {
        // Polished Andesite / Polished Diorite / Polished Blackstone: beveled polished border + mineral flecks
        if (x === 0 || y === 0) {
          setPx(x, y, ar * 1.08, ag * 1.08, ab * 1.08);
        } else if (x === 15 || y === 15) {
          setPx(x, y, sr * 0.72, sg * 0.72, sb * 0.74);
        } else if (isInnerRim) {
          setPx(x, y, (br + sr) * 0.5, (bg + sg) * 0.5, (bb + sb) * 0.5);
        } else {
          // Authentic mineral speckles (stronger on diorite, subtle on blackstone/andesite)
          const speckleStrength = short.includes('diorite') ? 38 : short.includes('andesite') ? 24 : 18;
          const fleck = n > 0.82 ? speckleStrength : n < 0.16 ? -speckleStrength : (n - 0.5) * 10;
          setPx(x, y, br + fleck, bg + fleck, bb + fleck);
        }
      } else if (short.includes('planks')) {
        // 4 horizontal wood planks with seams & grain
        const isSeam = y % 4 === 0 || (y < 4 && x === 12) || (y >= 4 && y < 8 && x === 5) || (y >= 8 && y < 12 && x === 10) || (y >= 12 && x === 3);
        const grain = (pixelHash(seed + 3, x >> 1, y) - 0.5) * 18;
        if (isSeam) {
          setPx(x, y, sr * 0.75, sg * 0.75, sb * 0.75);
        } else {
          setPx(x, y, br + grain, bg + grain, bb + grain);
        }
      } else {
        // General crisp Minecraft block with subtle edge definition + pixel noise
        const edge = isOuter ? -16 : (n - 0.5) * 20;
        setPx(x, y, br + edge, bg + edge, bb + edge);
      }
    }
  }

  return rgb;
}

/**
 * Generates a crisp nearest-neighbor HoloPrint block texture atlas PNG (256x256)
 * at a given opacity level (0.4 .. 1.0) using authentic 16x16 Minecraft pixel-art tiles.
 */
export function renderHoloTextureAtlasPng(
  blockIds: string[],
  opacity: number
): { png: Uint8Array; tileRects: Map<string, [number, number, number, number]> } {
  const atlasSize = 256;
  const gridDim = Math.max(2, Math.ceil(Math.sqrt(Math.max(1, blockIds.length))));
  const tilePx = Math.floor(atlasSize / gridDim);
  const rgba = new Uint8Array(atlasSize * atlasSize * 4);
  const alphaByte = clampByte(opacity * 255);
  const tileRects = new Map<string, [number, number, number, number]>();

  blockIds.forEach((blockId, idx) => {
    const col = idx % gridDim;
    const row = Math.floor(idx / gridDim);
    const x0 = col * tilePx;
    const y0 = row * tilePx;
    const blockRgb = paintMinecraftBlock16x16(blockId);

    for (let ty = 0; ty < tilePx; ty++) {
      const sy = Math.min(15, Math.floor((ty * 16) / tilePx));
      for (let tx = 0; tx < tilePx; tx++) {
        const sx = Math.min(15, Math.floor((tx * 16) / tilePx));
        const px = x0 + tx;
        const py = y0 + ty;
        if (px >= atlasSize || py >= atlasSize) continue;
        const srcIdx = (sy * 16 + sx) * 3;
        const pIdx = (py * atlasSize + px) * 4;
        rgba[pIdx] = blockRgb[srcIdx];
        rgba[pIdx + 1] = blockRgb[srcIdx + 1];
        rgba[pIdx + 2] = blockRgb[srcIdx + 2];
        rgba[pIdx + 3] = alphaByte;
      }
    }

    // Inset UVs by half a texel so linear/mipmap filtering never bleeds adjacent block tiles
    const u0 = (x0 + 0.5) / atlasSize;
    const u1 = (x0 + tilePx - 0.5) / atlasSize;
    const vTop = 1 - (y0 + 0.5) / atlasSize;
    const vBot = 1 - (y0 + tilePx - 0.5) / atlasSize;
    tileRects.set(blockId, [u0, vBot, u1, vTop]);
  });

  return {
    png: encodeRgbaToPng(atlasSize, atlasSize, rgba),
    tileRects,
  };
}

/**
 * Generates a crisp 16x16 Minecraft-style pixel-art PNG icon for the custom
 * `ubp:blueprint_builder` item (cyan architectural blueprint scroll with white grid & gold ribbon).
 */
export function renderBlueprintBuilderItemIconPng(): Uint8Array {
  const size = 16;
  const rgba = new Uint8Array(size * size * 4);

  // Palette map for crisp 16x16 pixel art
  const palette: Record<string, [number, number, number, number]> = {
    '.': [0, 0, 0, 0],
    'O': [10, 32, 52, 255],     // dark navy outline
    'B': [20, 88, 138, 255],    // blueprint deep cyan-blue
    'C': [38, 136, 186, 255],   // blueprint mid cyan
    'L': [92, 198, 232, 255],   // light cyan highlight
    'W': [232, 248, 255, 255],  // crisp white blueprint grid / cube lines
    'G': [242, 196, 68, 255],   // gold clasp / ribbon
    'D': [186, 132, 28, 255],   // dark gold shadow
    'R': [156, 224, 245, 255],  // rolled edge highlight
  };

  const art = [
    '....OOOOOOOOO...',
    '...ORRRRRRRRRO..',
    '..ORCCCCCCCCRRO.',
    '..OOCCCCCCCCBOO.',
    '..OOBBWWWWWBBBO.',
    '..OOBBWCCCWBBBO.',
    '..OOBBWCWCWBBBO.',
    '..OOGGGGGGGGGGO.',
    '..OODDDDDDDDDDO.',
    '..OOBBWCCCWBBBO.',
    '..OOBBWWWWWBBBO.',
    '..OOBBCCCCBBBBO.',
    '..OOBBBBBBBBBBO.',
    '.ORRRRRRRRRRRO..',
    '.OOOOOOOOOOOO...',
    '................',
  ];

  for (let y = 0; y < size; y++) {
    const row = art[y];
    for (let x = 0; x < size; x++) {
      const col = palette[row[x]] ?? palette['.'];
      const idx = (y * size + x) * 4;
      rgba[idx] = col[0];
      rgba[idx + 1] = col[1];
      rgba[idx + 2] = col[2];
      rgba[idx + 3] = col[3];
    }
  }

  return encodeRgbaToPng(size, size, rgba);
}

/**
 * Generates a crisp 16x16 Minecraft-style glowing cyan-crystal & gold Holo Control Stick icon
 * for `textures/items/holo_stick.png` (soulbound hologram relocation/rotation wand).
 */
export function renderHoloStickItemIconPng(): Uint8Array {
  const size = 16;
  const rgba = new Uint8Array(size * size * 4);
  const palette: Record<string, [number, number, number, number]> = {
    '.': [0, 0, 0, 0],
    'O': [10, 18, 28, 255],      // deep obsidian outline
    'W': [236, 252, 255, 255],   // star-white crystal core
    'C': [52, 232, 224, 255],    // electric cyan holo energy
    'T': [22, 162, 178, 255],    // mid teal facet
    'G': [248, 206, 76, 255],    // bright gold collar
    'A': [188, 134, 28, 255],    // shaded amber gold
    'M': [52, 74, 98, 255],      // dark steel shaft highlight
    'D': [28, 42, 60, 255],      // deep obsidian shaft
  };

  const art = [
    '...........OO...',
    '..........OCCO..',
    '.........OCWWCO.',
    '....C....OCWWCO.',
    '.........OTCCGO.',
    '........OGGGAAO.',
    '.......OAGGMO...',
    '......OAMDMOO..C',
    '.....OAMDMOO....',
    '....OAMDMOO.....',
    '...OAMDMOO......',
    '..OGGDMOO.......',
    '.OAGGMOO........',
    '.OAAOO..........',
    '..OO............',
    '................',
  ];

  for (let y = 0; y < size; y++) {
    const row = art[y];
    for (let x = 0; x < size; x++) {
      const col = palette[row[x]] ?? palette['.'];
      const idx = (y * size + x) * 4;
      rgba[idx] = col[0];
      rgba[idx + 1] = col[1];
      rgba[idx + 2] = col[2];
      rgba[idx + 3] = col[3];
    }
  }

  return encodeRgbaToPng(size, size, rgba);
}

/**
 * Generates Minecraft Bedrock `font/glyph_E3.png` (256x256 = 16x16 grid of 16x16 RGBA block icons)
 * mapped to Unicode Private Use Area characters U+E300..U+E3FF.
 * Every block icon renders as a crisp framed 16x16 authentic Minecraft block tile so the
 * right-side per-player HUD displays sharp full-color block icons directly beside live counts.
 */
export function renderBlockGlyphSheetPng(blockIds: string[]): {
  png: Uint8Array;
  glyphByBlockId: Map<string, string>;
} {
  const sheetSize = 256; // 16 columns x 16 rows of 16x16 glyphs
  const rgba = new Uint8Array(sheetSize * sheetSize * 4);
  const glyphByBlockId = new Map<string, string>();
  const uniqueIds = Array.from(new Set(blockIds)).slice(0, 255);

  uniqueIds.forEach((blockId, idx) => {
    const col = idx % 16;
    const row = Math.floor(idx / 16);
    const gx = col * 16;
    const gy = row * 16;
    const blockRgb = paintMinecraftBlock16x16(blockId);

    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dst = ((gy + y) * sheetSize + (gx + x)) * 4;
        // 1px transparent outer margin on right/bottom for crisp spacing + 1px dark rim around 14x14 block
        if (x === 15 || y === 15) {
          rgba[dst + 3] = 0;
          continue;
        }
        if (x === 0 || y === 0 || x === 14 || y === 14) {
          rgba[dst] = 16;
          rgba[dst + 1] = 20;
          rgba[dst + 2] = 28;
          rgba[dst + 3] = 255;
          continue;
        }
        // Sample inner 13x13 cleanly from authentic 16x16 Minecraft block texture
        const sx = Math.min(15, Math.floor(((x - 1) * 16) / 13));
        const sy = Math.min(15, Math.floor(((y - 1) * 16) / 13));
        const src = (sy * 16 + sx) * 3;
        // Subtle top-left bevel highlight so icon reads crisply on dark HUD panel
        const bevel = x === 1 || y === 1 ? 12 : x === 13 || y === 13 ? -14 : 0;
        rgba[dst] = clampByte(blockRgb[src] + bevel);
        rgba[dst + 1] = clampByte(blockRgb[src + 1] + bevel);
        rgba[dst + 2] = clampByte(blockRgb[src + 2] + bevel);
        rgba[dst + 3] = 255;
      }
    }

    glyphByBlockId.set(blockId, String.fromCharCode(0xe300 + idx));
  });

  return {
    png: encodeRgbaToPng(sheetSize, sheetSize, rgba),
    glyphByBlockId,
  };
}

/**
 * Generates a flagship 128x128 bespoke pack icon PNG (`pack_icon.png`) for HoloCraft Architect:
 * Deep obsidian blueprint grid backdrop, golden drafting frame & corner brackets, radiant
 * holographic emitter pedestal, and a sharp glowing cyan-gold isometric voxel core.
 */
export function renderHoloCraftPackIconPng(): Uint8Array {
  const s = 128;
  const rgba = new Uint8Array(s * s * 4);

  const setPx = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= s || yi >= s) return;
    const idx = (yi * s + xi) * 4;
    rgba[idx] = clampByte(r);
    rgba[idx + 1] = clampByte(g);
    rgba[idx + 2] = clampByte(b);
    rgba[idx + 3] = clampByte(a);
  };

  const blendPx = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= s || yi >= s) return;
    const idx = (yi * s + xi) * 4;
    const sa = Math.max(0, Math.min(1, a / 255));
    const da = rgba[idx + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0.0001) return;
    rgba[idx] = clampByte((r * sa + rgba[idx] * da * (1 - sa)) / oa);
    rgba[idx + 1] = clampByte((g * sa + rgba[idx + 1] * da * (1 - sa)) / oa);
    rgba[idx + 2] = clampByte((b * sa + rgba[idx + 2] * da * (1 - sa)) / oa);
    rgba[idx + 3] = clampByte(oa * 255);
  };

  // 1. Deep obsidian blueprint grid backdrop + central cyan aura
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const nx = (x - 64) / 64;
      const ny = (y - 60) / 64;
      const rad = Math.sqrt(nx * nx + ny * ny);
      const glow = Math.max(0, 1 - rad * 1.15);
      const gridMajor = x % 16 === 0 || y % 16 === 0 ? 1 : 0;
      const gridMinor = x % 8 === 0 || y % 8 === 0 ? 1 : 0;
      const r = 8 + glow * 14 + gridMajor * 10 + gridMinor * 4;
      const g = 14 + glow * 42 + gridMajor * 22 + gridMinor * 7;
      const b = 24 + glow * 54 + gridMajor * 28 + gridMinor * 10;
      setPx(x, y, r, g, b, 255);
    }
  }

  // 2. Radiant projection beam + golden emitter ring at bottom
  for (let y = 66; y <= 104; y++) {
    const t = (y - 66) / 38;
    const halfW = 14 + t * 22;
    for (let x = Math.floor(64 - halfW); x <= Math.ceil(64 + halfW); x++) {
      const edge = 1 - Math.abs(x - 64) / Math.max(1, halfW);
      blendPx(x, y, 42, 232, 224, edge * (1 - t * 0.45) * 78);
    }
  }

  // Isometric pedestal ellipse
  for (let y = 92; y <= 112; y++) {
    for (let x = 28; x <= 100; x++) {
      const dx = (x - 64) / 34;
      const dy = (y - 102) / 9;
      const d = dx * dx + dy * dy;
      if (d <= 1.0 && d >= 0.62) {
        setPx(x, y, 246, 202, 74, 255);
      } else if (d < 0.62) {
        const inner = 1 - d / 0.62;
        setPx(x, y, 24 + inner * 36, 168 + inner * 68, 178 + inner * 68, 255);
      }
    }
  }

  // 3. Draw crisp isometric holographic voxel cube assembly (2x2x2 mini-monument!)
  const drawIsoBlock = (
    cx: number,
    cy: number,
    hw: number,
    hh: number,
    bh: number,
    topCol: [number, number, number],
    leftCol: [number, number, number],
    rightCol: [number, number, number],
    alpha: number
  ) => {
    const minX = Math.floor(cx - hw - 1);
    const maxX = Math.ceil(cx + hw + 1);
    const minY = Math.floor(cy - hh - 1);
    const maxY = Math.ceil(cy + hh + bh + 1);

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const dy = py - cy;
        // Top diamond
        if (Math.abs(dx) / hw + Math.abs(dy) / hh <= 1.0) {
          const isEdge = Math.abs(dx) / hw + Math.abs(dy) / hh > 0.86;
          blendPx(
            px,
            py,
            isEdge ? 226 : topCol[0],
            isEdge ? 252 : topCol[1],
            isEdge ? 255 : topCol[2],
            isEdge ? 255 : alpha
          );
          continue;
        }
        // Left face
        if (dx >= -hw && dx <= 0) {
          const yTop = hh * (1 + dx / hw);
          const yBot = yTop + bh;
          if (dy >= yTop && dy <= yBot) {
            const isEdge = dx < -hw + 1.5 || dx > -1.2 || dy < yTop + 1.5 || dy > yBot - 1.5;
            blendPx(
              px,
              py,
              isEdge ? 120 : leftCol[0],
              isEdge ? 245 : leftCol[1],
              isEdge ? 238 : leftCol[2],
              isEdge ? 245 : alpha
            );
          }
        }
        // Right face
        if (dx > 0 && dx <= hw) {
          const yTop = hh * (1 - dx / hw);
          const yBot = yTop + bh;
          if (dy >= yTop && dy <= yBot) {
            const isEdge = dx > hw - 1.5 || dy < yTop + 1.5 || dy > yBot - 1.5;
            blendPx(
              px,
              py,
              isEdge ? 120 : rightCol[0],
              isEdge ? 245 : rightCol[1],
              isEdge ? 238 : rightCol[2],
              isEdge ? 245 : alpha
            );
          }
        }
      }
    }
  };

  // Outer translucent cyan blueprint prism
  drawIsoBlock(64, 42, 34, 17, 38, [56, 232, 224], [24, 152, 168], [16, 108, 134], 145);
  // Inner solid golden-cyan architectural core cubes
  drawIsoBlock(64, 52, 18, 9, 20, [252, 222, 118], [218, 164, 44], [172, 118, 22], 240);
  drawIsoBlock(64, 34, 14, 7, 15, [132, 250, 244], [46, 212, 204], [26, 156, 168], 245);

  // 4. Crisp outer frame + gold corner L-brackets
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dist = Math.min(x, y, s - 1 - x, s - 1 - y);
      if (dist === 0 || dist === 1) {
        setPx(x, y, 8, 16, 26, 255);
      } else if (dist === 2 || dist === 3) {
        setPx(x, y, 42, 218, 208, 255);
      } else if (dist === 4) {
        setPx(x, y, 12, 28, 42, 255);
      }
    }
  }
  const paintCorner = (cx: number, cy: number, dx: number, dy: number) => {
    for (let i = 0; i < 16; i++) {
      for (let t = 0; t < 3; t++) {
        setPx(cx + dx * i, cy + dy * t, 248, 206, 76, 255);
        setPx(cx + dx * t, cy + dy * i, 248, 206, 76, 255);
      }
    }
  };
  paintCorner(2, 2, 1, 1);
  paintCorner(s - 3, 2, -1, 1);
  paintCorner(2, s - 3, 1, -1);
  paintCorner(s - 3, s - 3, -1, -1);

  return encodeRgbaToPng(s, s, rgba);
}



