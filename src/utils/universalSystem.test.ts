import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync, unzipSync } from 'fflate';
import { parseHoloprintBytes } from './holoprintLoader';
import { encodeMcStructure, parseMcStructure } from './nbtParser';
import { parseBlueprintJson, parseLegacySchematic, parseSpongeSchem } from './schematicParsers';
import { analyzeBedrockCompatibility, convertStructureToBedrockStates } from './conversionReport';
import {
  advanceLayerByLayerState,
  canEasyBuildPlaceAt,
  compileUniversalBedrockPacks,
  computeBlueprintShulkerSummary,
  computeInPlaceRotationOrigin,
  computeWorldLockedBoneOffset,
  createWaitPauseSnapshot,
  evaluateLayerCompletion,
  findNextIncompleteLayer,
  findNextSingleBlockTarget,
  formatBlockStorageSummary,
  planSelectedSlotEquip,
  raycastBlueprintVoxel,
  restoreFromWaitPauseSnapshot,
  stepLayerControl,
} from './bedrockPackBuilder';

const ROOT = process.cwd();
const BACKUP_WARDEN = resolve(ROOT, 'backup/THE GIANT WARDEN.holoprint.mcpack');
const BACKUP_LITEMATIC = resolve(ROOT, 'backup/ChDqfBXeGvARbmdz.litematic');
const OUT_MCPACK = resolve(ROOT, 'THE_GIANT_WARDEN_UNIVERSAL.mcpack');
const OUT_MCADDON = resolve(ROOT, 'THE_GIANT_WARDEN_UNIVERSAL.mcaddon');

/** Helper to encode minimal Big-Endian NBT for testing .schem and .schematic parsers */
function writeBeNbtHeader(chunks: Uint8Array[], type: number, name: string) {
  const nameBytes = new TextEncoder().encode(name);
  const hdr = new Uint8Array(3 + nameBytes.length);
  hdr[0] = type;
  new DataView(hdr.buffer).setUint16(1, nameBytes.length, false);
  hdr.set(nameBytes, 3);
  chunks.push(hdr);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function buildSyntheticSpongeSchem(): Uint8Array {
  const c: Uint8Array[] = [];
  const pushShort = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, v, false);
    c.push(b);
  };
  const pushInt = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, false);
    c.push(b);
  };

  writeBeNbtHeader(c, 10, 'Schematic');
  writeBeNbtHeader(c, 2, 'Width'); pushShort(2);
  writeBeNbtHeader(c, 2, 'Height'); pushShort(2);
  writeBeNbtHeader(c, 2, 'Length'); pushShort(2);

  writeBeNbtHeader(c, 10, 'Palette');
  writeBeNbtHeader(c, 3, 'minecraft:air'); pushInt(0);
  writeBeNbtHeader(c, 3, 'minecraft:stone_bricks'); pushInt(1);
  writeBeNbtHeader(c, 3, 'minecraft:oak_planks'); pushInt(2);
  c.push(new Uint8Array([0])); // end Palette

  writeBeNbtHeader(c, 7, 'BlockData');
  pushInt(8);
  c.push(new Uint8Array([1, 1, 1, 1, 2, 0, 0, 2])); // 4 stone_bricks + 2 oak_planks = 6 blocks
  c.push(new Uint8Array([0])); // end root

  return gzipSync(concatBytes(c));
}

function buildSyntheticLegacySchematic(): Uint8Array {
  const c: Uint8Array[] = [];
  const pushShort = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, v, false);
    c.push(b);
  };
  const pushInt = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, false);
    c.push(b);
  };

  writeBeNbtHeader(c, 10, 'Schematic');
  writeBeNbtHeader(c, 2, 'Width'); pushShort(2);
  writeBeNbtHeader(c, 2, 'Height'); pushShort(1);
  writeBeNbtHeader(c, 2, 'Length'); pushShort(2);

  writeBeNbtHeader(c, 7, 'Blocks');
  pushInt(4);
  c.push(new Uint8Array([98, 20, 49, 0])); // stone_bricks, glass, obsidian, air
  writeBeNbtHeader(c, 7, 'Data');
  pushInt(4);
  c.push(new Uint8Array([0, 0, 0, 0]));
  c.push(new Uint8Array([0])); // end root

  return gzipSync(concatBytes(c));
}

test('1. Original backups & Warden structure integrity preserved', () => {
  assert.ok(existsSync(BACKUP_WARDEN), 'Backup of original Warden .mcpack must exist');
  assert.ok(existsSync(BACKUP_LITEMATIC), 'Backup of downloaded ChDqfBXeGvARbmdz.litematic must exist');

  const warden = parseHoloprintBytes(new Uint8Array(readFileSync(BACKUP_WARDEN)), 'THE GIANT WARDEN.holoprint.mcpack', {
    isOriginalWarden: true,
  });
  assert.deepEqual(warden.structure.size, [36, 54, 12]);
  assert.equal(warden.structure.totalBlocks, 3802);
  assert.equal(warden.structure.materials.length, 13);
});

test('2. Real Litematic (ChDqfBXeGvARbmdz.litematic) parsing, exact material counts & Bedrock state mapping', () => {
  const raw = new Uint8Array(readFileSync(BACKUP_LITEMATIC));
  const angel = parseHoloprintBytes(raw, 'ChDqfBXeGvARbmdz.litematic', {
    customName: 'Fallen Angel Statue',
    category: 'Statues',
  });

  assert.deepEqual(angel.structure.size, [136, 134, 72]);
  assert.equal(angel.structure.totalBlocks, 19173);
  assert.equal(angel.structure.materials.length, 9);

  // Verify material sum strictly equals totalBlocks
  const sum = angel.structure.materials.reduce((acc, m) => acc + m.count, 0);
  assert.equal(sum, 19173);

  const byId = Object.fromEntries(angel.structure.materials.map((m) => [m.blockId, m.count]));
  assert.equal(byId['minecraft:smooth_stone'], 6397);
  assert.equal(byId['minecraft:polished_andesite'], 3302);
  assert.equal(byId['minecraft:polished_blackstone'], 2891);
  assert.equal(byId['minecraft:polished_blackstone_bricks'], 2671);
  assert.equal(byId['minecraft:cracked_stone_bricks'], 1507);
  assert.equal(byId['minecraft:polished_diorite'], 1002);
  assert.equal(byId['minecraft:basalt'], 868);
  assert.equal(byId['minecraft:polished_basalt'], 409);
  assert.equal(byId['minecraft:ochre_froglight'], 126);

  // Verify Java->Bedrock compatibility report and state mapping (axis -> pillar_axis)
  const report = analyzeBedrockCompatibility(angel.structure, 'ChDqfBXeGvARbmdz.litematic', {
    enclosingSize: [144, 144, 80],
    entitiesCount: 0,
    tileEntitiesCount: 0,
  });
  assert.equal(report.exactMatchBlocks, 17770);
  assert.equal(report.stateMappedBlocks, 1403); // 868 basalt + 409 polished_basalt + 126 ochre_froglight
  assert.equal(report.fallbackBlocks, 0);

  // Round-trip Bedrock .mcstructure encode -> decode preserves all 19,173 blocks and pillar_axis states
  const converted = convertStructureToBedrockStates(angel.structure);
  const mcstructBytes = encodeMcStructure(converted);
  const decoded = parseMcStructure(mcstructBytes);
  assert.equal(decoded.totalBlocks, 19173);
  assert.deepEqual(decoded.size, [136, 134, 72]);
  const sampleBasalt = decoded.voxels.find((v) => v.blockId === 'minecraft:basalt');
  assert.equal(sampleBasalt?.states.pillar_axis, 'x');
});

test('3. Multi-format schematic parsers (.schem, .schematic, .json) work accurately', () => {
  const schem = parseSpongeSchem(buildSyntheticSpongeSchem());
  assert.deepEqual(schem.size, [2, 2, 2]);
  assert.equal(schem.totalBlocks, 6);
  assert.equal(schem.materials[0].blockId, 'minecraft:stone_bricks');
  assert.equal(schem.materials[0].count, 4);

  const legacy = parseLegacySchematic(buildSyntheticLegacySchematic());
  assert.deepEqual(legacy.size, [2, 1, 2]);
  assert.equal(legacy.totalBlocks, 3);

  const jsonBytes = new TextEncoder().encode(
    JSON.stringify({
      size: [3, 2, 3],
      blocks: [
        { x: 0, y: 0, z: 0, blockId: 'minecraft:oak_planks' },
        { x: 1, y: 0, z: 0, blockId: 'minecraft:glass' },
        { x: 2, y: 1, z: 2, blockId: 'minecraft:lantern' },
      ],
    })
  );
  const jsonStruct = parseBlueprintJson(jsonBytes);
  assert.equal(jsonStruct.totalBlocks, 3);
  assert.equal(jsonStruct.materials.length, 3);
});

