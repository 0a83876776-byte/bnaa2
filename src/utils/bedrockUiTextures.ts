import { encodeRgbaToPng } from './voxelPreviewRenderer';

export interface GeneratedUiAsset {
  /** Path inside Resource Pack, e.g. 'textures/ui/ubp/panel_bg.png' */
  path: string;
  bytes: Uint8Array;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function setPixel(
  rgba: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const idx = (y * w + x) * 4;
  rgba[idx] = clampByte(r);
  rgba[idx + 1] = clampByte(g);
  rgba[idx + 2] = clampByte(b);
  rgba[idx + 3] = clampByte(a);
}

function blendPixel(
  rgba: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const idx = (y * w + x) * 4;
  const srcA = Math.max(0, Math.min(1, a / 255));
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0.0001) return;
  rgba[idx] = clampByte((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = clampByte((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = clampByte((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = clampByte(outA * 255);
}

function createNineSliceJson(
  size: number | [number, number, number, number],
  baseSize: [number, number]
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ nineslice_size: size, base_size: baseSize }, null, 2)
  );
}

/**
 * Generates an obsidian-glass beveled 9-slice panel with glowing cyan outer frame,
 * recessed dark core, subtle metallic top sheen, and gold corner brackets.
 */
function renderHoloPanelBg(): Uint8Array {
  const w = 64;
  const h = 64;
  const rgba = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const distEdge = Math.min(x, y, w - 1 - x, h - 1 - y);
      // Rounded 2px corner clip
      const isCornerCut =
        (x === 0 && (y === 0 || y === h - 1)) ||
        (x === w - 1 && (y === 0 || y === h - 1));
      if (isCornerCut) continue;

      if (distEdge === 0) {
        // Deep outer drop border
        setPixel(rgba, w, h, x, y, 5, 11, 18, 250);
      } else if (distEdge === 1) {
        // Neon cyan-teal outer bevel
        const topGlow = y < 14 ? 26 : 0;
        setPixel(rgba, w, h, x, y, 36 + topGlow, 206 + topGlow * 0.6, 194 + topGlow * 0.5, 245);
      } else if (distEdge === 2) {
        // Dark crisp inner groove
        setPixel(rgba, w, h, x, y, 10, 22, 34, 245);
      } else if (distEdge === 3) {
        // Subtle inner rim highlight
        setPixel(rgba, w, h, x, y, 28, 56, 78, 235);
      } else {
        // Deep obsidian glass gradient + subtle micro grid
        const t = y / (h - 1);
        const grid = (x % 8 === 0 || y % 8 === 0) ? 4 : 0;
        const r = 9 + t * 4 + grid;
        const g = 15 + t * 6 + grid * 1.4;
        const b = 24 + t * 9 + grid * 1.8;
        setPixel(rgba, w, h, x, y, r, g, b, 236);
      }
    }
  }

  // Gold metallic L-brackets on all 4 corners (fit safely inside 8px nine-slice corners!)
  const paintCornerBracket = (cx: number, cy: number, dx: number, dy: number) => {
    for (let i = 0; i < 6; i++) {
      setPixel(rgba, w, h, cx + dx * i, cy, 246, 202, 74, 255);
      setPixel(rgba, w, h, cx, cy + dy * i, 246, 202, 74, 255);
    }
    setPixel(rgba, w, h, cx + dx, cy + dy, 255, 238, 168, 255);
  };
  paintCornerBracket(1, 1, 1, 1);
  paintCornerBracket(w - 2, 1, -1, 1);
  paintCornerBracket(1, h - 2, 1, -1);
  paintCornerBracket(w - 2, h - 2, -1, -1);

  return encodeRgbaToPng(w, h, rgba);
}

/**
 * Glowing midnight-cyan header bar with gold corner accents & bright bottom energy line.
 */
function renderHoloHeaderBg(): Uint8Array {
  const w = 64;
  const h = 28;
  const rgba = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);
    for (let x = 0; x < w; x++) {
      if (y === 0) {
        setPixel(rgba, w, h, x, y, 56, 224, 212, 220);
      } else if (y === h - 1) {
        setPixel(rgba, w, h, x, y, 10, 18, 28, 250);
      } else if (y === h - 2) {
        // Bright glowing cyan divider line
        setPixel(rgba, w, h, x, y, 45, 226, 212, 255);
      } else if (x === 0 || x === w - 1) {
        setPixel(rgba, w, h, x, y, 32, 178, 172, 235);
      } else {
        // Rich cyber-blue top-to-bottom gradient
        const r = 14 + (1 - t) * 14;
        const g = 34 + (1 - t) * 32;
        const b = 54 + (1 - t) * 42;
        setPixel(rgba, w, h, x, y, r, g, b, 245);
      }
    }
  }
  // Gold diamond pips on left/right edges
  for (const px of [2, 3, w - 4, w - 3]) {
    setPixel(rgba, w, h, px, 2, 248, 206, 82, 255);
    setPixel(rgba, w, h, px, h - 3, 248, 206, 82, 255);
  }
  return encodeRgbaToPng(w, h, rgba);
}

