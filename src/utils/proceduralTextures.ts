import * as THREE from 'three';
import { BlockVisualSpec } from './blockCatalog';

function createPrng(seedStr: string): () => number {
  let seed = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    seed ^= seedStr.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export interface ProceduralBlockTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export function createBlockTexturePair(
  spec: BlockVisualSpec,
  maxAnisotropy: number
): ProceduralBlockTextures {
  const size = 16;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const rand = createPrng(spec.id);
  const [br, bg, bb] = hexToRgb(spec.baseColor);
  const [sr, sg, sb] = hexToRgb(spec.secondaryColor);
  const [ar, ag, ab] = hexToRgb(spec.accentColor);

  const imgData = ctx.createImageData(size, size);
  const bumpData = bCtx.createImageData(size, size);

  const setPixel = (
    x: number,
    y: number,
    r: number,
    g: number,
    b: number,
    height: number
  ) => {
    const idx = (y * size + x) * 4;
    imgData.data[idx] = clampByte(r);
    imgData.data[idx + 1] = clampByte(g);
    imgData.data[idx + 2] = clampByte(b);
    imgData.data[idx + 3] = 255;

    const h = clampByte(height);
    bumpData.data[idx] = h;
    bumpData.data[idx + 1] = h;
    bumpData.data[idx + 2] = h;
    bumpData.data[idx + 3] = 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = rand();
      let r = br;
      let g = bg;
      let b = bb;
      let h = 128;

      switch (spec.pattern) {
        case 'concrete': {
          const jitter = (n - 0.5) * 14;
          r = br + jitter;
          g = bg + jitter;
          b = bb + jitter;
          h = 126 + (n - 0.5) * 20;
          break;
        }
        case 'wool': {
          const weave = ((x + y) % 2 === 0 ? 1 : -1) * 7;
          const tuft = n > 0.78 ? 10 : n < 0.2 ? -10 : 0;
          r = br + weave + tuft;
          g = bg + weave + tuft;
          b = bb + weave + tuft;
          h = 128 + weave * 3 + tuft * 2;
          break;
        }
        case 'prismarine': {
          const isGrid = x % 4 === 0 || y % 4 === 0;
          const isDiag = (x + y) % 4 === 2;
          if (isGrid) {
            r = sr;
            g = sg;
            b = sb;
            h = 80;
          } else if (isDiag && n > 0.45) {
            r = ar;
            g = ag;
            b = ab;
            h = 175;
          } else {
            const j = (n - 0.5) * 18;
            r = br + j;
            g = bg + j;
            b = bb + j;
            h = 140 + j;
          }
          break;
        }
        case 'wart': {
          const cluster = Math.sin(x * 0.9) * Math.cos(y * 0.9);
          if (n > 0.72 || cluster > 0.55) {
            r = ar;
            g = ag;
            b = ab;
            h = 180;
          } else if (n < 0.25) {
            r = sr;
            g = sg;
            b = sb;
            h = 85;
          } else {
            r = br + (n - 0.5) * 14;
            g = bg + (n - 0.5) * 14;
            b = bb + (n - 0.5) * 14;
            h = 130;
          }
          break;
        }
        case 'stripped_log': {
          const band = (x % 4 === 0 ? -1 : x % 4 === 2 ? 1 : 0) * 12;
          const streak = (n - 0.5) * 12;
          r = br + band + streak;
          g = bg + band + streak;
          b = bb + band + streak;
          h = 128 + band * 2 + streak;
          break;
        }
        case 'end_stone': {
          const pit = ((x * 3 + y * 5) % 7 === 0 && n > 0.4) || n < 0.16;
          if (pit) {
            r = sr;
            g = sg;
            b = sb;
            h = 72;
          } else if (n > 0.82) {
            r = ar;
            g = ag;
            b = ab;
            h = 165;
          } else {
            const j = (n - 0.5) * 16;
            r = br + j;
            g = bg + j;
            b = bb + j;
            h = 132 + j;
          }
          break;
        }
        case 'clay': {
          const smooth = (n - 0.5) * 12 + Math.sin((x + y) * 0.5) * 5;
          r = br + smooth;
          g = bg + smooth;
          b = bb + smooth;
          h = 128 + smooth * 2;
          break;
        }
        case 'sandstone': {
          const stratum = y % 4 === 0 ? -9 : y % 4 === 2 ? 6 : 0;
          const grain = (n - 0.5) * 12;
          r = br + stratum + grain;
          g = bg + stratum + grain;
          b = bb + stratum + grain;
          h = 128 + stratum * 2 + grain;
          break;
        }
        case 'bone': {
          const rib = x === 0 || x === 15 || x === 7 || x === 8;
          if (rib) {
            r = sr;
            g = sg;
            b = sb;
            h = 92;
          } else if (x % 3 === 1 && n > 0.5) {
            r = ar;
            g = ag;
            b = ab;
            h = 168;
          } else {
            const j = (n - 0.5) * 10;
            r = br + j;
            g = bg + j;
            b = bb + j;
            h = 138;
          }
          break;
        }
        case 'obsidian': {
          if (n > 0.86) {
            r = ar;
            g = ag;
            b = ab;
            h = 190;
          } else if (n < 0.35) {
            r = sr;
            g = sg;
            b = sb;
            h = 90;
          } else {
            const j = (n - 0.5) * 16;
            r = br + j;
            g = bg + j;
            b = bb + j;
            h = 130;
          }
          break;
        }
        case 'wood': {
          const plankSeam = y % 4 === 0;
          const j = (n - 0.5) * 14;
          if (plankSeam) {
            r = sr - 8;
            g = sg - 8;
            b = sb - 8;
            h = 70;
          } else {
            r = br + j;
            g = bg + j;
            b = bb + j;
            h = 135 + j;
          }
          break;
        }
        case 'metal': {
          const border = x === 0 || y === 0 || x === 15 || y === 15;
          if (border) {
            r = sr;
            g = sg;
            b = sb;
            h = 100;
          } else if (x === 1 || y === 1) {
            r = ar;
            g = ag;
            b = ab;
            h = 178;
          } else {
            const j = (n - 0.5) * 8;
            r = br + j;
            g = bg + j;
            b = bb + j;
            h = 140;
          }
          break;
        }
        case 'glass': {
          const frame = x === 0 || y === 0 || x === 15 || y === 15;
          const glint = (x === 3 && y === 3) || (x === 4 && y === 2) || (x === 11 && y === 12);
          if (frame || glint) {
            r = ar;
            g = ag;
            b = ab;
            h = 175;
          } else {
            r = br;
            g = bg;
            b = bb;
            h = 128;
          }
          break;
        }
        default: {
          const j = (n - 0.5) * 20;
          r = br + j;
          g = bg + j;
          b = bb + j;
          h = 128 + j * 1.5;
        }
      }

      // Subtle Minecraft block-edge ambient framing for crisp voxel readability
      const isEdge = x === 0 || y === 0 || x === 15 || y === 15;
      if (isEdge && spec.pattern !== 'glass') {
        r *= 0.93;
        g *= 0.93;
        b *= 0.93;
      }

      setPixel(x, y, r, g, b, h);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  bCtx.putImageData(bumpData, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = maxAnisotropy;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.magFilter = THREE.NearestFilter;
  bumpMap.minFilter = THREE.LinearMipmapLinearFilter;
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.5
  );
  grad.addColorStop(0, 'rgba(2, 6, 12, 0.72)');
  grad.addColorStop(0.55, 'rgba(2, 6, 12, 0.34)');
  grad.addColorStop(1, 'rgba(2, 6, 12, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
