import React, { useState } from 'react';
import {
  Check,
  Edit3,
  FolderOpen,
  Layers,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_CATEGORIES,
  BlueprintCategory,
  BlueprintEntry,
} from '../utils/holoprintLoader';

interface BlueprintLibraryDrawerProps {
  blueprints: BlueprintEntry[];
  activeId: string;
  onSelect: (id: string) => void;
  onOpenMaterials: (id: string) => void;
  onRename: (id: string, nextName: string) => void;
  onChangeCategory: (id: string, nextCat: BlueprintCategory) => void;
  onDelete: (id: string) => void;
  onReload: (id: string) => void;
  onOpenImport: () => void;
  onClose: () => void;
}

export const BlueprintLibraryDrawer: React.FC<BlueprintLibraryDrawerProps> = ({
  blueprints,
  activeId,
  onSelect,
  onOpenMaterials,
  onRename,
  onChangeCategory,
  onDelete,
  onReload,
  onOpenImport,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const filtered = blueprints.filter((bp) => {
    const matchesSearch =
      !search.trim() ||
      bp.metadata.name.toLowerCase().includes(search.trim().toLowerCase()) ||
      bp.metadata.category.toLowerCase().includes(search.trim().toLowerCase()) ||
      bp.metadata.fileName.toLowerCase().includes(search.trim().toLowerCase());
    const matchesCat = categoryFilter === 'All' || bp.metadata.category === categoryFilter;
    return matchesSearch && matchesCat;
  });

  const startRename = (bp: BlueprintEntry) => {
    setEditingId(bp.metadata.id);
    setEditDraft(bp.metadata.name);
  };

  const commitRename = (id: string) => {
    const trimmed = editDraft.trim();
    if (trimmed) {
      onRename(id, trimmed);
    }
    setEditingId(null);
  };

  return (
    <aside
      aria-label="Blueprint Library"
      className="fixed top-14 right-0 bottom-0 z-30 w-full max-w-[440px] bg-[#0e151d] border-l border-white/10 flex flex-col shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Blueprint Library</h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {blueprints.length} {blueprints.length === 1 ? 'build' : 'builds'} ·{' '}
            {blueprints.reduce((s, b) => s + b.structure.totalBlocks, 0).toLocaleString()} total blocks
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Blueprint Library"
          className="p-2 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Search & Category Controls */}
      <div className="px-5 py-3.5 border-b border-white/10 space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="blueprint-search" className="sr-only">
            Search blueprints by name
          </label>
          <input
            id="blueprint-search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search blueprints by name or file..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#090f15] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 holo-scroll">
          {['All', ...BLUEPRINT_CATEGORIES].map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-400/40'
                    : 'bg-white/[0.04] text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {/* Blueprint Card List */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 holo-scroll">
        {filtered.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <FolderOpen className="w-8 h-8 text-slate-500 mx-auto" />
            <p className="text-sm text-slate-300">No blueprints match your filter.</p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCategoryFilter('All');
              }}
              className="px-3.5 py-1.5 text-xs font-medium text-teal-300 bg-teal-500/15 hover:bg-teal-500/25 rounded-lg transition-colors"
            >
              Clear filters
            </button>
          </div>
        ) : (
          filtered.map((bp) => {
            const isSelected = bp.metadata.id === activeId;
            const pct =
              bp.structure.totalBlocks > 0
                ? Math.min(100, Math.round((bp.placedBlocks / bp.structure.totalBlocks) * 100))
                : 0;
            const isEditing = editingId === bp.metadata.id;

            return (
              <article
                key={bp.metadata.id}
                className={`rounded-xl border transition-colors overflow-hidden ${
                  isSelected
                    ? 'bg-[#121e29] border-teal-400/50'
                    : 'bg-[#101822] border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex gap-3.5 p-3.5">
                  {/* Genuine 3D Isometric Preview PNG */}
                  <div className="w-24 h-24 rounded-lg bg-[#090f15] border border-white/10 overflow-hidden shrink-0">
                    <img
                      src={bp.metadata.previewDataUrl}
                      alt={`${bp.metadata.name} 3D voxel preview`}
                      className="w-full h-full object-cover"
                    />
                  </div>

                  {/* Info Column */}
                  <div className="min-w-0 flex-1 flex flex-col justify-between">
                    <div>
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            aria-label="New blueprint name"
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(bp.metadata.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            autoFocus
                            className="w-full px-2 py-1 text-sm bg-[#090f15] border border-teal-400/60 rounded text-slate-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(bp.metadata.id)}
                            aria-label="Save name"
                            className="p-1.5 text-teal-300 hover:bg-teal-500/20 rounded"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-slate-100 truncate">
                            {bp.metadata.name}
                          </h3>
                          {isSelected && (
                            <span className="text-[11px] font-medium text-teal-300 whitespace-nowrap shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400 font-mono tabular-nums">
                        <span>
                          {bp.structure.size[0]}×{bp.structure.size[1]}×{bp.structure.size[2]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{bp.structure.totalBlocks.toLocaleString()} blocks</span>
                        <span aria-hidden="true">·</span>
                        <span>{bp.structure.materials.length} types</span>
                      </div>

                      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                        <label htmlFor={`cat-${bp.metadata.id}`} className="sr-only">
                          Category for {bp.metadata.name}
                        </label>
                        <select
                          id={`cat-${bp.metadata.id}`}
                          value={bp.metadata.category}
                          onChange={(e) =>
                            onChangeCategory(bp.metadata.id, e.target.value as BlueprintCategory)
                          }
                          className="bg-transparent text-xs text-slate-400 hover:text-slate-200 focus:outline-none cursor-pointer"
                        >
                          {BLUEPRINT_CATEGORIES.map((c) => (
                            <option key={c} value={c} className="bg-[#0e151d] text-slate-100">
                              {c}
                            </option>
                          ))}
                        </select>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase">{bp.metadata.sourceKind}</span>
                        {bp.metadata.isOriginalWarden && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-teal-400/90">Original</span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="mt-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums mb-1">
                        <span>Progress</span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-1 bg-white/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-teal-400 transition-all duration-200"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Strip */}
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[#0b1118] border-t border-white/[0.07]">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelect(bp.metadata.id)}
                      aria-label={`Select ${bp.metadata.name}`}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-teal-500 text-slate-950'
                          : 'bg-white/10 text-slate-100 hover:bg-teal-500 hover:text-slate-950'
                      }`}
                    >
                      {isSelected ? 'Selected' : 'Select'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenMaterials(bp.metadata.id)}
                      aria-label={`Materials for ${bp.metadata.name}`}
                      className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      Materials
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startRename(bp)}
                      aria-label={`Rename ${bp.metadata.name}`}
                      title="Rename blueprint"
                      className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-md transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onReload(bp.metadata.id)}
                      aria-label={`Reload ${bp.metadata.name}`}
                      title="Reset view & reload blueprint"
                      className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-md transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(bp.metadata.id)}
                      disabled={blueprints.length <= 1}
                      aria-label={`Delete ${bp.metadata.name}`}
                      title={
                        blueprints.length <= 1
                          ? 'Keep at least one blueprint in the library'
                          : 'Delete blueprint from library'
                      }
                      className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-md transition-colors disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Footer CTA */}
      <div className="px-5 py-3.5 border-t border-white/10 bg-[#0b1118]">
        <button
          type="button"
          onClick={onOpenImport}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-lg transition-colors"
        >
          <Layers className="w-4 h-4" />
          <span>Import New Blueprint</span>
        </button>
      </div>
    </aside>
  );
};