/**
 * Recessed carbon-glass info card with glowing cyan left accent rail.
 */
function renderHoloBodyCard(): Uint8Array {
  const w = 48;
  const h = 48;
  const rgba = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (dist === 0) {
        setPixel(rgba, w, h, x, y, 22, 48, 68, 240);
      } else if (x >= 1 && x <= 2 && y >= 2 && y <= h - 3) {
        // Glowing teal vertical accent rail
        setPixel(rgba, w, h, x, y, 46, 224, 208, 255);
      } else {
        const t = y / (h - 1);
        setPixel(rgba, w, h, x, y, 12 + t * 3, 20 + t * 5, 32 + t * 7, 224);
      }
    }
  }
  return encodeRgbaToPng(w, h, rgba);
}

/**
 * Futuristic action button 9-slice texture (normal, hover, pressed).
 */
function renderHoloButton(mode: 'normal' | 'hover' | 'pressed'): Uint8Array {
  const w = 48;
  const h = 32;
  const rgba = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const isCorner =
        (x === 0 && (y === 0 || y === h - 1)) ||
        (x === w - 1 && (y === 0 || y === h - 1));
      if (isCorner) continue;

      const dist = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (mode === 'normal') {
        if (dist === 0) {
          setPixel(rgba, w, h, x, y, 7, 14, 22, 245);
        } else if (dist === 1) {
          if (y === 1) setPixel(rgba, w, h, x, y, 54, 110, 142, 235);
          else if (y === h - 2) setPixel(rgba, w, h, x, y, 12, 24, 38, 245);
          else setPixel(rgba, w, h, x, y, 32, 74, 102, 235);
        } else if (x === 2 && y >= 5 && y <= h - 6) {
          // Subtle cyan left indicator notch
          setPixel(rgba, w, h, x, y, 45, 212, 196, 230);
        } else {
          setPixel(rgba, w, h, x, y, 19 + (1 - t) * 9, 32 + (1 - t) * 14, 49 + (1 - t) * 18, 238);
        }
      } else if (mode === 'hover') {
        if (dist === 0) {
          setPixel(rgba, w, h, x, y, 16, 68, 78, 250);
        } else if (dist === 1) {
          // Bright electric cyan glowing border
          setPixel(rgba, w, h, x, y, 72, 246, 230, 255);
        } else if (dist === 2) {
          setPixel(rgba, w, h, x, y, 42, 152, 168, 245);
        } else if (x === 3 && y >= 4 && y <= h - 5) {
          // Gold active indicator bar on hover!
          setPixel(rgba, w, h, x, y, 248, 208, 84, 255);
        } else {
          setPixel(rgba, w, h, x, y, 26 + (1 - t) * 18, 56 + (1 - t) * 32, 82 + (1 - t) * 38, 245);
        }
      } else {
        // Pressed tactile state
        if (dist === 0) {
          setPixel(rgba, w, h, x, y, 8, 26, 36, 250);
        } else if (dist === 1) {
          setPixel(rgba, w, h, x, y, 36, 178, 170, 245);
        } else {
          setPixel(rgba, w, h, x, y, 13 + t * 6, 34 + t * 10, 50 + t * 14, 248);
        }
      }
    }
  }

  // Gold corner sparks on hover state
  if (mode === 'hover') {
    for (const [cx, cy] of [
      [1, 1], [2, 1], [1, 2],
      [w - 2, 1], [w - 3, 1], [w - 2, 2],
      [1, h - 2], [2, h - 2], [1, h - 3],
      [w - 2, h - 2], [w - 3, h - 2], [w - 2, h - 3],
    ]) {
      setPixel(rgba, w, h, cx, cy, 250, 212, 90, 255);
    }
  }

  return encodeRgbaToPng(w, h, rgba);
}

