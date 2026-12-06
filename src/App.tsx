import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Upload, X } from 'lucide-react';
import {
  BlueprintCategory,
  BlueprintEntry,
  parseHoloprintBytes,
  slugifyBlueprintId,
} from './utils/holoprintLoader';
import { filterVoxels, LayerMode } from './utils/nbtParser';
import { formatBlockName } from './utils/blockCatalog';
import {
  CameraPreset,
  HoloViewport,
  RenderStyle,
  SelectedVoxelInfo,
} from './components/HoloViewport';
import { BottomControlDock } from './components/BottomControlDock';
import { BlueprintLibraryDrawer } from './components/BlueprintLibraryDrawer';
import { MaterialsDrawer } from './components/MaterialsDrawer';
import { Slice2DDrawer } from './components/Slice2DDrawer';
import { ExportAddonDrawer } from './components/ExportAddonDrawer';
import { ImportModal } from './components/ImportModal';

type DrawerId = 'library' | 'materials' | 'slice' | 'export' | null;

const STORAGE_META_KEY = 'universal_blueprint_state_v2';

interface PersistedMetaState {
  activeId?: string;
  renames?: Record<string, string>;
  categories?: Record<string, BlueprintCategory>;
  owned?: Record<string, Record<string, number>>;
}

function loadPersistedState(): PersistedMetaState {
  try {
    const raw = localStorage.getItem(STORAGE_META_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as PersistedMetaState;
  } catch {
    return {};
  }
}

function savePersistedState(next: PersistedMetaState): void {
  try {
    localStorage.setItem(STORAGE_META_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
}

export const App: React.FC = () => {
  const [blueprints, setBlueprints] = useState<BlueprintEntry[]>([]);
  const [originalMcpackBytes, setOriginalMcpackBytes] = useState<Uint8Array | null>(null);
  const [activeId, setActiveId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active drawer / modal
  const [activeDrawer, setActiveDrawer] = useState<DrawerId>(null);
  const [importOpen, setImportOpen] = useState(false);

  // 3D Viewport controls
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [layerMode, setLayerMode] = useState<LayerMode>('full');
  const [activeLayer, setActiveLayer] = useState(0);
  const [renderStyle, setRenderStyle] = useState<RenderStyle>('solid');
  const [opacity, setOpacity] = useState(1);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [selectedVoxel, setSelectedVoxel] = useState<SelectedVoxelInfo | null>(null);
  const [cameraPresetRequest, setCameraPresetRequest] = useState<{
    preset: CameraPreset;
    seq: number;
  } | null>(null);

  // Bootstrap initial library: Build #1 = Original THE GIANT WARDEN, Build #2 = Fallen Angel Statue (.litematic)
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      setLoading(true);
      setLoadError(null);
      try {
        const persisted = loadPersistedState();

        const wardenResp = await fetch('/THE GIANT WARDEN.holoprint.mcpack');
        if (!wardenResp.ok) {
          throw new Error('Could not load THE GIANT WARDEN.holoprint.mcpack');
        }
        const wardenBytes = new Uint8Array(await wardenResp.arrayBuffer());
        if (cancelled) return;
        setOriginalMcpackBytes(wardenBytes);

        const warden = parseHoloprintBytes(wardenBytes, 'THE GIANT WARDEN.holoprint.mcpack', {
          customName: 'THE GIANT WARDEN',
          category: 'Statues',
          isOriginalWarden: true,
        });
        warden.metadata.id = 'the_giant_warden';

        const loadedList: BlueprintEntry[] = [warden];

        // Load first imported Litematic build (Fallen Angel Statue) if available
        try {
          const angelResp = await fetch('/ChDqfBXeGvARbmdz.litematic');
          if (angelResp.ok) {
            const angelBytes = new Uint8Array(await angelResp.arrayBuffer());
            const angel = parseHoloprintBytes(angelBytes, 'ChDqfBXeGvARbmdz.litematic', {
              customName: 'Fallen Angel Statue',
              category: 'Statues',
            });
            angel.metadata.id = 'fallen_angel_statue';
            loadedList.push(angel);
          }
        } catch {
          // Optional secondary build failure does not block Warden
        }

        // Apply saved renames, categories, and owned material progress
        const hydrated = loadedList.map((bp) => {
          const id = bp.metadata.id;
          const owned = persisted.owned?.[id] ?? {};
          const placedBlocks = Object.entries(owned).reduce((sum, [blkId, qty]) => {
            const mat = bp.structure.materials.find((m) => m.blockId === blkId);
            return sum + (mat ? Math.min(mat.count, Math.max(0, qty)) : 0);
          }, 0);
          return {
            ...bp,
            metadata: {
              ...bp.metadata,
              name: persisted.renames?.[id] ?? bp.metadata.name,
              category: persisted.categories?.[id] ?? bp.metadata.category,
            },
            ownedMaterials: owned,
            placedBlocks,
          };
        });

        if (cancelled) return;
        setBlueprints(hydrated);
        const preferredId =
          persisted.activeId && hydrated.some((b) => b.metadata.id === persisted.activeId)
            ? persisted.activeId
            : hydrated[0].metadata.id;
        setActiveId(preferredId);
        const firstBp = hydrated.find((b) => b.metadata.id === preferredId) ?? hydrated[0];
        setActiveLayer(Math.floor(firstBp.structure.size[1] / 2));
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to initialize Blueprint Studio.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeBlueprint = useMemo(
    () => blueprints.find((b) => b.metadata.id === activeId) ?? blueprints[0] ?? null,
    [blueprints, activeId]
  );

  // Sync persisted state whenever user edits library metadata/progress
  useEffect(() => {
    if (blueprints.length === 0) return;
    const renames: Record<string, string> = {};
    const categories: Record<string, BlueprintCategory> = {};
    const owned: Record<string, Record<string, number>> = {};
    for (const bp of blueprints) {
      renames[bp.metadata.id] = bp.metadata.name;
      categories[bp.metadata.id] = bp.metadata.category;
      owned[bp.metadata.id] = bp.ownedMaterials;
    }
    savePersistedState({ activeId, renames, categories, owned });
  }, [blueprints, activeId]);

  const maxLayer = activeBlueprint ? Math.max(0, activeBlueprint.structure.size[1] - 1) : 0;

  const visibleBlocksCount = useMemo(() => {
    if (!activeBlueprint) return 0;
    return filterVoxels(
      activeBlueprint.structure.voxels,
      layerMode,
      activeLayer,
      selectedMaterialId
    ).length;
  }, [activeBlueprint, layerMode, activeLayer, selectedMaterialId]);

  const handleSelectBlueprint = useCallback(
    (id: string) => {
      const target = blueprints.find((b) => b.metadata.id === id);
      if (!target) return;
      setActiveId(id);
      setLayerMode('full');
      setActiveLayer(Math.min(Math.floor(target.structure.size[1] / 2), target.structure.size[1] - 1));
      setSelectedMaterialId(null);
      setSelectedVoxel(null);
    },
    [blueprints]
  );

  const handleImportBlueprint = useCallback(
    (entry: BlueprintEntry) => {
      let uniqueId = slugifyBlueprintId(entry.metadata.name);
      const existingIds = new Set(blueprints.map((b) => b.metadata.id));
      let suffix = 2;
      while (existingIds.has(uniqueId)) {
        uniqueId = `${slugifyBlueprintId(entry.metadata.name)}_${suffix++}`;
      }
      const finalEntry: BlueprintEntry = {
        ...entry,
        metadata: {
          ...entry.metadata,
          id: uniqueId,
        },
      };
      setBlueprints((prev) => [...prev, finalEntry]);
      setActiveId(uniqueId);
      setLayerMode('full');
      setActiveLayer(Math.floor(finalEntry.structure.size[1] / 2));
      setSelectedMaterialId(null);
      setSelectedVoxel(null);
      setActiveDrawer('library');
    },
    [blueprints]
  );

  const handleRename = useCallback((id: string, nextName: string) => {
    setBlueprints((prev) =>
      prev.map((bp) =>
        bp.metadata.id === id ? { ...bp, metadata: { ...bp.metadata, name: nextName } } : bp
      )
    );
  }, []);

  const handleChangeCategory = useCallback((id: string, nextCat: BlueprintCategory) => {
    setBlueprints((prev) =>
      prev.map((bp) =>
        bp.metadata.id === id ? { ...bp, metadata: { ...bp.metadata, category: nextCat } } : bp
      )
    );
  }, []);

  const handleDelete = useCallback(
    (id: string) => {
      setBlueprints((prev) => {
        if (prev.length <= 1) return prev;
        const remaining = prev.filter((bp) => bp.metadata.id !== id);
        if (activeId === id && remaining.length > 0) {
          setActiveId(remaining[0].metadata.id);
          setSelectedMaterialId(null);
          setSelectedVoxel(null);
          setLayerMode('full');
        }
        return remaining;
      });
    },
    [activeId]
  );

  const handleReload = useCallback(
    (id: string) => {
      handleSelectBlueprint(id);
      setRenderStyle('solid');
      setOpacity(1);
      setCameraPresetRequest((prev) => ({ preset: 'hero', seq: (prev?.seq ?? 0) + 1 }));
    },
    [handleSelectBlueprint]
  );

  const handleUpdateOwned = useCallback((blockId: string, qty: number) => {
    setBlueprints((prev) =>
      prev.map((bp) => {
        if (bp.metadata.id !== activeId) return bp;
        const nextOwned = { ...bp.ownedMaterials, [blockId]: qty };
        const placedBlocks = bp.structure.materials.reduce((sum, m) => {
          return sum + Math.min(m.count, Math.max(0, nextOwned[m.blockId] ?? 0));
        }, 0);
        return { ...bp, ownedMaterials: nextOwned, placedBlocks };
      })
    );
  }, [activeId]);

  const handleRenderStyleChange = useCallback((style: RenderStyle) => {
    setRenderStyle(style);
    if (style === 'hologram' && opacity > 0.85) {
      setOpacity(0.75);
    } else if (style === 'solid' && opacity < 0.9) {
      setOpacity(1);
    }
  }, [opacity]);

  // Keyboard shortcuts: H hides dock, ArrowUp/Down steps layer when slicing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((c) => !c);
      } else if (e.key === 'ArrowUp' && layerMode !== 'full') {
        e.preventDefault();
        setActiveLayer((y) => Math.min(maxLayer, y + 1));
      } else if (e.key === 'ArrowDown' && layerMode !== 'full') {
        e.preventDefault();
        setActiveLayer((y) => Math.max(0, y - 1));
      } else if (e.key === 'Escape') {
        setActiveDrawer(null);
        setImportOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [layerMode, maxLayer]);

  const toggleDrawer = (id: Exclude<DrawerId, null>) => {
    setActiveDrawer((prev) => (prev === id ? null : id));
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0b1116] text-slate-100 select-none">
      {/* Strict 3-Zone Top Bar */}
      <header className="fixed top-0 left-0 right-0 z-40 h-14 px-6 bg-[#0b1116]/95 border-b border-white/10 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#viewport"
          onClick={(e) => {
            e.preventDefault();
            setActiveDrawer(null);
          }}
          className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          HoloCraft Architect
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Workspace sections" className="flex items-center gap-6 text-sm font-medium">
          {(
            [
              { id: 'library', label: 'Library' },
              { id: 'materials', label: 'Materials' },
              { id: 'slice', label: '2D Slice' },
              { id: 'export', label: 'Export Pack' },
            ] as const
          ).map((item) => {
            const isOpen = activeDrawer === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleDrawer(item.id)}
                aria-pressed={isOpen}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  isOpen
                    ? 'text-teal-300 border-teal-400'
                    : 'text-slate-400 border-transparent hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Build</span>
          </button>
        </div>
      </header>

      {/* Main Unobstructed 3D Viewport */}
      <main id="viewport" className="w-full h-full pt-14 relative">
        {loading ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-300">
            <div className="w-7 h-7 rounded-full border-2 border-teal-400/30 border-t-teal-400 animate-spin" />
            <p className="text-sm font-medium">Loading Universal Blueprint Library...</p>
          </div>
        ) : loadError || !activeBlueprint ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertCircle className="w-8 h-8 text-rose-400" />
            <h1 className="text-base font-semibold text-slate-100">Unable to load blueprint</h1>
            <p className="text-sm text-slate-400 max-w-md">{loadError ?? 'No blueprint available.'}</p>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="mt-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-teal-400 rounded-lg"
            >
              Import Blueprint File
            </button>
          </div>
        ) : (
          <>
            <HoloViewport
              structure={activeBlueprint.structure}
              layerMode={layerMode}
              activeLayer={activeLayer}
              renderStyle={renderStyle}
              opacity={opacity}
              selectedMaterialId={selectedMaterialId}
              selectedVoxel={selectedVoxel}
              cameraPresetRequest={cameraPresetRequest}
              onSelectVoxel={setSelectedVoxel}
            />

            {/* Minimal Top-Left Active Blueprint Readout (Zero Pills, Unobstructed Center) */}
            <div className="fixed top-[72px] left-5 z-20 pointer-events-auto max-w-md">
              <div className="px-4 py-3 rounded-xl bg-[#0e151d]/92 border border-white/10 shadow-lg">
                <div className="flex items-center justify-between gap-3">
                  <h1 className="text-sm font-semibold text-slate-100 truncate">
                    {activeBlueprint.metadata.name}
                  </h1>
                  {blueprints.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setActiveDrawer('library')}
                      className="text-xs font-medium text-teal-300 hover:text-teal-200 whitespace-nowrap shrink-0"
                    >
                      Switch ({blueprints.length})
                    </button>
                  )}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400 font-mono tabular-nums">
                  <span>
                    {activeBlueprint.structure.size[0]}×{activeBlueprint.structure.size[1]}×
                    {activeBlueprint.structure.size[2]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{activeBlueprint.structure.totalBlocks.toLocaleString()} blocks</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeBlueprint.structure.materials.length} materials</span>
                </div>

                {selectedMaterialId && (
                  <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between gap-3 text-xs">
                    <span className="text-teal-300 truncate">
                      Isolated: {formatBlockName(selectedMaterialId)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedMaterialId(null)}
                      aria-label="Clear isolated material"
                      className="text-slate-400 hover:text-slate-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {selectedVoxel && (
                  <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between gap-3 text-xs">
                    <span className="text-slate-200 truncate">{selectedVoxel.displayName}</span>
                    <span className="font-mono tabular-nums text-teal-300 shrink-0">
                      ({selectedVoxel.x}, {selectedVoxel.y}, {selectedVoxel.z})
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Unified Collapsible Bottom Dock */}
            <BottomControlDock
              collapsed={dockCollapsed}
              onToggleCollapse={() => setDockCollapsed((c) => !c)}
              layerMode={layerMode}
              onChangeLayerMode={(m) => {
                setLayerMode(m);
                if (m !== 'full' && activeLayer > maxLayer) {
                  setActiveLayer(maxLayer);
                }
              }}
              activeLayer={Math.min(activeLayer, maxLayer)}
              maxLayer={maxLayer}
              visibleBlocksCount={visibleBlocksCount}
              onChangeLayer={setActiveLayer}
              renderStyle={renderStyle}
              onChangeRenderStyle={handleRenderStyleChange}
              opacity={opacity}
              onChangeOpacity={setOpacity}
              onCameraPreset={(preset) =>
                setCameraPresetRequest((prev) => ({ preset, seq: (prev?.seq ?? 0) + 1 }))
              }
            />
          </>
        )}
      </main>

      {/* Slide-over Drawers */}
      {activeDrawer === 'library' && activeBlueprint && (
        <BlueprintLibraryDrawer
          blueprints={blueprints}
          activeId={activeBlueprint.metadata.id}
          onSelect={handleSelectBlueprint}
          onOpenMaterials={(id) => {
            handleSelectBlueprint(id);
            setActiveDrawer('materials');
          }}
          onRename={handleRename}
          onChangeCategory={handleChangeCategory}
          onDelete={handleDelete}
          onReload={handleReload}
          onOpenImport={() => setImportOpen(true)}
          onClose={() => setActiveDrawer(null)}
        />
      )}

      {activeDrawer === 'materials' && activeBlueprint && (
        <MaterialsDrawer
          blueprint={activeBlueprint}
          selectedMaterialId={selectedMaterialId}
          onToggleMaterial={setSelectedMaterialId}
          onUpdateOwned={handleUpdateOwned}
          onClose={() => setActiveDrawer(null)}
        />
      )}

      {activeDrawer === 'slice' && activeBlueprint && (
        <Slice2DDrawer
          buildName={activeBlueprint.metadata.name}
          structure={activeBlueprint.structure}
          activeLayer={Math.min(activeLayer, maxLayer)}
          selectedMaterialId={selectedMaterialId}
          selectedVoxel={selectedVoxel}
          onChangeLayer={(y) => {
            setActiveLayer(y);
            if (layerMode === 'full') setLayerMode('single');
          }}
          onSelectVoxel={setSelectedVoxel}
          onClose={() => setActiveDrawer(null)}
        />
      )}

      {activeDrawer === 'export' && activeBlueprint && (
        <ExportAddonDrawer
          blueprints={blueprints}
          originalMcpackBytes={originalMcpackBytes}
          onClose={() => setActiveDrawer(null)}
        />
      )}

      {importOpen && (
        <ImportModal
          onImport={handleImportBlueprint}
          onClose={() => setImportOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
