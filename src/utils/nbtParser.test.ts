import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseHoloprintBytes } from './holoprintLoader';
import { buildMaterialsCsv, filterVoxels } from './nbtParser';
import { formatBlockName, formatStacks, getBlockVisualSpec } from './blockCatalog';

const MCPACK_PATH = resolve(process.cwd(), 'THE GIANT WARDEN.holoprint.mcpack');

test('parses THE GIANT WARDEN.holoprint.mcpack with exact dimensions and block counts', () => {
  const bytes = new Uint8Array(readFileSync(MCPACK_PATH));
  const pack = parseHoloprintBytes(bytes, 'THE GIANT WARDEN.holoprint.mcpack');

  assert.equal(pack.metadata.name, 'THE GIANT WARDEN');
  assert.equal(pack.metadata.sourceKind, 'mcpack');
  assert.ok(pack.metadata.packIconUrl?.startsWith('data:image/png;base64,'));
  assert.deepEqual(pack.structure.size, [36, 54, 12]);
  assert.equal(pack.structure.totalBlocks, 3802);
  assert.equal(pack.structure.voxels.length, 3802);
  assert.equal(pack.structure.materials.length, 13);

  const countById = Object.fromEntries(pack.structure.materials.map((m) => [m.blockId, m.count]));
  assert.equal(countById['minecraft:black_concrete'], 1734);
  assert.equal(countById['minecraft:black_wool'], 591);
  assert.equal(countById['minecraft:dark_prismarine'], 371);
  assert.equal(countById['minecraft:warped_wart_block'], 284);
  assert.equal(countById['minecraft:stripped_warped_stem'], 199);
  assert.equal(countById['minecraft:end_stone'], 154);
  assert.equal(countById['minecraft:stripped_birch_log'], 134);
  assert.equal(countById['minecraft:clay'], 78);
  assert.equal(countById['minecraft:smooth_sandstone'], 78);
  assert.equal(countById['minecraft:cyan_concrete'], 68);
  assert.equal(countById['minecraft:bone_block'], 64);
  assert.equal(countById['minecraft:obsidian'], 24);
  assert.equal(countById['minecraft:light_blue_wool'], 23);

  // Verify layer counts sum to totalBlocks and cover Y=0..53
  const layerSum = pack.structure.layerCounts.reduce((a, b) => a + b, 0);
  assert.equal(layerSum, 3802);
  assert.equal(pack.structure.layerCounts.length, 54);
  assert.ok(pack.structure.layerCounts[0] > 0, 'Base layer Y=0 should contain Warden feet');
});

test('filters voxels accurately across full, cumulative, single-layer, and material modes', () => {
  const bytes = new Uint8Array(readFileSync(MCPACK_PATH));
  const { structure } = parseHoloprintBytes(bytes, 'THE GIANT WARDEN.holoprint.mcpack');

  assert.equal(filterVoxels(structure.voxels, 'full', 0, null).length, 3802);
  assert.equal(filterVoxels(structure.voxels, 'single', 0, null).length, structure.layerCounts[0]);

  const upToLayer10 = filterVoxels(structure.voxels, 'cumulative', 10, null);
  const expectedUpTo10 = structure.layerCounts.slice(0, 11).reduce((a, b) => a + b, 0);
  assert.equal(upToLayer10.length, expectedUpTo10);

  const onlyObsidian = filterVoxels(structure.voxels, 'full', 53, 'minecraft:obsidian');
  assert.equal(onlyObsidian.length, 24);
});

test('formats block names, stacks, visual specs, and CSV export cleanly', () => {
  assert.equal(formatBlockName('minecraft:stripped_warped_stem'), 'Stripped Warped Stem');
  assert.equal(formatStacks(1734), '27 st + 6');
  assert.equal(formatStacks(64), '1 st');
  assert.equal(formatStacks(23), '23');
  assert.equal(formatStacks(0), '0');

  const spec = getBlockVisualSpec('minecraft:dark_prismarine');
  assert.equal(spec.pattern, 'prismarine');

  const unknownSpec = getBlockVisualSpec('minecraft:copper_bulb');
  assert.match(unknownSpec.baseColor, /^#[0-9a-f]{6}$/i);

  const csv = buildMaterialsCsv([
    {
      blockId: 'minecraft:black_concrete',
      displayName: 'Black Concrete',
      variantKey: '',
      states: {},
      count: 1734,
      stacksLabel: '27 st + 6',
      color: '#13161b',
      percentage: 45.6075,
    },
  ]);
  assert.ok(csv.includes('"Black Concrete","minecraft:black_concrete",1734,"27 st + 6",45.6'));
});