/**
 * Recessed 32x32 icon slot background for 3D previews & vanilla block icons.
 */
function renderHoloIconSlot(): Uint8Array {
  const w = 32;
  const h = 32;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (dist === 0) {
        setPixel(rgba, w, h, x, y, 38, 152, 158, 235);
      } else if (dist === 1) {
        setPixel(rgba, w, h, x, y, 8, 15, 24, 245);
      } else {
        const cx = (x - w * 0.5) / (w * 0.5);
        const cy = (y - h * 0.5) / (h * 0.5);
        const rad = Math.max(0, 1 - Math.sqrt(cx * cx + cy * cy));
        setPixel(rgba, w, h, x, y, 12 + rad * 10, 22 + rad * 18, 36 + rad * 24, 235);
      }
    }
  }
  return encodeRgbaToPng(w, h, rgba);
}

/**
 * Custom 24x24 Close Button (normal & hover).
 */
function renderCloseButton(hover: boolean): Uint8Array {
  const s = 24;
  const rgba = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const isCorner = (x === 0 || x === s - 1) && (y === 0 || y === s - 1);
      if (isCorner) continue;
      const dist = Math.min(x, y, s - 1 - x, s - 1 - y);
      if (dist === 0) {
        setPixel(rgba, s, s, x, y, hover ? 255 : 190, hover ? 110 : 62, hover ? 118 : 74, 245);
      } else if (dist === 1) {
        setPixel(rgba, s, s, x, y, hover ? 230 : 120, hover ? 56 : 32, hover ? 70 : 44, 235);
      } else {
        setPixel(rgba, s, s, x, y, hover ? 156 : 56, hover ? 28 : 18, hover ? 40 : 28, 230);
      }
    }
  }
  // Crisp white/gold X mark
  for (let i = 6; i <= 17; i++) {
    const j = s - 1 - i;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1]]) {
      blendPixel(rgba, s, s, i + dx, i + dy, 255, hover ? 245 : 230, hover ? 235 : 230, 255);
      blendPixel(rgba, s, s, i + dx, j + dy, 255, hover ? 245 : 230, hover ? 235 : 230, 255);
    }
  }
  return encodeRgbaToPng(s, s, rgba);
}

/**
 * Helper to draw crisp 16x16 pixel-art menu icons from ASCII sprite maps.
 */
function renderSprite16(
  art: string[],
  palette: Record<string, [number, number, number, number]>
): Uint8Array {
  const s = 16;
  const rgba = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    const row = art[y] || '';
    for (let x = 0; x < s; x++) {
      const col = palette[row[x]] ?? [0, 0, 0, 0];
      setPixel(rgba, s, s, x, y, col[0], col[1], col[2], col[3]);
    }
  }
  return encodeRgbaToPng(s, s, rgba);
}

