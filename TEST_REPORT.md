# Universal Blueprint Builder — Automated & Visual Test Report

**Test Date:** 2026-12-04  
**Test Runner:** `npx tsx --test` (Node.js v22.23.5) + TypeScript strict check (`tsc --noEmit`) + Vite production build (`vite build`) + Headless Chromium (`playwright-cli`)  
**Overall Result:** **ALL 8 AUTOMATED TEST SUITES PASSED (0 failures) · 0 TypeScript errors · 0 Browser console errors/warnings**

---

## 1. Automated Verification Matrix (12 Mandatory Checks)

| # | Mandatory Requirement | Verification Method | Actual Result | Status |
|---|---|---|---|---|
| 1 | Original `THE GIANT WARDEN` runs untouched | Parsed `backup/THE GIANT WARDEN.holoprint.mcpack` and verified `geometry.armor_stand.hologram_0`, original `hologram_opacity_0.4..1.png`, dimensions `36×54×12`, exact `3,802` blocks across `13` materials. | Exact match (`3,802` blocks; 1,734 Black Concrete, 591 Black Wool, 371 Dark Prismarine, etc.) | **PASS** |
| 2 | Add new real external build (`ChDqfBXeGvARbmdz.litematic`) | Downloaded via HTTP from Manus CDN (`23,209` bytes GZIP), parsed via `parseLitematic`, imported via `Blueprint_Importer/import.ts` into `Blueprint_Library/02_fallen_angel_statue/`. | Parsed cleanly: `Fallen Angel Statue`, `136×134×72` occupied (`144×144×80` enclosing), `19,173` blocks | **PASS** |
| 3 | Real 3D preview image generated | Verified PNG magic bytes (`89 50 4E 47`) and visually inspected `preview.png` (256×256 & 512×512) and `textures/blueprints/*.png` inside `.mcpack` and Web Studio Library drawer. | Genuine isometric 3D voxel previews rendered for both Warden and Fallen Angel Statue | **PASS** |
| 4 | Exact block count extraction | Compared parsed voxel count against Litematica `Metadata.TotalBlocks` (`19173`) and Warden `en_US.lang` (`3802`). | `19,173 === 19,173` and `3,802 === 3,802` (0 discrepancy) | **PASS** |
| 5 | Exact per-block Material Requirements | Asserted sum of all material rows equals `totalBlocks` for both builds; verified all 9 Litematic block types & Bedrock `pillar_axis` state conversion (`1,403` pillar blocks mapped, `17,770` exact native matches, `0` dropped). | Sum = `19,173` (9 types); Warden sum = `3,802` (13 types) | **PASS** |
| 6 | Switch between builds without interference | Switched between Warden (`index 0`) and Fallen Angel (`index 1`) in Web Studio and verified `Array.geometries` (`hologram_0`, `hologram_1`) & `Array.textures` (`14` opacity atlases) in `.mcpack`. | Clean switching; independent dimensions, materials, and bounding boxes | **PASS** |
| 7 | Hologram rendering & layer slicing | Verified in Chromium 3D viewport (Solid, Hologram 75%, Up to Y `68/134` with cut-plane) and verified Bedrock `armor_stand.hologram.geo.json`, `layers` animation controller (`0..133`), and `render_controllers`. | 3D hologram & slice plane verified visually; Bedrock controllers valid | **PASS** |
| 8 | Block validation system | Verified `particles/validate_<block>.json` generated for every block across all builds (`validate_smooth_stone`, `validate_black_concrete`, etc.) and wired in both `entity/armor_stand.entity.json` and `subpacks/punch_to_activate/`. | All validation particle files and entity states present and valid JSON | **PASS** |
| 9 | Build progress & inventory tracking | Verified Materials drawer live owned/remaining progress calculation and Behavior Pack `scripts/main.js` `countPlayerInventory()` + `measureWorldProgress()` functions. | Real-time progress calculation verified | **PASS** |
| 10 | Delete build without affecting remaining builds | Unit test #5 compiled a 3-build pack (Warden + Fallen Angel + synthetic `.schem` Watchtower), deleted Fallen Angel, and recompiled — verified Warden & Watchtower remained intact (`3,808` total blocks). | Zero cross-build corruption | **PASS** |
| 11 | Persistence across restarts | Web Studio persists active selection, renames, categories, and owned materials in `localStorage`; Bedrock Behavior Pack persists via `world.setDynamicProperty("ubp:library_state_v1", ...)`. | Verified state serialization & Script API calls | **PASS** |
| 12 | Zero JSON / Script API syntax errors | Parsed every `.json` file inside `THE_GIANT_WARDEN_UNIVERSAL.mcpack` (`25+` files) with `JSON.parse`, validated `UniversalBlueprint_BP/scripts/main.js` syntax via JS parser, and ran `tsc --noEmit` + `vite build`. | 0 JSON errors · 0 JS syntax errors · 0 TypeScript errors | **PASS** |

---

## 2. Raw Automated Unit Test Summary

```text
Command: npx --yes tsx --test src/utils/nbtParser.test.ts src/utils/universalSystem.test.ts
# tests 8
# pass  8
# fail  0
```

- `nbtParser.test.ts`: 3/3 passed (Warden exact block counts, layer/material filtering, stack & CSV formatting)
- `universalSystem.test.ts`: 5/5 passed (Backup integrity, real `ChDqfBXeGvARbmdz.litematic` conversion + `.mcstructure` round-trip, `.schem`/`.schematic`/`.json` multi-format parsing, compiled `.mcpack` & `.mcaddon` JSON/PNG/JS integrity, 3-build add/delete isolation)

---

## 3. Known Platform Constraints (Honest Disclosure)

1. **In-Game Bedrock Runtime Testing**: This container environment validates all JSON schemas, binary NBT `.mcstructure` round-trips, PNG assets, Molang expressions, and JavaScript Script API syntax programmatically, and visually verifies the 3D voxel geometry in headless Chromium — it does not run a live Minecraft Bedrock game client executable inside Linux. Import `THE_GIANT_WARDEN_UNIVERSAL.mcaddon` (or `.mcpack`) into **Minecraft Bedrock 1.21.20+** to test inside a live world.
2. **Bedrock File-System Sandboxing**: Minecraft Bedrock Add-ons cannot browse local OS files at runtime; new schematics are therefore imported via either the Web Studio (`Import Build` -> `Export Pack`) or `Blueprint_Importer/import.ts` before loading the updated `.mcpack`/`.mcaddon` into Bedrock.
3. **Large Build Particle Cap**: For very large structures (`> 1,800` blocks such as the `19,173`-block Fallen Angel Statue), HoloPrint's Bedrock particle validation controller samples uniformly across layers to prevent mobile frame drops while preserving all `19,173` blocks in `structure.mcstructure` and the 3D hologram geometry.
