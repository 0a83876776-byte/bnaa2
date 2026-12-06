import React, { useRef, useState } from 'react';
import { AlertCircle, Check, FileUp, X } from 'lucide-react';
import {
  BLUEPRINT_CATEGORIES,
  BlueprintCategory,
  BlueprintEntry,
  inferCategoryFromName,
  parseHoloprintBytes,
} from '../utils/holoprintLoader';

interface ImportModalProps {
  onImport: (entry: BlueprintEntry) => void;
  onClose: () => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({ onImport, onClose }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [staged, setStaged] = useState<BlueprintEntry | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [categoryInput, setCategoryInput] = useState<BlueprintCategory>('Other');

  const processFile = async (file: File) => {
    setError(null);
    setParsing(true);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const parsed = parseHoloprintBytes(bytes, file.name);
      setStaged(parsed);
      setNameInput(parsed.metadata.name);
      setCategoryInput(inferCategoryFromName(parsed.metadata.name));
    } catch (err) {
      setStaged(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to parse schematic file. Please check the file format.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    void processFile(files[0]);
  };

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!staged) return;
    const finalName = nameInput.trim();
    if (!finalName) {
      setError('Please enter a name for this blueprint.');
      return;
    }
    const updated: BlueprintEntry = {
      ...staged,
      metadata: {
        ...staged.metadata,
        name: finalName,
        category: categoryInput,
      },
    };
    onImport(updated);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#0e151d] border border-white/15 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <h2 id="import-modal-title" className="text-base font-semibold text-slate-100">
            Import Blueprint File
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Import Dialog"
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="p-6 space-y-5">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
              dragging
                ? 'border-teal-400 bg-teal-500/10'
                : 'border-white/15 bg-[#090f15] hover:border-white/25'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".mcstructure,.mcpack,.schem,.schematic,.litematic,.json,.zip"
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />
            <FileUp className="w-7 h-7 text-teal-400 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-100">
              {parsing ? 'Analyzing NBT & rendering 3D preview...' : 'Drop a Minecraft build file here'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Supports .mcstructure · .litematic · .schem · .schematic · .holoprint.mcpack · .json
            </p>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-4 px-4 py-2 text-xs font-semibold text-slate-100 bg-white/10 hover:bg-white/15 rounded-lg transition-colors"
            >
              Choose File
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {staged && (
            <div className="space-y-4">
              <div className="flex gap-4 p-3.5 rounded-xl bg-[#101822] border border-white/10">
                <img
                  src={staged.metadata.previewDataUrl}
                  alt={`${staged.metadata.name} rendered preview`}
                  className="w-20 h-20 rounded-lg border border-white/10 object-cover shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs text-teal-300 font-medium">
                    <Check className="w-3.5 h-3.5" />
                    <span>Parsed {staged.metadata.sourceKind.toUpperCase()} blueprint</span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-200">
                    Dimensions: {staged.structure.size.join(' × ')}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-400">
                    {staged.structure.totalBlocks.toLocaleString()} blocks ·{' '}
                    {staged.structure.materials.length} unique materials
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="import-name" className="block text-xs font-medium text-slate-300 mb-1">
                    Blueprint Name
                  </label>
                  <input
                    id="import-name"
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#090f15] border border-white/15 rounded-lg text-slate-100 focus:outline-none focus:border-teal-400/70"
                  />
                </div>
                <div>
                  <label htmlFor="import-category" className="block text-xs font-medium text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    id="import-category"
                    value={categoryInput}
                    onChange={(e) => setCategoryInput(e.target.value as BlueprintCategory)}
                    className="w-full px-3 py-2 text-sm bg-[#090f15] border border-white/15 rounded-lg text-slate-100 focus:outline-none focus:border-teal-400/70"
                  >
                    {BLUEPRINT_CATEGORIES.map((c) => (
                      <option key={c} value={c} className="bg-[#0e151d]">
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-white/5 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!staged}
              className="px-4 py-2 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-lg transition-colors disabled:opacity-35 disabled:pointer-events-none"
            >
              Add to Library
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