const SHARED_ICON_PALETTE: Record<string, [number, number, number, number]> = {
  '.': [0, 0, 0, 0],
  'O': [10, 20, 32, 255],
  'C': [45, 224, 208, 255],   // bright cyan
  'T': [24, 152, 160, 255],   // mid teal
  'D': [18, 86, 108, 255],    // deep teal
  'G': [248, 206, 78, 255],   // bright gold
  'A': [196, 140, 32, 255],   // amber gold
  'W': [236, 248, 255, 255],  // pure highlight white
  'S': [148, 174, 198, 255],  // silver steel
  'R': [242, 76, 88, 255],    // crimson alert
  'K': [162, 34, 48, 255],    // dark crimson
  'E': [62, 226, 138, 255],   // emerald green
  'N': [28, 146, 86, 255],    // dark emerald
};

const MENU_ICON_SPRITES: Record<string, string[]> = {
  icon_library: [
    '................',
    '..OOOOOOOOOOOO..',
    '.OGGGCCCCCCGGGO.',
    '.OGTWWWWWWWWCGO.',
    '.OGTWCCCCCCWCGO.',
    '.OGTWCTWWTCWCGO.',
    '.OGTWCTWWTCWCGO.',
    '.OGTWCCCCCCWCGO.',
    '.OGTWWWWWWWWCGO.',
    '.OGTTTTTTTTTTGO.',
    '.OAAAAAAAAAAAAO.',
    '.OGGGDDDDDDGGGO.',
    '.OOTTTTTTTTTTOO.',
    '..OOOOOOOOOOOO..',
    '................',
    '................',
  ],
  icon_controls: [
    '................',
    '.....OOOOOO.....',
    '....OCCCCCCOO...',
    '..OOCTTTTTTCOO..',
    '.OCCTOGGGGOCCOO.',
    '.OCTOGWWWWGOCTO.',
    'OOCTOGWGGWGOCTOO',
    'OCCTOGWGGWGOCCOO',
    'OOCTOGWWWWGOCTOO',
    '.OCTOGGGGGGOCTO.',
    '.OCCTOOOOOOCCOO.',
    '..OOCTTTTTTCOO..',
    '....OCCCCCCOO...',
    '.....OOOOOO.....',
    '................',
    '................',
  ],
  icon_holograms: [
    '................',
    '......OOOO......',
    '....OOCCCCOO....',
    '..OOCWWWWWCCOO..',
    '.OCWWCCCCCCWWCO.',
    '.OCTTCCCCCCCTTO.',
    '.OCTTDCCCCDTTCO.',
    '.OCTTDDCCDDTTCO.',
    '.OOTTTDDDDTTTOO.',
    '..OOGGDDDDGGOO..',
    '..OGGGGGGGGGGO..',
    '...OAAAAAAAAO...',
    '....OOOOOOOO....',
    '................',
    '................',
    '................',
  ],
  icon_materials: [
    '................',
    '..OOOOOOOOOOOO..',
    '.OGGGGGGGGGGGGO.',
    '.OGAAWWWWWWAAAO.',
    '.OAAAAAAAAAAAAO.',
    '.OOTTTGGGGTTTOO.',
    '.OTCCOGWWGOCCCO.',
    '.OTCCOGGGGOCCCO.',
    '.OTCCCOOOOCCCTO.',
    '.OTCCCCCCCCCCCO.',
    '.ODTTTTTTTTTTDO.',
    '.ODDDDDDDDDDDDO.',
    '..OOOOOOOOOOOO..',
    '................',
    '................',
    '................',
  ],
  icon_creative: [
    '................',
    '.......OOOOOO...',
    '......OGGGGGGO..',
    '.....OGGWWWWGO..',
    '....OGGWWGGGO...',
    '...OGGWWGGGO....',
    '..OGGGGGGGGGOO..',
    '..OGWWWWWWGGGGO.',
    '...OOOOOGGWWGO..',
    '.......OGWWGO...',
    '......OGWWGO....',
    '.....OGGGGO.....',
    '....OGGAAO......',
    '....OAAAO.......',
    '....OOOO........',
    '................',
  ],
  icon_place: [
    '................',
    '......OOOO......',
    '.....OCCCCO.....',
    '....OCWWWWCO....',
    '...OCWCCCCWCO...',
    '..OCWCGGGGCWCO..',
    '..OCWCGWWGCWCO..',
    '..OCWCGGGGCWCO..',
    '...OCWCCCCWCO...',
    '....OOTTTTOO....',
    '......OTTO......',
    '...OOOGGGGOOO...',
    '..OGGGWWWWGGGO..',
    '...OOOOOOOOOO...',
    '................',
    '................',
  ],
  icon_layers: [
    '................',
    '.....OOOOOO.....',
    '...OOCWWWWCOO...',
    '..OCWWCCCCWWCO..',
    '...OOCCCCCCOO...',
    '.....OOOOOO.....',
    '...OOGWWWWGOO...',
    '..OGWWGGGGWWGO..',
    '...OOGGGGGGOO...',
    '.....OOOOOO.....',
    '...OOTTTTTTOO...',
    '..OTTTDDDDTTTO..',
    '...OODDDDDDOO...',
    '.....OOOOOO.....',
    '................',
    '................',
  ],
  icon_rotate: [
    '................',
    '.....OOOOOO.....',
    '...OOCCCCCCOO...',
    '..OCCWWWWWWCCO..',
    '.OCCWOOTTTTOCOO.',
    '.OCWO......OOGO.',
    '.OCWO.....OGGGO.',
    '.OCWO....OGGGGO.',
    '.OCCWOO..OOOOO..',
    '..OCCCWOO.......',
    '...OOCCCWOO.....',
    '.....OOCCCWOO...',
    '.......OOOOOO...',
    '................',
    '................',
    '................',
  ],
  icon_move: [
    '................',
    '......OOOO......',
    '.....OCCCCO.....',
    '....OCCWWCCO....',
    '.....OOTTOO.....',
    '..OO..OTTO..OO..',
    '.OCCOOGGGGOOCCO.',
    'OCWCCOGWWGOCCWCO',
    '.OCCOOGGGGOOCCO.',
    '..OO..OTTO..OO..',
    '.....OOTTOO.....',
    '....OCCWWCCO....',
    '.....OCCCCO.....',
    '......OOOO......',
    '................',
    '................',
  ],
  icon_opacity: [
    '................',
    '......OOOO......',
    '.....OCCCCO.....',
    '....OCCWWCCO....',
    '...OCCWCCWCCO...',
    '..OCCWCCCCWCCO..',
    '.OCCWCCCCCCWCCO.',
    '.OCWCCDDDDCCWCO.',
    '.OCWCDDDDDDCWCO.',
    '..OCWDDDDDDWCO..',
    '...OCWDDDDWCO...',
    '....OCWDDWCO....',
    '.....OCWWCO.....',
    '......OOOO......',
    '................',
    '................',
  ],
  icon_scan: [
    '................',
    '....OOOOOOOO....',
    '..OOCCCCCCCCOO..',
    '.OCCTTTTTTTTCCO.',
    '.OCTOOCCCCOOTCO.',
    'OCTOOCWWWWCOOTCO',
    'OCTOCWEEEEWCOTCO',
    'OCTOCWENNEWCOTCO',
    'OCTOCWEEEEWCOTCO',
    'OCTOOCWWWWCOOTCO',
    '.OCTOOCCCCOOTCO.',
    '.OCCTTTTTTTTCCO.',
    '..OOCCCCCCCCOO..',
    '....OOOOOOOO....',
    '................',
    '................',
  ],
  icon_settings: [
    '................',
    '.........OOOO...',
    '........OGGGGO..',
    '.......OGGWWGO..',
    '......OGGGOOO...',
    '.....OGGGO......',
    '....OGGGO.......',
    '...OCCCGO.......',
    '..OCCWCCO.......',
    '.OCCWCCO........',
    '.OCWCCO.........',
    '.OCCCO..........',
    '..OOO...........',
    '................',
    '................',
    '................',
  ],
  icon_delete: [
    '................',
    '....OOOOOOOO....',
    '..OORRRRRRRROO..',
    '.ORRRWWWWWWKKRO.',
    '.ORWWRRRRRRWKRO.',
    'ORRRWWRRRRWWKKRO',
    'ORRRRWWRRWWKKKRO',
    'ORRRRRWWWWKKKKRO',
    'ORRRRRWWWWKKKKRO',
    'ORRRRWWRRWWKKKRO',
    'ORRRWWRRRRWWKKRO',
    '.ORWWRRRRRRWKRO.',
    '.OKKKWWWWWWKKKO.',
    '..OOKKKKKKKKOO..',
    '....OOOOOOOO....',
    '................',
  ],
  icon_back: [
    '................',
    '......OOO.......',
    '.....OCCO.......',
    '....OCWCO.......',
    '...OCWCCO.......',
    '..OCWCCCCCCCCO..',
    '.OCWWWWWWWWWWCO.',
    '.OCWCCCCCCCCCCO.',
    '..OCWCCCCCCCCO..',
    '...OCWCCO.......',
    '....OCWCO.......',
    '.....OCCO.......',
    '......OOO.......',
    '................',
    '................',
    '................',
  ],
  icon_search: [
    '................',
    '....OOOOOO......',
    '..OOCCCCCCOO....',
    '.OCCWWWWWWCCO...',
    '.OCWCCCCCCWCO...',
    '.OCWCTTTTCCWO...',
    '.OCWCTTTTCCWO...',
    '.OCWCCCCCCWCO...',
    '..OOCCCCCCWCCO..',
    '....OOOOOOGGGGO.',
    '.........OOGGGO.',
    '..........OOGGO.',
    '...........OOAO.',
    '............OO..',
    '................',
    '................',
  ],
  icon_rename: [
    '................',
    '..........OOOO..',
    '.........OGGGGO.',
    '........OGGWWGO.',
    '.......OGGWWGO..',
    '......OGGWWGO...',
    '.....OGGWWGO....',
    '....OGGWWGO.....',
    '...OGGWWGO......',
    '..OCCWWGO.......',
    '..OCCWCO........',
    '.OCCCCO.........',
    '.OOOOO..........',
    '................',
    '................',
    '................',
  ],
  icon_guide: [
    '................',
    '......OOOO......',
    '.....OCCCCO.....',
    '....OCWWWWCO....',
    '...OCWCCCCWCO...',
    '..OCWCCGGCCWCO..',
    '.OCWCCGWWGCCWCO.',
    '.OCWCGWWWWGCWCO.',
    '.OCWCCGWWGCCWCO.',
    '..OCWCCGGCCWCO..',
    '...OCWCCCCWCO...',
    '....OCWWWWCO....',
    '.....OCCCCO.....',
    '......OOOO......',
    '................',
    '................',
  ],
  icon_undo: [
    '................',
    '................',
    '.....OOO........',
    '....OGGO........',
    '...OGWGO........',
    '..OGWWGOOOOO....',
    '.OGWWWWGGGGGGO..',
    '..OGWWGOOOOGGGO.',
    '...OGWGO....OGGO',
    '....OGGO....OGGO',
    '.....OOO....OGGO',
    '...........OGGO.',
    '.......OOOOOGGO.',
    '.......OAAAAOO..',
    '................',
    '................',
  ],
  icon_ground: [
    '................',
    '......OOOO......',
    '......OCCO......',
    '......OCWO......',
    '......OCWO......',
    '...OOOCWCOOO....',
    '....OCWWWWCO....',
    '.....OCWWCO.....',
    '......OCCO......',
    '.......OO.......',
    '.OOOOOOOOOOOOOO.',
    '.OEEEEEEEEEEEEO.',
    '.OENNNNNNNNNNEO.',
    '.OGGGGGGGGGGGGO.',
    '.OOOOOOOOOOOOOO.',
    '................',
  ],
  icon_autolayer: [
    '................',
    '......OOOO......',
    '.....OEEEEO.....',
    '....OEWWWWEO....',
    '...OEWEEEEWEO...',
    '....OOEEEEOO....',
    '......OEEO......',
    '...OOCCCCCCOO...',
    '..OCWWWWWWWWCO..',
    '...OOTTTTTTOO...',
    '...OOGGGGGGOO...',
    '..OGWWGGGGWWGO..',
    '...OOAAAAAAOO...',
    '.....OOOOOO.....',
    '................',
    '................',
  ],
  icon_fix: [
    '................',
    '.........OOOO...',
    '........OEEEEO..',
    '.......OEWWWWEO.',
    '......OEWWEEEO..',
    '..OO.OEWWEEEO...',
    '.OEEOEWWEEEO....',
    'OEWWWWWEEEO.....',
    '.OEEWWEEEO......',
    '..OEEWEEO.......',
    '...OEEEO........',
    '....OEO.........',
    '.....O..........',
    '................',
    '................',
    '................',
  ],
};