test('4. Compiled THE_GIANT_WARDEN_UNIVERSAL.mcpack & .mcaddon integrity, custom item/entity, Molang depth & JS syntax', () => {
  assert.ok(existsSync(OUT_MCPACK), 'THE_GIANT_WARDEN_UNIVERSAL.mcpack must exist on disk');
  assert.ok(existsSync(OUT_MCADDON), 'THE_GIANT_WARDEN_UNIVERSAL.mcaddon must exist on disk');

  const rpZip = unzipSync(new Uint8Array(readFileSync(OUT_MCPACK)));
  const decoder = new TextDecoder('utf-8');

  // Every JSON file inside .mcpack must parse cleanly without errors
  const jsonFiles = Object.keys(rpZip).filter((k) => k.endsWith('.json'));
  assert.ok(jsonFiles.length >= 10, `Expected >=10 JSON files, got ${jsonFiles.length}`);
  for (const jf of jsonFiles) {
    assert.doesNotThrow(() => JSON.parse(decoder.decode(rpZip[jf])), `Invalid JSON in ${jf}`);
  }

  // Fresh unique UUIDs (must NOT collide with original THE GIANT WARDEN UUID 3aa2fbfb-...) and HoloCraft Architect v7.0.0 version
  const rpManifest = JSON.parse(decoder.decode(rpZip['manifest.json']));
  assert.notEqual(
    rpManifest.header.uuid,
    '3aa2fbfb-137a-45ae-80a5-edbb5ccbc873',
    'RP UUID must be unique so it does not collide with original Warden pack'
  );
  assert.equal(rpManifest.header.name, 'HoloCraft Architect [RP]');
  assert.deepEqual(rpManifest.header.version, [7, 6, 0], 'RP version must be 7.6.0');
  assert.equal(rpManifest.subpacks, undefined, 'Legacy punch_to_activate subpacks must be completely removed');

  // Verify bespoke HoloCraft Architect pack_icon.png replaces old Warden icon
  const origWardenZip = unzipSync(new Uint8Array(readFileSync(BACKUP_WARDEN)));
  const rpPackIcon = rpZip['pack_icon.png'];
  assert.ok(rpPackIcon && rpPackIcon.length > 500, 'RP pack_icon.png must exist');
  assert.deepEqual(Array.from(rpPackIcon.subarray(0, 4)), [137, 80, 78, 71]);
  assert.notDeepEqual(
    Array.from(rpPackIcon),
    Array.from(origWardenZip['pack_icon.png'] ?? []),
    'pack_icon.png must be the new bespoke HoloCraft Architect emblem, not the old Warden icon'
  );

  // Verify preview PNGs, custom Blueprint Builder + Holo Control Stick 16x16 item PNGs, AND all v7.0 custom UI PNGs
  for (const pngPath of [
    'textures/blueprints/the_giant_warden.png',
    'textures/blueprints/fallen_angel_statue.png',
    'textures/items/blueprint_builder.png',
    'textures/items/holo_stick.png',
    'textures/ui/ubp/panel_bg.png',
    'textures/ui/ubp/header_bg.png',
    'textures/ui/ubp/body_card.png',
    'textures/ui/ubp/btn_normal.png',
    'textures/ui/ubp/btn_hover.png',
    'textures/ui/ubp/btn_pressed.png',
    'textures/ui/ubp/icon_slot.png',
    'textures/ui/ubp/close_btn.png',
    'textures/ui/ubp/icon_library.png',
    'textures/ui/ubp/icon_creative.png',
    'textures/ui/ubp/icon_controls.png',
    'textures/ui/ubp/icon_guide.png',
    'textures/ui/ubp/icon_undo.png',
    'textures/ui/ubp/icon_ground.png',
    'textures/ui/ubp/icon_autolayer.png',
    'textures/ui/ubp/icon_fix.png',
  ]) {
    const png = rpZip[pngPath];
    assert.ok(png && png.length > 80, `Missing or empty PNG: ${pngPath}`);
    assert.deepEqual(Array.from(png.subarray(0, 4)), [137, 80, 78, 71]);
  }

  // Verify ALL legacy Warden Armor-Stand / Leather / Flint / HUD / subpack / glyph overrides are COMPLETELY REMOVED!
  for (const removedLegacyPath of [
    'entity/armor_stand.entity.json',
    'subpacks/punch_to_activate/entity/armor_stand.entity.json',
    'render_controllers/player.render_controllers.json',
    'render_controllers/armor_stand.hologram.render_controllers.json',
    'animation_controllers/armor_stand.hologram.animation_controllers.json',
    'animations/armor_stand.hologram.animation.json',
    'ui/hud_screen.json',
    'font/glyph_E2.png',
    'font/glyph_E3.png',
    'textures/items/dye_powder_white_new_toggle_tint.png',
    'textures/ui/ubp/hud_frame.png',
    'textures/ui/ubp/icon_hud.png',
  ]) {
    assert.equal(rpZip[removedLegacyPath], undefined, `Legacy file must be removed: ${removedLegacyPath}`);
  }
  assert.ok(
    !Object.keys(rpZip).some((k) => k.startsWith('subpacks/') || k.startsWith('textures/items/~')),
    'No legacy subpacks/ or ~item overrides may remain in RP'
  );

  // Verify Custom Bedrock JSON UI ui/server_form.json (HoloCraft Architect v7.0 menus with fixed pixel dimensions!)
  assert.ok(rpZip['ui/server_form.json'], 'ui/server_form.json must exist for Custom UI');
  const serverFormRaw = decoder.decode(rpZip['ui/server_form.json']);
  const serverForm = JSON.parse(serverFormRaw);
  assert.equal(serverForm.namespace, 'server_form');
  assert.ok(serverForm.long_form, 'ui/server_form.json must override long_form');
  assert.ok(serverForm.ubp_custom_dialog, 'ui/server_form.json must define ubp_custom_dialog');
  assert.ok(serverForm.ubp_dynamic_button, 'ui/server_form.json must define ubp_dynamic_button');
  // CRITICAL REGRESSION GUARD: main_screen_content has size [0, 0], so long_form & ubp_window MUST use numeric pixel [w, h]!
  assert.ok(
    Array.isArray(serverForm.long_form.size) &&
      typeof serverForm.long_form.size[0] === 'number' &&
      serverForm.long_form.size[0] >= 240 &&
      typeof serverForm.long_form.size[1] === 'number' &&
      serverForm.long_form.size[1] >= 190,
    `long_form.size must be explicit numeric pixel dimensions >= [240, 190], got ${JSON.stringify(serverForm.long_form.size)}`
  );
  const ubpWindow = serverForm.ubp_custom_dialog.controls?.[0]?.ubp_window;
  assert.ok(ubpWindow, 'ubp_custom_dialog must contain ubp_window');
  assert.ok(
    Array.isArray(ubpWindow.size) &&
      typeof ubpWindow.size[0] === 'number' &&
      ubpWindow.size[0] >= 240 &&
      typeof ubpWindow.size[1] === 'number' &&
      ubpWindow.size[1] >= 190,
    `ubp_window.size must be explicit numeric pixels >= [240, 190], got ${JSON.stringify(ubpWindow.size)}`
  );
  assert.equal(ubpWindow.max_size, undefined, 'ubp_window must NOT use percentage max_size against [0, 0] parent');
  assert.ok(serverFormRaw.includes('"target_property_name": "#text"'), 'Header title must bind target_property_name "#text"');
  assert.ok(serverFormRaw.includes('button.form_button_click'), 'Custom buttons must bind button.form_button_click');
  assert.ok(serverFormRaw.includes('collection_details'), 'Custom buttons must bind collection_details');
  assert.ok(serverFormRaw.includes('textures/ui/ubp/panel_bg'), 'Custom dialog must use 9-slice panel_bg');

  // Verify clean item_texture.json registers ONLY our two custom items (NO vanilla leather/arrow/stick overrides!)
  const itemTex = JSON.parse(decoder.decode(rpZip['textures/item_texture.json']));
  assert.deepEqual(Object.keys(itemTex.texture_data).sort(), ['ubp_blueprint_builder', 'ubp_holo_stick']);
  assert.equal(itemTex.texture_data.ubp_blueprint_builder?.textures, 'textures/items/blueprint_builder');
  assert.equal(itemTex.texture_data.ubp_holo_stick?.textures, 'textures/items/holo_stick');

  // Verify Warden geometry keeps ONLY hologram_0 with >= 512 symmetric RenderDragon-safe bounds
  const geoJson = JSON.parse(decoder.decode(rpZip['models/entity/armor_stand.hologram.geo.json']));
  assert.equal(geoJson['minecraft:geometry'].length, 1, 'armor_stand.hologram.geo.json should contain only preserved Warden hologram_0');
  const wardenGeo = geoJson['minecraft:geometry'][0];
  assert.equal(wardenGeo.description.identifier, 'geometry.armor_stand.hologram_0');
  assert.ok(wardenGeo.description.visible_bounds_width >= 512, 'Warden visible_bounds_width must be >= 512');
  assert.ok(wardenGeo.description.visible_bounds_height >= 512, 'Warden visible_bounds_height must be >= 512');
  assert.deepEqual(wardenGeo.description.visible_bounds_offset, [0, 0, 0], 'Warden visible_bounds_offset must be [0, 0, 0]');
  assert.equal(wardenGeo.bones[0].name, 'ubp_world_anchor', 'Warden must have ubp_world_anchor root bone');
  assert.equal(wardenGeo.bones[1].parent, 'ubp_world_anchor', 'Warden hologram_alignment_wrapper must parent to ubp_world_anchor');

  // Verify BOTH solid and translucent hologram materials include DisableCulling so walking inside NEVER hides walls!
  const mats = JSON.parse(decoder.decode(rpZip['materials/entity.material']));
  assert.ok(mats.materials['holoprint_solid:entity_alphatest'], 'holoprint_solid:entity_alphatest must be defined');
  assert.ok(
    mats.materials['holoprint_solid:entity_alphatest']['+states']?.includes('DisableCulling'),
    'holoprint_solid must include DisableCulling so walking inside never hides walls'
  );
  assert.ok(
    mats.materials['holoprint_hologram:entity_alphablend']['+states']?.includes('DisableCulling'),
    'holoprint_hologram must also include DisableCulling so translucent mode never disappears inside'
  );

  // Verify dedicated ubp:hologram unified single-entity per-material REAL VANILLA TEXTURE geometry file + bounds + single-block geometry
  assert.ok(rpZip['models/entity/ubp.hologram.geo.json'], 'ubp.hologram.geo.json must exist');
  const ubpGeo = JSON.parse(decoder.decode(rpZip['models/entity/ubp.hologram.geo.json']));
  assert.equal(
    ubpGeo['minecraft:geometry'].length,
    11,
    `Expected 11 geometries (1 bounds + 1 single_block + 9 Fallen Angel vanilla block materials), got ${ubpGeo['minecraft:geometry'].length}`
  );
  const boundsGeo = ubpGeo['minecraft:geometry'][0];
  assert.equal(boundsGeo.description.identifier, 'geometry.ubp.hologram_bounds');
  assert.ok(boundsGeo.description.visible_bounds_width >= 512, 'hologram_bounds width must be >= 512');
  assert.ok(boundsGeo.description.visible_bounds_height >= 512, 'hologram_bounds height must be >= 512');
  assert.deepEqual(boundsGeo.description.visible_bounds_offset, [0, 0, 0]);

  const singleBlockGeo = ubpGeo['minecraft:geometry'][1];
  assert.equal(singleBlockGeo.description.identifier, 'geometry.ubp.single_block');
  assert.ok(singleBlockGeo.description.visible_bounds_width >= 512, 'single_block width must be >= 512');
  assert.ok(singleBlockGeo.description.visible_bounds_height >= 512, 'single_block height must be >= 512');
  assert.deepEqual(singleBlockGeo.description.visible_bounds_offset, [0, 0, 0]);
  const sbBone = singleBlockGeo.bones.find((b: { name: string }) => b.name === 'sb_cube');
  assert.ok(sbBone, 'geometry.ubp.single_block must define sb_cube bone');
  assert.equal(sbBone.poly_mesh.positions.length, 8, 'sb_cube must have 8 vertices');
  assert.equal(sbBone.poly_mesh.polys.length, 6, 'sb_cube must have 6 full cube faces');

  const materialGeos = ubpGeo['minecraft:geometry'].slice(2);
  let totalMaterialVerts = 0;
  let totalMaterialPolys = 0;
  for (const mGeo of materialGeos) {
    const qVerts = mGeo.bones.reduce(
      (sum: number, b: { poly_mesh?: { positions?: unknown[] } }) => sum + (b.poly_mesh?.positions?.length ?? 0),
      0
    );
    const qPolys = mGeo.bones.reduce(
      (sum: number, b: { poly_mesh?: { polys?: unknown[] } }) => sum + (b.poly_mesh?.polys?.length ?? 0),
      0
    );
    assert.ok(qVerts > 0 && qVerts < 65535, `Each material geometry must be < 65535 verts, got ${qVerts}`);
    assert.equal(qPolys, (qVerts / 8) * 6, 'Every block MUST emit all 6 faces (exact Warden 6.0 faces/block)');
    assert.equal(mGeo.description.texture_width, 16, 'Vanilla block geometry must use 16x16 texture_width');
    assert.equal(mGeo.description.texture_height, 16, 'Vanilla block geometry must use 16x16 texture_height');
    assert.ok(mGeo.description.visible_bounds_width >= 512, 'visible_bounds_width must be >= 512');
    assert.ok(mGeo.description.visible_bounds_height >= 512, 'visible_bounds_height must be >= 512');
    assert.deepEqual(mGeo.description.visible_bounds_offset, [0, 0, 0], 'visible_bounds_offset must be symmetric [0, 0, 0]');
    totalMaterialVerts += qVerts;
    totalMaterialPolys += qPolys;
  }
  assert.equal(totalMaterialVerts, 19173 * 8, 'ALL 19,173 Fallen Angel blocks rendered individually (8 verts/block, ZERO skipped interior blocks)');
  assert.equal(totalMaterialPolys, 19173 * 6, 'ALL 19,173 Fallen Angel blocks emit full 6-sided cubes (115,038 quads)');

  // Verify dedicated ubp:hologram client entity binds default bounds geometry, enable_attachables, and REAL vanilla textures/blocks/*
  const holoClientEnt = JSON.parse(decoder.decode(rpZip['entity/hologram.entity.json']));
  const holoDesc = holoClientEnt['minecraft:client_entity'].description;
  assert.equal(holoDesc.identifier, 'ubp:hologram');
  assert.equal(holoDesc.geometry.default, 'geometry.ubp.hologram_bounds', 'Client entity MUST bind geometry.default for RenderDragon frustum bounds');
  assert.equal(holoDesc.enable_attachables, true);
  assert.equal(holoDesc.textures.v_smooth_stone, 'textures/blocks/stone_slab_top');
  assert.equal(holoDesc.textures.v_polished_andesite, 'textures/blocks/stone_andesite_smooth');
  assert.equal(holoDesc.textures.v_polished_blackstone, 'textures/blocks/polished_blackstone');
  assert.equal(holoDesc.textures.v_polished_blackstone_bricks, 'textures/blocks/polished_blackstone_bricks');
  assert.equal(holoDesc.textures.v_cracked_stone_bricks, 'textures/blocks/stonebrick_cracked');
  assert.equal(holoDesc.textures.v_polished_diorite, 'textures/blocks/stone_diorite_smooth');
  assert.equal(holoDesc.textures.v_basalt, 'textures/blocks/basalt_side');
  assert.equal(holoDesc.textures.v_polished_basalt, 'textures/blocks/polished_basalt_side');
  assert.equal(holoDesc.textures.v_ochre_froglight, 'textures/blocks/ochre_froglight_side');
  assert.ok(
    !Object.keys(holoDesc.textures).some((k) => k.startsWith('hologram_s1_')),
    'ubp:hologram must NOT use procedural atlas textures for imported builds'
  );

  // Verify render controllers include single-block controller + Warden controller + per-material real-texture controllers
  const holoRc = JSON.parse(decoder.decode(rpZip['render_controllers/ubp.hologram.render_controllers.json']));
  assert.ok(holoRc.render_controllers['controller.render.ubp.single_block'], 'Single-block render controller must exist');
  assert.ok(
    holoRc.render_controllers['controller.render.ubp.single_block'].arrays?.textures?.['Array.sb_textures']?.length >= 13,
    'Array.sb_textures must cover all unique materials across Warden & Fallen Angel'
  );
  assert.ok(holoRc.render_controllers['controller.render.ubp.hologram_warden'], 'Warden render controller must exist');
  const rcKeys = Object.keys(holoRc.render_controllers);
  assert.equal(rcKeys.length, materialGeos.length + 2, 'One render controller per material geometry + Warden + single_block');
  assert.equal(
    holoDesc.render_controllers.length,
    rcKeys.length,
    'Client entity must attach every render controller'
  );

  // Verify World-Locked pre_animation (`q.position(0/1/2)` + `q.body_y_rotation`) on client entity
  const preAnimRaw = JSON.stringify(holoDesc.scripts?.pre_animation ?? []);
  assert.ok(preAnimRaw.includes('q.position(0)'), 'pre_animation must read real-time q.position(0)');
  assert.ok(preAnimRaw.includes('q.position(1)'), 'pre_animation must read real-time q.position(1)');
  assert.ok(preAnimRaw.includes('q.position(2)'), 'pre_animation must read real-time q.position(2)');
  assert.ok(preAnimRaw.includes('q.body_y_rotation'), 'pre_animation must cancel q.body_y_rotation');
  assert.ok(preAnimRaw.includes("q.property('ubp:ox_hi')"), 'pre_animation must reconstruct world target X from ox_hi/ox_lo');

  // Verify World-Locked bone alignment (`ubp_world_anchor` translates, child `hologram_alignment_wrapper` rotates!) & instant layer + sb_cube animations
  const holoAnimRaw = decoder.decode(rpZip['animations/ubp.hologram.animation.json']);
  const holoAnim = JSON.parse(holoAnimRaw);
  assert.ok(holoAnim.animations['animation.ubp.hologram.layers'].bones.l_133, 'Instant layer animation covers layer 133');
  assert.deepEqual(
    holoAnim.animations['animation.ubp.hologram.align'].bones.ubp_world_anchor.position,
    ['v.ubp_bx', 'v.ubp_by', 'v.ubp_bz'],
    'ubp_world_anchor must apply real-time client-computed world-lock translation'
  );
  assert.deepEqual(
    holoAnim.animations['animation.ubp.hologram.align'].bones.hologram_alignment_wrapper.position,
    [0, 0, 0],
    'hologram_alignment_wrapper must stay at [0, 0, 0] and only rotate'
  );
  assert.deepEqual(
    holoAnim.animations['animation.ubp.hologram.align'].bones.sb_cube?.position,
    ["-16 * q.property('ubp:sb_x')", "16 * q.property('ubp:sb_y')", "16 * q.property('ubp:sb_z')"],
    'sb_cube bone must translate to exact single-block local voxel coordinates'
  );
  assert.ok(
    holoAnimRaw.includes('180 - q.body_y_rotation'),
    'hologram_alignment_wrapper must lock model North to World +X/+Z regardless of entity yaw'
  );

  // Verify .mcaddon contains BOTH RP and BP + Blueprint Builder + UNCRAFTABLE Holo Control Stick + custom entity + tiles + valid Script API main.js
  const addonZip = unzipSync(new Uint8Array(readFileSync(OUT_MCADDON)));
  for (const reqJson of [
    'UniversalBlueprint_BP/manifest.json',
    'UniversalBlueprint_BP/items/blueprint_builder.json',
    'UniversalBlueprint_BP/items/holo_stick.json',
    'UniversalBlueprint_BP/recipes/blueprint_builder.json',
    'UniversalBlueprint_BP/entities/hologram.json',
  ]) {
    assert.ok(addonZip[reqJson], `Missing required BP file: ${reqJson}`);
    assert.doesNotThrow(() => JSON.parse(decoder.decode(addonZip[reqJson])), `Invalid JSON in ${reqJson}`);
  }
  assert.equal(
    addonZip['UniversalBlueprint_BP/recipes/holo_stick.json'],
    undefined,
    'Holo Control Stick MUST be uncraftable (no recipe file allowed)'
  );
  const bpManifest = JSON.parse(decoder.decode(addonZip['UniversalBlueprint_BP/manifest.json']));
  assert.equal(bpManifest.header.name, 'HoloCraft Architect [BP]');
  assert.deepEqual(bpManifest.header.version, [7, 6, 0], 'BP version must be 7.6.0');

  // Verify expensive shaped Crafting Table recipe for Blueprint Builder book (4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book)
  const bpRecipe = JSON.parse(decoder.decode(addonZip['UniversalBlueprint_BP/recipes/blueprint_builder.json']));
  const shaped = bpRecipe['minecraft:recipe_shaped'];
  assert.ok(shaped, 'Blueprint Builder recipe must be minecraft:recipe_shaped');
  assert.deepEqual(shaped.pattern, ['DND', 'EBE', 'DND']);
  assert.equal(shaped.key.D.item, 'minecraft:diamond');
  assert.equal(shaped.key.N.item, 'minecraft:netherite_ingot');
  assert.equal(shaped.key.E.item, 'minecraft:ender_eye');
  assert.equal(shaped.key.B.item, 'minecraft:book');
  assert.equal(shaped.result.item, 'ubp:blueprint_builder');
  const bpPackIcon = addonZip['UniversalBlueprint_BP/pack_icon.png'];
  assert.ok(bpPackIcon && bpPackIcon.length > 500, 'BP pack_icon.png must exist');
  assert.deepEqual(Array.from(bpPackIcon), Array.from(rpPackIcon), 'BP and RP must share the bespoke HoloCraft Architect pack icon');

  // Verify Holo Control Stick item definition (hidden from Creative inventory, cannot break blocks in Creative, no offhand)
  const bpStick = JSON.parse(decoder.decode(addonZip['UniversalBlueprint_BP/items/holo_stick.json']));
  assert.equal(bpStick['minecraft:item'].description.identifier, 'ubp:holo_stick');
  assert.equal(bpStick['minecraft:item'].description.menu_category?.category, 'none');
  assert.equal(bpStick['minecraft:item'].components['minecraft:can_destroy_in_creative'], false);
  assert.equal(bpStick['minecraft:item'].components['minecraft:allow_off_hand'], false);

  // Verify Creative /structure load tiles (strictly <= 32x256x32) preserve 100% of blocks
  const wardenTileKeys = Object.keys(addonZip).filter((k) =>
    /^UniversalBlueprint_BP\/structures\/blueprints\/the_giant_warden_t\d+\.mcstructure$/.test(k)
  );
  assert.ok(wardenTileKeys.length >= 2 && wardenTileKeys.length <= 4, `Expected 2..4 <=32x256x32 tiles for Warden, got ${wardenTileKeys.length}`);
  let wardenTileBlockSum = 0;
  for (const tk of wardenTileKeys) {
    const tStruct = parseMcStructure(addonZip[tk]);
    assert.ok(tStruct.size[0] <= 32 && tStruct.size[1] <= 256 && tStruct.size[2] <= 32, `Tile ${tk} exceeds 32x256x32`);
    wardenTileBlockSum += tStruct.totalBlocks;
  }
  assert.equal(wardenTileBlockSum, 3802, 'Sum of blocks across all Warden Creative tiles must equal 3,802');

  const angelTileKeys = Object.keys(addonZip).filter((k) =>
    /^UniversalBlueprint_BP\/structures\/blueprints\/fallen_angel_statue_t\d+\.mcstructure$/.test(k)
  );
  assert.ok(
    angelTileKeys.length >= 10 && angelTileKeys.length <= 15,
    `Fallen Angel (136x134x72) should split cleanly into 10..15 non-empty <=32x256x32 tiles, got ${angelTileKeys.length}`
  );
  let angelTileBlockSum = 0;
  for (const tk of angelTileKeys) {
    const tStruct = parseMcStructure(addonZip[tk]);
    assert.ok(tStruct.size[0] <= 32 && tStruct.size[1] <= 256 && tStruct.size[2] <= 32, `Tile ${tk} exceeds 32x256x32`);
    angelTileBlockSum += tStruct.totalBlocks;
  }
  assert.equal(angelTileBlockSum, 19173, 'Sum of blocks across all Fallen Angel Creative tiles must equal 19,173');

  const bpItem = JSON.parse(decoder.decode(addonZip['UniversalBlueprint_BP/items/blueprint_builder.json']));
  assert.equal(bpItem['minecraft:item'].description.identifier, 'ubp:blueprint_builder');
  const bpEnt = JSON.parse(decoder.decode(addonZip['UniversalBlueprint_BP/entities/hologram.json']));
  assert.equal(bpEnt['minecraft:entity'].description.identifier, 'ubp:hologram');
  assert.equal(bpEnt['minecraft:entity'].description.properties['ubp:structure_index'].client_sync, true);
  assert.equal(bpEnt['minecraft:entity'].description.properties['ubp:layer_mode'].default, 1, 'Default layer_mode must be 1 (Cumulative Full up to Y)');
  assert.equal(bpEnt['minecraft:entity'].description.properties['ubp:visible'].default, false, 'Default ubp:visible must be false to prevent 1-frame (0,0,0) spawn flash');
  assert.equal(bpEnt['minecraft:entity'].description.properties['ubp:opacity_index'].default, 5, 'Default opacity_index must be 5 (90% crisp holographic translucency)');
  assert.equal(bpEnt['minecraft:entity'].description.properties['ubp:show_tint'].default, true, 'Default ubp:show_tint must be true (cool blue hologram tint)');
  for (const prop of ['ubp:ox_hi', 'ubp:ox_lo', 'ubp:oy', 'ubp:oz_hi', 'ubp:oz_lo', 'ubp:sb_mat', 'ubp:sb_x', 'ubp:sb_y', 'ubp:sb_z']) {
    assert.equal(
      bpEnt['minecraft:entity'].description.properties[prop]?.client_sync,
      true,
      `Synced entity property ${prop} must have client_sync: true`
    );
  }
  assert.equal(bpEnt['minecraft:entity'].description.properties['ubp:sb_mat'].default, -1);
  assert.ok(
    bpEnt['minecraft:entity'].components['minecraft:collision_box'].width <= 0.01,
    'Hologram collision_box must be tiny (<= 0.01) so it never blocks crosshair or block placement'
  );
  assert.equal(bpEnt['minecraft:entity'].components['minecraft:physics'].has_collision, false);
  assert.ok(bpEnt['minecraft:entity'].components['minecraft:persistent'], 'ubp:hologram must have minecraft:persistent');

  const bpScript = decoder.decode(addonZip['UniversalBlueprint_BP/scripts/main.js']);
  for (const token of [
    '@minecraft/server',
    '@minecraft/server-ui',
    'ItemLockMode',
    'EquipmentSlot',
    'GameMode',
    'BlockPermutation',
    'ubp:blueprint_builder',
    'ubp:holo_stick',
    'ubp:hologram',
    'ubp:world_state_v7',
    'ubp:prog_',
    'ubp_uid:',
    'UI_TAG',
    'buildProgressBar',
    'splitCoord1024',
    'computeCameraAnchorPos',
    'syncOriginPropertiesToEntity',
    'spawnEntityZeroGlitch',
    'syncWorldLockedAnchor',
    'ACTIVE_ANCHOR_SWAPS',
    'ANCHOR_AREA_COORDS',
    'raycastPlayerCrosshairBlock',
    'showActionBarToast',
    'toggle_slice_mode',
    'toggle_crosshair',
    'STICK_WEAKNESS_PLAYERS',
    'ensureAnchorTickingArea',
    'removeAnchorTickingArea',
    'createLockedHoloStick',
    'syncPlayerHoloStick',
    'syncAllPlayersHoloStick',
    'rotatePermutation',
    'relocateHologramWithPlacedBlocks',
    'prevOrigin',
    'checkAndAutoAdvanceLayer',
    'navigateToNextTargetBlock',
    'snapHologramToGround',
    'fixAllWrongBlocksCreative',
    'giveMaterialsKitCreative',
    'computeLayerMaterialCounts',
    'verifyAndRestoreInstance',
    'saveInstanceProgress',
    'loadInstanceProgress',
    'rebindPlayerInstances',
    'playerLeave',
    'playerPlaceBlock',
    'playerBreakBlock',
    'playerInteractWithBlock',
    'playerInteractWithEntity',
    'entityHurt',
    'entitySpawn',
    'decodeBase64',
    'spawnIndependentHologram',
    'creativeInstantBuild',
    'waitForAreaLoaded',
    'placeTileVoxelsDirectly',
    'textures/ui/ubp/icon_library',
    'textures/ui/ubp/icon_guide',
    'textures/ui/ubp/icon_undo',
    'textures/ui/ubp/icon_ground',
    'textures/ui/ubp/icon_autolayer',
    'textures/ui/ubp/icon_fix',
    'textures/blocks/stone_slab_top',
    'textures/blocks/polished_blackstone_bricks',
    'textures/blocks/huge_fungus/stripped_warped_stem_side',
    'mode_layer_by_layer',
    'mode_block_by_block',
    'mode_easy_build',
    'syncSingleBlockPropertiesToEntity',
    'findFirstIncompleteLayer',
    'findNextSingleBlockForInstance',
    'applyBuildModePropertiesToInstance',
    'syncInstanceBuildModeState',
    'consumeInventoryBlockItem',
    'tryEasyBuildAutoPlace',
    'executeEasyBuildPlace',
    'equipBlockToSelectedSlot',
    'isProtectedInventoryItem',
    'getLayerCompletionStatus',
    'findNextIncompleteLayerFrom',
    'EASY_BUILD_IN_FLIGHT',
    'FACING_DIRECTIONS',
    'computeInPlaceRotateOrigin',
    'formatBlockStorage',
    'openAllBlocksScreen',
    'rotate_in_place',
    'all_blocks',
    'v75BlueTintInit',
    'enterWaitMode',
    'resumeFromWaitMode',
    'wait_pause',
    'resume_from_wait',
    "I'm ready",
    'Fallen Angel Statue',
    'THE GIANT WARDEN',
  ]) {
    assert.ok(bpScript.includes(token), `BP script missing required v7.6 symbol/token: ${token}`);
  }
  const bpCodeOnly = bpScript.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!bpScript.includes('updatePlayerHud'), 'Right-side HUD updatePlayerHud must be completely removed');
  assert.ok(!bpScript.includes('setTitle('), 'onScreenDisplay.setTitle must not be called');
  assert.ok(!bpScript.includes('rotate_cw'), 'Legacy rotate_cw button must be removed and replaced by rotate_in_place');
  assert.ok(!bpScript.includes('rotate_ccw'), 'Legacy rotate_ccw button must be removed and replaced by rotate_in_place');
  assert.ok(!bpScript.includes('face_dir'), 'Legacy face_dir button must be removed and replaced by rotate_in_place');
  assert.ok(!bpScript.includes('facePlayerDirection'), 'Legacy facePlayerDirection helper must be removed');
  assert.ok(!bpCodeOnly.includes('ent.teleport('), 'Anchor entity must NEVER call ent.teleport() (zero-glitch seamless swap prevents teleport lerp!)');
  assert.ok(!bpCodeOnly.includes('ent.setRotation('), 'Anchor entity must NEVER call ent.setRotation() (prevents yaw lerp!)');

  // STRICT 100% ENGLISH CHECK: Assert ZERO Arabic characters anywhere inside the compiled add-on!
  const arabicRe = /[\u0600-\u06FF]/;
  for (const textPath of [
    'UniversalBlueprint_BP/scripts/main.js',
    'UniversalBlueprint_BP/manifest.json',
    'UniversalBlueprint_RP/manifest.json',
    'UniversalBlueprint_RP/texts/en_US.lang',
    'UniversalBlueprint_RP/ui/server_form.json',
    'UniversalBlueprint_RP/blueprint_library/registry.json',
  ]) {
    const content = decoder.decode(addonZip[textPath]);
    assert.ok(!arabicRe.test(content), `Found unexpected Arabic text inside ${textPath}`);
  }

  // Validate JS syntax of main.js
  const syntaxCheckBody = bpScript.replace(/^import\s+.*?;$/gm, '');
  assert.doesNotThrow(() => new Function(syntaxCheckBody), 'BP scripts/main.js must have valid JS syntax');

  // Verify embedded QuickJS decodeBase64 decodes all exact voxels losslessly for both Warden and Fallen Angel
  const extractMatch = bpScript.match(/const DEFAULT_BLUEPRINTS = (\[[\s\S]*?\]);/);
  assert.ok(extractMatch, 'Could not locate DEFAULT_BLUEPRINTS constant in scripts/main.js');
  const lookupMatch = bpScript.match(/const B64_LOOKUP = \([\s\S]*?\)\(\);/);
  assert.ok(lookupMatch, 'Could not locate B64_LOOKUP table in scripts/main.js');
  const decodeFnMatch = bpScript.match(/function decodeBase64\(b64\) \{[\s\S]*?\n\}/);
  assert.ok(decodeFnMatch, 'Could not locate decodeBase64 function in scripts/main.js');
  const evalHarness = new Function(
    `${lookupMatch[0]}\n${decodeFnMatch[0]}\nconst DEFAULT_BLUEPRINTS = ${extractMatch[1]};\nreturn { BLUEPRINTS: DEFAULT_BLUEPRINTS, decodeBase64 };`
  );
  const { BLUEPRINTS: embeddedBps, decodeBase64 } = evalHarness();
  assert.equal(embeddedBps.length, 2);
  for (const bp of embeddedBps) {
    // CRITICAL REGRESSION GUARD: Every blueprint spawns as 1 SINGLE unified entity at offset (0, 0) — ZERO distant quadrant chunk errors!
    assert.equal(bp.parts.length, 1, `${bp.name} must use 1 unified hologram entity (no distant quadrant splits)`);
    assert.equal(bp.parts[0].offsetX, 0, `${bp.name} unified hologram offsetX must be 0`);
    assert.equal(bp.parts[0].offsetZ, 0, `${bp.name} unified hologram offsetZ must be 0`);

    const rawBytes: Uint8Array = decodeBase64(bp.voxelsB64);
    assert.equal(rawBytes.length, bp.totalBlocks * 4, `Decoded voxel byte length mismatch for ${bp.name}`);
    const [sx, sy, sz] = bp.size;
    for (let i = 0; i < rawBytes.length; i += 4) {
      const vx = rawBytes[i];
      const vy = rawBytes[i + 1];
      const vz = rawBytes[i + 2];
      const mi = rawBytes[i + 3];
      assert.ok(vx < sx && vy < sy && vz < sz, `Voxel coords out of bounds in ${bp.name}`);
      assert.ok(mi < bp.materials.length, `Material index out of bounds in ${bp.name}`);
    }
  }
});

