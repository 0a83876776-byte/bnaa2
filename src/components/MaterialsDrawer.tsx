import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Eye, Search, ShieldCheck, X } from 'lucide-react';
import { BlueprintEntry } from '../utils/holoprintLoader';
import { buildMaterialsCsv } from '../utils/nbtParser';
import { analyzeBedrockCompatibility } from '../utils/conversionReport';

interface MaterialsDrawerProps {
  blueprint: BlueprintEntry;
  selectedMaterialId: string | null;
  onToggleMaterial: (blockId: string | null) => void;
  onUpdateOwned: (blockId: string, owned: number) => void;
  onClose: () => void;
}

export const MaterialsDrawer: React.FC<MaterialsDrawerProps> = ({
  blueprint,
  selectedMaterialId,
  onToggleMaterial,
  onUpdateOwned,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'materials' | 'compatibility'>('materials');

  const { structure, ownedMaterials } = blueprint;

  const filteredMaterials = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return structure.materials;
    return structure.materials.filter(
      (m) => m.displayName.toLowerCase().includes(q) || m.blockId.toLowerCase().includes(q)
    );
  }, [structure.materials, query]);

  const progressStats = useMemo(() => {
    let totalOwned = 0;
    let missingTypes = 0;
    for (const m of structure.materials) {
      const owned = Math.min(m.count, Math.max(0, ownedMaterials[m.blockId] ?? 0));
      totalOwned += owned;
      if (owned < m.count) missingTypes += 1;
    }
    const remaining = Math.max(0, structure.totalBlocks - totalOwned);
    const percent =
      structure.totalBlocks > 0 ? Math.round((totalOwned / structure.totalBlocks) * 100) : 0;
    return { totalOwned, remaining, missingTypes, percent };
  }, [structure, ownedMaterials]);

  const compatReport = useMemo(
    () => analyzeBedrockCompatibility(structure, blueprint.metadata.fileName),
    [structure, blueprint.metadata.fileName]
  );

  const handleExportCsv = () => {
    const csv = buildMaterialsCsv(structure.materials);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${blueprint.metadata.id}_materials.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside
      aria-label="Material Requirements and Progress"
      className="fixed top-14 right-0 bottom-0 z-30 w-full max-w-[460px] bg-[#0e151d] border-l border-white/10 flex flex-col shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-100 truncate">
            {blueprint.metadata.name} — Materials
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {structure.totalBlocks.toLocaleString()} blocks · {structure.materials.length} unique types
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Materials Panel"
          className="p-2 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Progress Overview Strip */}
      <div className="px-5 py-3.5 border-b border-white/10 bg-[#0b1118]">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className="font-medium text-slate-300">Inventory & Build Progress</span>
          <span className="font-mono tabular-nums text-teal-300 font-semibold">
            {progressStats.percent}%
          </span>
        </div>
        <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
          <div
            className="h-full bg-teal-400 transition-all duration-200"
            style={{ width: `${progressStats.percent}%` }}
          />
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
          <div>
            <span className="text-slate-500 block font-sans text-[11px]">Owned</span>
            <span className="text-slate-100">{progressStats.totalOwned.toLocaleString()}</span>
          </div>
          <div>
            <span className="text-slate-500 block font-sans text-[11px]">Remaining</span>
            <span className="text-slate-100">{progressStats.remaining.toLocaleString()}</span>
          </div>
          <div>
            <span className="text-slate-500 block font-sans text-[11px]">Missing Types</span>
            <span className="text-slate-100">{progressStats.missingTypes}</span>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="px-5 pt-3 pb-2 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 bg-[#090f15] rounded-lg border border-white/10">
          <button
            type="button"
            onClick={() => setTab('materials')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'materials'
                ? 'bg-white/12 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Requirements ({structure.materials.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('compatibility')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'compatibility'
                ? 'bg-white/12 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Bedrock Compatibility
          </button>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-white/5 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>CSV</span>
        </button>
      </div>

      {tab === 'materials' ? (
        <>
          <div className="px-5 py-2.5 border-b border-white/10 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="material-search" className="sr-only">
                Filter materials
              </label>
              <input
                id="material-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter block name or ID..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#090f15] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70"
              />
            </div>
            {selectedMaterialId && (
              <button
                type="button"
                onClick={() => onToggleMaterial(null)}
                className="px-2.5 py-1.5 text-xs font-medium text-teal-300 bg-teal-500/15 hover:bg-teal-500/25 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Show All
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2 holo-scroll">
            {filteredMaterials.map((mat) => {
              const isHighlighted = selectedMaterialId === mat.blockId;
              const owned = ownedMaterials[mat.blockId] ?? 0;
              const remaining = Math.max(0, mat.count - owned);
              const isComplete = remaining === 0;

              return (
                <div
                  key={mat.blockId}
                  className={`p-3 rounded-lg border transition-colors ${
                    isHighlighted
                      ? 'bg-teal-500/12 border-teal-400/50'
                      : 'bg-[#101822] border-white/[0.08] hover:border-white/15'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => onToggleMaterial(isHighlighted ? null : mat.blockId)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                    >
                      <span
                        className="w-7 h-7 rounded-md border border-white/20 shrink-0 shadow-inner"
                        style={{ backgroundColor: mat.color }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-medium text-slate-100 group-hover:text-teal-300 transition-colors truncate">
                            {mat.displayName}
                          </span>
                          {isComplete && (
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-teal-400 shrink-0"
                              aria-label="Material complete"
                            />
                          )}
                        </div>
                        <span className="block text-[11px] font-mono text-slate-500 truncate">
                          {mat.blockId}
                        </span>
                      </div>
                    </button>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="text-sm font-semibold text-slate-100">
                        {mat.count.toLocaleString()}
                      </div>
                      <div className="text-[11px] text-slate-400">{mat.stacksLabel}</div>
                    </div>
                  </div>

                  {/* Owned / Remaining row */}
                  <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <label htmlFor={`owned-${mat.blockId}`} className="text-slate-400">
                        Owned:
                      </label>
                      <input
                        id={`owned-${mat.blockId}`}
                        type="number"
                        min={0}
                        max={mat.count}
                        value={owned}
                        onChange={(e) =>
                          onUpdateOwned(
                            mat.blockId,
                            Math.max(0, Math.min(mat.count, parseInt(e.target.value || '0', 10)))
                          )
                        }
                        className="w-20 px-2 py-1 text-xs font-mono tabular-nums bg-[#090f15] border border-white/10 rounded text-slate-100 focus:outline-none focus:border-teal-400/70"
                      />
                      <button
                        type="button"
                        onClick={() => onUpdateOwned(mat.blockId, isComplete ? 0 : mat.count)}
                        className="text-[11px] text-teal-400 hover:text-teal-300 font-medium"
                      >
                        {isComplete ? 'Reset' : 'Fill'}
                      </button>
                    </div>

                    <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] text-slate-400">
                      <span>Left: {remaining.toLocaleString()}</span>
                      <button
                        type="button"
                        onClick={() => onToggleMaterial(isHighlighted ? null : mat.blockId)}
                        aria-label={`${isHighlighted ? 'Unisolate' : 'Isolate'} ${mat.displayName} in 3D`}
                        className={`p-1 rounded transition-colors ${
                          isHighlighted
                            ? 'text-teal-300 bg-teal-500/20'
                            : 'text-slate-400 hover:text-slate-100 hover:bg-white/5'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 holo-scroll">
          <div className="p-3.5 rounded-lg bg-[#101822] border border-white/10 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <ShieldCheck className="w-4 h-4 text-teal-400" />
              <span>Bedrock 1.21+ Conversion Summary</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums pt-1">
              <div>
                <span className="text-slate-500 block font-sans">Exact Native Match</span>
                <span className="text-slate-100">
                  {compatReport.exactMatchBlocks.toLocaleString()} blocks
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">State Mapped</span>
                <span className="text-teal-300">
                  {compatReport.stateMappedBlocks.toLocaleString()} blocks
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">ID Mapped</span>
                <span className="text-amber-300">
                  {compatReport.idMappedBlocks.toLocaleString()} blocks
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Needs Review</span>
                <span className="text-slate-300">
                  {compatReport.fallbackBlocks.toLocaleString()} blocks
                </span>
              </div>
            </div>
            <p className="text-xs text-slate-400 pt-1 leading-relaxed">
              {compatReport.airHandlingNote}
            </p>
          </div>

          <div className="space-y-2">
            {compatReport.entries.map((entry, idx) => (
              <div
                key={`${entry.javaBlockId}-${idx}`}
                className="p-3 rounded-lg bg-[#101822] border border-white/[0.08] space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-mono">
                  <span className="text-slate-100 truncate">{entry.javaBlockId}</span>
                  <span className="text-slate-400 tabular-nums shrink-0">
                    {entry.count.toLocaleString()}
                  </span>
                </div>
                <div className="text-[11px] text-teal-300/90 font-mono">
                  → {entry.bedrockBlockId}
                  {Object.keys(entry.bedrockStates).length > 0 &&
                    ` [${Object.entries(entry.bedrockStates)
                      .map(([k, v]) => `${k}=${String(v)}`)
                      .join(', ')}]`}
                </div>
                <p className="text-[11px] text-slate-400">{entry.note}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