/**
 * Generates ALL custom v7.0 Bedrock JSON UI textures + nine-slice metadata JSONs + 21 crisp icons.
 */
export function generateCustomBedrockUiAssets(): GeneratedUiAsset[] {
  const assets: GeneratedUiAsset[] = [
    { path: 'textures/ui/ubp/panel_bg.png', bytes: renderHoloPanelBg() },
    { path: 'textures/ui/ubp/panel_bg.json', bytes: createNineSliceJson(8, [64, 64]) },

    { path: 'textures/ui/ubp/header_bg.png', bytes: renderHoloHeaderBg() },
    { path: 'textures/ui/ubp/header_bg.json', bytes: createNineSliceJson([6, 6, 6, 6], [64, 28]) },

    { path: 'textures/ui/ubp/body_card.png', bytes: renderHoloBodyCard() },
    { path: 'textures/ui/ubp/body_card.json', bytes: createNineSliceJson(6, [48, 48]) },

    { path: 'textures/ui/ubp/btn_normal.png', bytes: renderHoloButton('normal') },
    { path: 'textures/ui/ubp/btn_normal.json', bytes: createNineSliceJson(6, [48, 32]) },

    { path: 'textures/ui/ubp/btn_hover.png', bytes: renderHoloButton('hover') },
    { path: 'textures/ui/ubp/btn_hover.json', bytes: createNineSliceJson(6, [48, 32]) },

    { path: 'textures/ui/ubp/btn_pressed.png', bytes: renderHoloButton('pressed') },
    { path: 'textures/ui/ubp/btn_pressed.json', bytes: createNineSliceJson(6, [48, 32]) },

    { path: 'textures/ui/ubp/icon_slot.png', bytes: renderHoloIconSlot() },
    { path: 'textures/ui/ubp/icon_slot.json', bytes: createNineSliceJson(4, [32, 32]) },

    { path: 'textures/ui/ubp/close_btn.png', bytes: renderCloseButton(false) },
    { path: 'textures/ui/ubp/close_btn_hover.png', bytes: renderCloseButton(true) },
  ];

  for (const [iconName, sprite] of Object.entries(MENU_ICON_SPRITES)) {
    assets.push({
      path: `textures/ui/ubp/${iconName}.png`,
      bytes: renderSprite16(sprite, SHARED_ICON_PALETTE),
    });
  }

  return assets;
}