test('5. Adding a 3rd build and deleting build #2 leaves build #1 (Warden) & #3 completely intact', () => {
  const originalBytes = new Uint8Array(readFileSync(BACKUP_WARDEN));
  const warden = parseHoloprintBytes(originalBytes, 'THE GIANT WARDEN.holoprint.mcpack', {
    customName: 'THE GIANT WARDEN',
    category: 'Statues',
    isOriginalWarden: true,
  });
  warden.metadata.id = 'the_giant_warden';

  const angel = parseHoloprintBytes(new Uint8Array(readFileSync(BACKUP_LITEMATIC)), 'ChDqfBXeGvARbmdz.litematic', {
    customName: 'Fallen Angel Statue',
    category: 'Statues',
  });
  angel.metadata.id = 'fallen_angel_statue';

  const watchtower = parseHoloprintBytes(buildSyntheticSpongeSchem(), 'watchtower.schem', {
    customName: 'Stone Watchtower',
    category: 'Towers',
  });
  watchtower.metadata.id = 'stone_watchtower';

  // Compile with 3 builds
  const threeBuilds = compileUniversalBedrockPacks(originalBytes, [warden, angel, watchtower]);
  assert.equal(threeBuilds.summary.structureCount, 3);
  assert.equal(threeBuilds.summary.totalBlocksAllBuilds, 3802 + 19173 + 6);

  // Delete middle build (angel) and recompile — Warden & Watchtower must remain unaffected
  const afterDelete = compileUniversalBedrockPacks(originalBytes, [warden, watchtower]);
  assert.equal(afterDelete.summary.structureCount, 2);
  assert.equal(afterDelete.summary.totalBlocksAllBuilds, 3802 + 6);
  const zip = unzipSync(afterDelete.mcpackBytes);
  const reg = JSON.parse(new TextDecoder('utf-8').decode(zip['blueprint_library/registry.json']));
  assert.deepEqual(
    reg.blueprints.map((b: { id: string }) => b.id),
    ['the_giant_warden', 'stone_watchtower']
  );
});

test('6. World-Lock q.position math stays 0.000-block locked across all yaws, negative coords & 1,000+ block distances', () => {
  // Verify Bedrock forward projection from (bx, by, bz) back to world coordinates:
  // In Bedrock at body yaw Y:
  //   world_dx = (bx / 16) * cos(Y) + (bz / 16) * sin(Y)
  //   world_dy = (by / 16)
  //   world_dz = (bx / 16) * sin(Y) - (bz / 16) * cos(Y)
  const testCases = [
    { target: { x: 13.5, y: -60, z: 22.5 }, entity: { x: 13.5, y: -60, z: 22.5 }, label: 'co-located origin' },
    { target: { x: 13.5, y: -60, z: 22.5 }, entity: { x: 1013.5, y: 120, z: -977.5 }, label: '1,414 blocks away' },
    { target: { x: -512.5, y: 64, z: -1536.5 }, entity: { x: 789.37, y: 185.2, z: 463.81 }, label: '2,389 blocks away w/ fractional mid-teleport coords' },
    { target: { x: 0.5, y: 0, z: 0.5 }, entity: { x: -1250.75, y: 240.125, z: 2500.25 }, label: '2,800 blocks away negative/positive mixed' },
  ];
  const yaws = [0, 90, 180, 270, 37.5, -123.4];

  for (const tc of testCases) {
    for (const yaw of yaws) {
      const { bx, by, bz } = computeWorldLockedBoneOffset(tc.target, tc.entity, yaw);
      const rad = (yaw * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const renderedX = tc.entity.x + (bx / 16) * cos + (bz / 16) * sin;
      const renderedY = tc.entity.y + by / 16;
      const renderedZ = tc.entity.z + (bx / 16) * sin - (bz / 16) * cos;

      assert.ok(
        Math.abs(renderedX - tc.target.x) < 1e-6,
        `X drift at ${tc.label}, yaw=${yaw}: got ${renderedX}, want ${tc.target.x}`
      );
      assert.ok(
        Math.abs(renderedY - tc.target.y) < 1e-6,
        `Y drift at ${tc.label}, yaw=${yaw}: got ${renderedY}, want ${tc.target.y}`
      );
      assert.ok(
        Math.abs(renderedZ - tc.target.z) < 1e-6,
        `Z drift at ${tc.label}, yaw=${yaw}: got ${renderedZ}, want ${tc.target.z}`
      );
    }
  }

  // Verify 1024-split coordinate encoding/reconstruction used for synced entity properties ubp:ox_hi/ox_lo & ubp:oz_hi/oz_lo
  for (const coord of [-30000000, -1025, -1024, -1500, -1, 0, 1, 1023, 1024, 1500, 25000000]) {
    const hi = Math.floor(coord / 1024);
    const lo = coord - hi * 1024;
    assert.ok(hi >= -30000 && hi <= 30000, `hi out of range for ${coord}: ${hi}`);
    assert.ok(lo >= 0 && lo <= 1023, `lo out of range for ${coord}: ${lo}`);
    assert.equal(hi * 1024 + lo, coord, `1024-split round-trip failed for ${coord}`);
  }
});

test('7. Smart Wand Layer -1/+1 (subtracts 1 layer from full shape) & Crosshair (+) 3D DDA Block Inspector', () => {
  // Layer -1 from Full Build (-1) MUST switch to Cumulative (mode=1) and subtract 1 top layer (maxLayer - 1)
  const maxLayer = 133;
  const s1 = stepLayerControl(-1, 0, maxLayer, -1);
  assert.deepEqual(s1, { layer: 132, layerMode: 1 }, 'Layer -1 from All Layers must show 0..132 (1 layer subtracted from full shape)');

  const s2 = stepLayerControl(s1.layer, s1.layerMode, maxLayer, -1);
  assert.deepEqual(s2, { layer: 131, layerMode: 1 }, 'Second Layer -1 must step down to 0..131');

  // Clamps cleanly at 0 (never jumps back to All Layers accidentally)
  const sFloor = stepLayerControl(0, 1, maxLayer, -1);
  assert.deepEqual(sFloor, { layer: 0, layerMode: 1 }, 'Layer -1 at Y=0 must stay at Y=0');

  // Layer +1 steps upward and restores Full Build (-1) when reaching the top
  const sUp1 = stepLayerControl(131, 1, maxLayer, 1);
  assert.deepEqual(sUp1, { layer: 132, layerMode: 1 });
  const sUpFull = stepLayerControl(132, 1, maxLayer, 1);
  assert.deepEqual(sUpFull, { layer: -1, layerMode: 1 }, 'Layer +1 from maxLayer-1 in Cumulative mode restores All Layers (-1)');

  // Layer +1 from All Layers starts cleanly at bottom layer 0
  const sStart = stepLayerControl(-1, 1, maxLayer, 1);
  assert.deepEqual(sStart, { layer: 0, layerMode: 1 });

  // Crosshair (+) 3D DDA Block Name Inspector across rotations, layer slicing & solid-wall occlusion
  const voxelGrid = new Map<string, string>([
    ['2,1,0', 'minecraft:smooth_stone'],
    ['2,3,0', 'minecraft:ochre_froglight'],
    ['0,1,4', 'minecraft:polished_blackstone_bricks'],
  ]);
  const makeInst = (rot: number, layer = -1, layerMode = 1) => ({
    uid: 'test_holo',
    origin: { x: 10, y: 64, z: 20 },
    rot,
    layer,
    layerMode,
    visible: true,
    size: [10, 10, 10] as [number, number, number],
    lookupMaterial: (lx: number, ly: number, lz: number) => voxelGrid.get(`${lx},${ly},${lz}`),
  });

  // Rot 0°: local (2,1,0) -> world (12, 65, 20). Aim straight +X from (8.5, 65.5, 20.5)
  const hit0 = raycastBlueprintVoxel(
    { x: 8.5, y: 65.5, z: 20.5 },
    { x: 1, y: 0, z: 0 },
    14,
    [makeInst(0)]
  );
  assert.equal(hit0?.materialId, 'minecraft:smooth_stone');
  assert.deepEqual([hit0?.wx, hit0?.wy, hit0?.wz], [12, 65, 20]);

  // Rot 90° CW: local (2,1,0) -> rotateForward(2,0,1) = (0, 2) -> world (10, 65, 22). Aim +Z from (10.5, 65.5, 18.5)
  const hit90 = raycastBlueprintVoxel(
    { x: 10.5, y: 65.5, z: 18.5 },
    { x: 0, y: 0, z: 1 },
    14,
    [makeInst(1)]
  );
  assert.equal(hit90?.materialId, 'minecraft:smooth_stone');
  assert.deepEqual([hit90?.wx, hit90?.wy, hit90?.wz], [10, 65, 22]);

  // Layer Slicer respect: slice at Y <= 2 hides ochre_froglight at Y=3!
  const hitSlicedOut = raycastBlueprintVoxel(
    { x: 8.5, y: 67.5, z: 20.5 },
    { x: 1, y: 0, z: 0 },
    14,
    [makeInst(0, 2, 1)]
  );
  assert.equal(hitSlicedOut, null, 'Sliced-off layers above Y=2 must NOT trigger crosshair hits');

  const hitVisibleInSlice = raycastBlueprintVoxel(
    { x: 8.5, y: 67.5, z: 20.5 },
    { x: 1, y: 0, z: 0 },
    14,
    [makeInst(0, 3, 1)]
  );
  assert.equal(hitVisibleInSlice?.materialId, 'minecraft:ochre_froglight');

  // Solid real-world wall in front blocks crosshair ray cleanly
  const hitBlocked = raycastBlueprintVoxel(
    { x: 8.5, y: 65.5, z: 20.5 },
    { x: 1, y: 0, z: 0 },
    14,
    [makeInst(0)],
    (wx, wy, wz) => wx === 10 && wy === 65 && wz === 20
  );
  assert.equal(hitBlocked, null, 'Solid non-hologram wall at X=10 must occlude hologram block behind it at X=12');
});

test('8. Holo Control Stick v7.3 Modes: Layer by Layer, Block by Block & Easy Build guards', () => {
  const voxels = [
    { x: 0, y: 0, z: 0, blockId: 'minecraft:smooth_stone' },
    { x: 1, y: 0, z: 0, blockId: 'minecraft:smooth_stone' },
    { x: 4, y: 0, z: 4, blockId: 'minecraft:polished_andesite' },
    { x: 0, y: 1, z: 0, blockId: 'minecraft:polished_blackstone' },
    { x: 1, y: 2, z: 1, blockId: 'minecraft:ochre_froglight' },
  ];
  const placed = new Set<string>();
  const isPlaced = (x: number, y: number, z: number) => placed.has(`${x},${y},${z}`);

  // Layer by Layer: starts at Y=0 -> advances to Y=1 when Y=0 completes -> advances to Y=2 -> returns -1 when 100% done
  assert.equal(findNextIncompleteLayer(voxels, 3, isPlaced), 0);
  placed.add('0,0,0');
  assert.equal(findNextIncompleteLayer(voxels, 3, isPlaced), 0);
  placed.add('1,0,0');
  placed.add('4,0,4');
  assert.equal(findNextIncompleteLayer(voxels, 3, isPlaced), 1);
  placed.add('0,1,0');
  assert.equal(findNextIncompleteLayer(voxels, 3, isPlaced), 2);
  placed.add('1,2,1');
  assert.equal(findNextIncompleteLayer(voxels, 3, isPlaced), -1, 'Completed blueprint must return -1');

  // Block by Block: bottom-to-top nearest-neighbor progression
  placed.clear();
  const b1 = findNextSingleBlockTarget(voxels, 3, isPlaced, null);
  assert.deepEqual(b1, voxels[0], 'First single block starts at lowest Y nearest origin');
  placed.add('0,0,0');

  const b2 = findNextSingleBlockTarget(voxels, 3, isPlaced, b1);
  assert.deepEqual(b2, voxels[1], 'Second single block picks adjacent neighbor (1,0,0) before distant (4,0,4)');
  placed.add('1,0,0');

  const b3 = findNextSingleBlockTarget(voxels, 3, isPlaced, b2);
  assert.deepEqual(b3, voxels[2], 'Third single block finishes Y=0 at (4,0,4)');
  placed.add('4,0,4');

  const b4 = findNextSingleBlockTarget(voxels, 3, isPlaced, b3);
  assert.deepEqual(b4, voxels[3], 'Fourth single block advances up to Y=1');
  placed.add('0,1,0');
  placed.add('1,2,1');
  assert.equal(findNextSingleBlockTarget(voxels, 3, isPlaced, b4), null, 'Returns null when 100% complete');

  // Easy Build placement safety guards
  const playerPos = { x: 10.5, y: 64, z: 10.5 };
  assert.deepEqual(
    canEasyBuildPlaceAt(playerPos, { x: 13, y: 64, z: 10 }, true, 9),
    { ok: true },
    'Replaceable block within 9 blocks and clear of player hitbox must be allowed'
  );
  assert.deepEqual(
    canEasyBuildPlaceAt(playerPos, { x: 13, y: 64, z: 10 }, false, 9),
    { ok: false, reason: 'not_replaceable' },
    'Non-replaceable existing block must not be overwritten'
  );
  assert.deepEqual(
    canEasyBuildPlaceAt(playerPos, { x: 25, y: 64, z: 10 }, true, 9),
    { ok: false, reason: 'too_far' },
    'Target beyond 9-block reach must be rejected'
  );
  assert.deepEqual(
    canEasyBuildPlaceAt(playerPos, { x: 10, y: 64, z: 10 }, true, 9),
    { ok: false, reason: 'player_inside' },
    'Target overlapping player body hitbox must be blocked to prevent self-suffocation'
  );
});

test('9. Strict Layer Completion Verifier (never finishes early) & Auto-Equip to Selected Hotbar Slot (v7.4)', () => {
  const voxels = [
    { x: 0, y: 0, z: 0, blockId: 'minecraft:smooth_stone' },
    { x: 1, y: 0, z: 0, blockId: 'minecraft:smooth_stone' },
    { x: 0, y: 1, z: 0, blockId: 'minecraft:polished_andesite' },
    { x: 1, y: 1, z: 0, blockId: 'minecraft:polished_andesite' },
    { x: 0, y: 2, z: 0, blockId: 'minecraft:ochre_froglight' },
  ];

  // World map storing { loaded, blockId, replaceable }
  const worldMap = new Map<string, { loaded: boolean; blockId?: string; replaceable?: boolean }>();
  const readWorld = (x: number, y: number, z: number) =>
    worldMap.get(`${x},${y},${z}`) ?? { loaded: true, blockId: 'minecraft:air', replaceable: true };

  // 1) Missing 1 block on Y=0 -> MUST stay on Y=0 (never complete early!)
  worldMap.set('0,0,0', { loaded: true, blockId: 'minecraft:smooth_stone', replaceable: false });
  const r1 = advanceLayerByLayerState(voxels, 3, 0, readWorld);
  assert.equal(r1.nextLayer, 0);
  assert.equal(r1.advanced, false);
  assert.equal(r1.status.placed, 1);
  assert.equal(r1.status.missing, 1);
  assert.equal(r1.status.complete, false);

  // 2) Wrong block on Y=0 -> MUST stay on Y=0!
  worldMap.set('1,0,0', { loaded: true, blockId: 'minecraft:dirt', replaceable: false });
  const rWrong = advanceLayerByLayerState(voxels, 3, 0, readWorld);
  assert.equal(rWrong.nextLayer, 0);
  assert.equal(rWrong.advanced, false);
  assert.equal(rWrong.status.wrong, 1);

  // 3) Unloaded chunk on Y=0 -> MUST stay on Y=0 (never treat unloaded as placed!)
  worldMap.set('1,0,0', { loaded: false });
  const rUnloaded = advanceLayerByLayerState(voxels, 3, 0, readWorld);
  assert.equal(rUnloaded.nextLayer, 0);
  assert.equal(rUnloaded.advanced, false);
  assert.equal(rUnloaded.status.unloaded, 1);

  // 4) Complete Y=0 -> advances strictly to Y=1!
  worldMap.set('1,0,0', { loaded: true, blockId: 'minecraft:smooth_stone', replaceable: false });
  const rAdv1 = advanceLayerByLayerState(voxels, 3, 0, readWorld);
  assert.equal(rAdv1.nextLayer, 1);
  assert.equal(rAdv1.advanced, true);
  assert.equal(rAdv1.completedAll, false);

  // 5) CRITICAL REGRESSION GUARD: While building Y=1 (1 of 2 placed), even if a block on Y=0 breaks,
  //    MUST stay on Y=1 and NEVER falsely yell "Layer 1 complete!" or make Y=1 disappear!
  worldMap.set('0,0,0', { loaded: true, blockId: 'minecraft:air', replaceable: true });
  worldMap.set('0,1,0', { loaded: true, blockId: 'minecraft:polished_andesite', replaceable: false });
  const rStay1 = advanceLayerByLayerState(voxels, 3, 1, readWorld);
  assert.equal(rStay1.nextLayer, 1, 'Must stay on Layer 1 while Layer 1 still has 1 block missing');
  assert.equal(rStay1.advanced, false);
  assert.equal(evaluateLayerCompletion(voxels, 1, readWorld).complete, false);

  // 6) Finish Y=1 -> advances strictly forward to Y=2!
  worldMap.set('1,1,0', { loaded: true, blockId: 'minecraft:polished_andesite', replaceable: false });
  const rAdv2 = advanceLayerByLayerState(voxels, 3, 1, readWorld);
  assert.equal(rAdv2.nextLayer, 2);
  assert.equal(rAdv2.advanced, true);

  // 7) Finish Y=2 while Y=0 still has 1 broken block -> wraps back to Y=0 instead of false 100% complete!
  worldMap.set('0,2,0', { loaded: true, blockId: 'minecraft:ochre_froglight', replaceable: false });
  const rWrap = advanceLayerByLayerState(voxels, 3, 2, readWorld);
  assert.equal(rWrap.nextLayer, 0);
  assert.equal(rWrap.completedAll, false);

  // 8) Fix Y=0 -> now 100% complete!
  worldMap.set('0,0,0', { loaded: true, blockId: 'minecraft:smooth_stone', replaceable: false });
  const rAllDone = advanceLayerByLayerState(voxels, 3, 0, readWorld);
  assert.equal(rAllDone.completedAll, true);
  assert.equal(rAllDone.nextLayer, -1);

  // Selected Hotbar Slot Auto-Equip Planner tests
  const bpMats = new Set(['minecraft:smooth_stone', 'minecraft:polished_andesite']);
  const emptyInv = Array.from({ length: 36 }, () => null as null | { typeId: string; amount: number; locked?: boolean });

  // Survival: swaps required block from backpack slot 14 straight into selected slot 2
  const inv1 = [...emptyInv];
  inv1[2] = { typeId: 'minecraft:cobblestone', amount: 12 };
  inv1[14] = { typeId: 'minecraft:smooth_stone', amount: 64 };
  assert.deepEqual(
    planSelectedSlotEquip(inv1, 2, 'minecraft:smooth_stone', false, true, bpMats),
    { action: 'swap_into_hand', fromSlot: 14, toSlot: 2 }
  );

  // Already in selected hand slot -> immediate build with zero swap delay
  const inv2 = [...emptyInv];
  inv2[3] = { typeId: 'minecraft:smooth_stone', amount: 32 };
  assert.deepEqual(
    planSelectedSlotEquip(inv2, 3, 'minecraft:smooth_stone', false, true, bpMats),
    { action: 'already_in_hand', slot: 3 }
  );

  // Protected locked Holo Control Stick -> NEVER overwritten!
  const invStick = [...emptyInv];
  invStick[8] = { typeId: 'ubp:holo_stick', amount: 1, locked: true };
  invStick[12] = { typeId: 'minecraft:smooth_stone', amount: 64 };
  assert.deepEqual(
    planSelectedSlotEquip(invStick, 8, 'minecraft:smooth_stone', false, true, bpMats),
    { action: 'keep_locked_slot', slot: 8 }
  );

  // Manual mode holding Diamond Pickaxe -> NEVER yanks tool out of hand!
  const invPick = [...emptyInv];
  invPick[0] = { typeId: 'minecraft:diamond_pickaxe', amount: 1 };
  invPick[12] = { typeId: 'minecraft:smooth_stone', amount: 64 };
  assert.deepEqual(
    planSelectedSlotEquip(invPick, 0, 'minecraft:smooth_stone', false, false, bpMats),
    { action: 'keep_tool', slot: 0 }
  );

  // Creative mode: empty selected slot -> gives block straight into selected slot!
  assert.deepEqual(
    planSelectedSlotEquip(emptyInv, 4, 'minecraft:smooth_stone', true, true, bpMats),
    { action: 'give_creative_in_hand', toSlot: 4 }
  );

  // Creative mode: holding an item in slot 4 -> safely moves it to backpack slot 9 & puts block in slot 4!
  const invCre = [...emptyInv];
  invCre[4] = { typeId: 'minecraft:torch', amount: 16 };
  assert.deepEqual(
    planSelectedSlotEquip(invCre, 4, 'minecraft:smooth_stone', true, true, bpMats),
    { action: 'move_and_give_creative', moveCurrentTo: 9, toSlot: 4 }
  );

  // Survival missing block -> reports missing cleanly
  assert.deepEqual(
    planSelectedSlotEquip(emptyInv, 1, 'minecraft:smooth_stone', false, true, bpMats),
    { action: 'missing' }
  );
});

test('10. In-Place Center-Pivot Rotate (0.000 Drift) & All Blocks Stack/Shulker Calculator (v7.5)', () => {
  // Verify Warden (36x54x12), Fallen Angel (136x134x72), AND asymmetric oddxEven (35x20x12) all spin
  // 4 times in place (North -> East -> South -> West -> North) and return to exact original origin!
  const builds: Array<{ name: string; size: [number, number, number]; start: { x: number; y: number; z: number } }> = [
    { name: 'THE GIANT WARDEN', size: [36, 54, 12], start: { x: 100, y: 64, z: -200 } },
    { name: 'Fallen Angel Statue', size: [136, 134, 72], start: { x: -45, y: 70, z: 320 } },
    { name: 'Odd x Even Build', size: [35, 20, 12], start: { x: 10, y: 64, z: 10 } },
  ];

  for (const b of builds) {
    let curOrigin = { ...b.start };
    let curRot = 0;
    let pivot: { x: number; z: number } | null = null;
    for (let step = 0; step < 4; step++) {
      const nextRot = (curRot + 1) % 4;
      const res = computeInPlaceRotationOrigin(curOrigin, b.size, curRot, nextRot, pivot);
      curOrigin = res.origin;
      pivot = res.pivotCenter;
      curRot = nextRot;
      assert.equal(curOrigin.y, b.start.y, `${b.name}: Y must remain unchanged during in-place rotation`);
    }
    assert.deepEqual(
      curOrigin,
      b.start,
      `${b.name}: 4 consecutive in-place 90° clicks must return to exact starting origin with 0 drift`
    );
  }

  // Verify All Blocks storage math (64 blocks/stack, 27 stacks = 1,728 blocks/Shulker Box)
  const smoothStone = formatBlockStorageSummary(6397);
  assert.equal(smoothStone.total, 6397);
  assert.equal(smoothStone.fullStacks, 99);
  assert.equal(smoothStone.remBlocks, 61);
  assert.equal(smoothStone.stackSlots, 100);
  assert.equal(smoothStone.fullShulkers, 3);
  assert.equal(smoothStone.remShulkerStacks, 18);
  assert.equal(smoothStone.remShulkerBlocks, 61);
  assert.equal(smoothStone.shulkerBoxesNeeded, 4);
  assert.equal(smoothStone.stacksCompact, '99st+61');
  assert.equal(smoothStone.shulkersCompact, '3.70 SB (4 boxes)');

  const exactShulker = formatBlockStorageSummary(1728);
  assert.equal(exactShulker.fullStacks, 27);
  assert.equal(exactShulker.remBlocks, 0);
  assert.equal(exactShulker.shulkerBoxesNeeded, 1);
  assert.equal(exactShulker.stacksCompact, '27st');
  assert.equal(exactShulker.shulkersCompact, '1.00 SB (1 box)');

  const smallCount = formatBlockStorageSummary(42);
  assert.equal(smallCount.fullStacks, 0);
  assert.equal(smallCount.remBlocks, 42);
  assert.equal(smallCount.stackSlots, 1);
  assert.equal(smallCount.shulkerBoxesNeeded, 1);
  assert.equal(smallCount.stacksCompact, '<1st (42)');

  // Verify real Fallen Angel 9-material total stack slots & total Shulker Boxes packing
  const angelSummary = computeBlueprintShulkerSummary([
    { count: 6397 }, // 100 stacks
    { count: 3302 }, // 52 stacks
    { count: 2891 }, // 46 stacks
    { count: 2671 }, // 42 stacks
    { count: 1507 }, // 24 stacks
    { count: 1002 }, // 16 stacks
    { count: 868 },  // 14 stacks
    { count: 409 },  // 7 stacks
    { count: 126 },  // 2 stacks
  ]);
  assert.equal(angelSummary.totalBlocks, 19173);
  assert.equal(angelSummary.totalStackSlots, 303);
  assert.equal(angelSummary.totalShulkerBoxes, 12); // ceil(303 / 27) = 12 Shulker Boxes
});

test("11. Wait / I'm ready Pause & Exact Resume State Round-Trip (v7.6)", () => {
  // Easy Build mid-layer pause -> clears active mode cleanly while preserving exact layer & settings
  const activeEasy = {
    buildMode: 'easy_build' as const,
    layer: 14,
    layerMode: 0,
    sbTarget: null,
    autoAdvanceLayer: false,
    showTint: true,
    opacityIndex: 5,
    visible: true,
    isWaiting: false,
    pausedState: null,
  };
  const paused = createWaitPauseSnapshot(activeEasy);
  assert.equal(paused.isWaiting, true);
  assert.equal(paused.buildMode, 'normal', 'Active Easy Build must pause cleanly during Wait');
  assert.equal(paused.pausedState?.buildMode, 'easy_build');
  assert.equal(paused.pausedState?.layer, 14);
  assert.equal(paused.pausedState?.summary, 'Easy Build · Layer 14');

  const resumed = restoreFromWaitPauseSnapshot(paused);
  assert.equal(resumed.isWaiting, false);
  assert.equal(resumed.pausedState, null);
  assert.equal(resumed.visible, true);
  assert.equal(resumed.buildMode, 'easy_build');
  assert.equal(resumed.layer, 14);
  assert.equal(resumed.layerMode, 0);
  assert.equal(resumed.showTint, true);
  assert.equal(resumed.opacityIndex, 5);

  // Block by Block mid-block pause -> restores exact voxel coordinate & texture index!
  const activeSingle = {
    buildMode: 'block_by_block' as const,
    layer: -1,
    layerMode: 1,
    sbTarget: { lx: 12, ly: 7, lz: 9, matIdx: 3, sbTexIdx: 4 },
    autoAdvanceLayer: false,
    showTint: true,
    opacityIndex: 4,
    visible: true,
  };
  const pausedSingle = createWaitPauseSnapshot(activeSingle);
  assert.equal(pausedSingle.isWaiting, true);
  assert.equal(pausedSingle.sbTarget, null);
  assert.equal(pausedSingle.pausedState?.summary, 'Block by Block · Y=7 (12,9)');

  const resumedSingle = restoreFromWaitPauseSnapshot(pausedSingle);
  assert.equal(resumedSingle.isWaiting, false);
  assert.equal(resumedSingle.buildMode, 'block_by_block');
  assert.deepEqual(resumedSingle.sbTarget, { lx: 12, ly: 7, lz: 9, matIdx: 3, sbTexIdx: 4 });
  assert.equal(resumedSingle.opacityIndex, 4);
});






