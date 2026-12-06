import React, { useState } from 'react';
import { Check, Download, Package, X } from 'lucide-react';
import { BlueprintEntry } from '../utils/holoprintLoader';
import { compileUniversalBedrockPacks } from '../utils/bedrockPackBuilder';

interface ExportAddonDrawerProps {
  blueprints: BlueprintEntry[];
  originalMcpackBytes: Uint8Array | null;
  onClose: () => void;
}

export const ExportAddonDrawer: React.FC<ExportAddonDrawerProps> = ({
  blueprints,
  originalMcpackBytes,
  onClose,
}) => {
  const [compiling, setCompiling] = useState(false);
  const [lastCompiled, setLastCompiled] = useState<{
    kind: 'mcpack' | 'mcaddon';
    sizeKb: number;
    builds: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const triggerDownload = (bytes: Uint8Array, filename: string) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCompileAndDownload = (kind: 'mcpack' | 'mcaddon') => {
    if (!originalMcpackBytes) {
      setError('Original HoloPrint base archive is still loading. Please try again in a moment.');
      return;
    }
    setCompiling(true);
    setError(null);
    setTimeout(() => {
      try {
        const compiled = compileUniversalBedrockPacks(originalMcpackBytes, blueprints);
        const bytes = kind === 'mcpack' ? compiled.mcpackBytes : compiled.mcaddonBytes;
        const filename =
          kind === 'mcpack'
            ? 'THE_GIANT_WARDEN_UNIVERSAL.mcpack'
            : 'THE_GIANT_WARDEN_UNIVERSAL.mcaddon';
        triggerDownload(bytes, filename);
        setLastCompiled({
          kind,
          sizeKb: Math.round(bytes.byteLength / 1024),
          builds: compiled.summary.structureCount,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Pack compilation failed.');
      } finally {
        setCompiling(false);
      }
    }, 30);
  };

  const totalBlocks = blueprints.reduce((sum, b) => sum + b.structure.totalBlocks, 0);

  return (
    <aside
      aria-label="Export Universal Minecraft Bedrock Add-on"
      className="fixed top-14 right-0 bottom-0 z-30 w-full max-w-[460px] bg-[#0e151d] border-l border-white/10 flex flex-col shadow-2xl"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Export Minecraft Bedrock Pack</h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {blueprints.length} blueprints · {totalBlocks.toLocaleString()} total blocks
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Export Panel"
          className="p-2 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 holo-scroll">
        {/* Included Builds */}
        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-slate-300">Included in Compiled Pack</h3>
          <div className="space-y-1.5">
            {blueprints.map((bp, idx) => (
              <div
                key={bp.metadata.id}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#101822] border border-white/[0.08]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-xs text-teal-400 tabular-nums shrink-0">
                    #{idx + 1}
                  </span>
                  <img
                    src={bp.metadata.previewDataUrl}
                    alt={bp.metadata.name}
                    className="w-8 h-8 rounded object-cover border border-white/10 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">
                      {bp.metadata.name}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">
                      {bp.structure.size.join('×')} · {bp.structure.totalBlocks.toLocaleString()} blocks
                    </div>
                  </div>
                </div>
                <span className="text-[11px] text-slate-400 shrink-0">{bp.metadata.category}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Export Options */}
        <section className="space-y-3">
          <h3 className="text-xs font-semibold text-slate-300">Download Packages</h3>

          <div className="p-4 rounded-xl bg-[#101822] border border-teal-400/35 space-y-3">
            <div className="flex items-start gap-3">
              <Package className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-slate-100">
                  THE_GIANT_WARDEN_UNIVERSAL.mcaddon
                </h4>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Recommended Complete Add-on{' '}
                  <span className="text-amber-300 font-semibold">HoloCraft Architect v7.6</span>{' '}
                  (RP + BP, 100% English) with bespoke pack icon. Expensive Survival crafting recipe
                  for the Blueprint Builder, <strong className="text-amber-300">Wait / I&apos;m ready</strong>{' '}
                  pause &amp; resume, cool blue hologram tint, in-place center{' '}
                  <strong className="text-teal-300">Rotate</strong>,{' '}
                  <strong className="text-teal-300">All Blocks</strong> (icons, totals, stacks &amp;
                  Shulker Boxes), <strong className="text-teal-300">Layer by Layer</strong>,{' '}
                  <strong className="text-teal-300">Block by Block</strong> &amp;{' '}
                  <strong className="text-amber-300">Easy Build</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={compiling}
              onClick={() => handleCompileAndDownload('mcaddon')}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-lg transition-colors disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>
                {compiling ? 'Compiling Add-on...' : 'Download Full .mcaddon (HoloCraft Architect v7.6)'}
              </span>
            </button>
          </div>

          <div className="p-4 rounded-xl bg-[#101822] border border-white/10 space-y-3">
            <div className="flex items-start gap-3">
              <Package className="w-5 h-5 text-slate-300 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-slate-100">
                  THE_GIANT_WARDEN_UNIVERSAL.mcpack
                </h4>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Clean Resource Pack (RP Only, v7.6). Contains all {blueprints.length} blueprints
                  with blue-tinted full 6-sided authentic vanilla block geometry, single-block
                  real-texture renderer, World-Locked 1000-block skeleton, Obsidian-Glass Custom UI,
                  bespoke HoloCraft Architect icon, and preserved Giant Warden at index 0.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={compiling}
              onClick={() => handleCompileAndDownload('mcpack')}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-100 bg-white/10 hover:bg-white/15 rounded-lg transition-colors disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>{compiling ? 'Compiling Pack...' : 'Download Resource Pack .mcpack (RP Only)'}</span>
            </button>
          </div>
        </section>

        {lastCompiled && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-teal-500/15 border border-teal-400/35 text-xs text-teal-200">
            <Check className="w-4 h-4 shrink-0" />
            <span>
              Compiled {lastCompiled.builds} blueprints into .{lastCompiled.kind} (
              {lastCompiled.sizeKb.toLocaleString()} KB).
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* How to Use the Dedicated Blueprint Builder & Holo Control Stick */}
        <section className="p-3.5 rounded-lg bg-[#0b1118] border border-white/[0.08] space-y-1.5 text-xs text-slate-400">
          <h4 className="font-semibold text-slate-200">How to Use in Minecraft Bedrock (1.21.20+)</h4>
          <p>
            1. Remove any older version, then import{' '}
            <code className="font-mono text-slate-200">.mcaddon</code> and enable BOTH{' '}
            <strong className="text-slate-200">HoloCraft Architect [RP]</strong> and{' '}
            <strong className="text-slate-200">HoloCraft Architect [BP]</strong> in your world
            settings.
          </p>
          <p>
            2. Craft the <strong className="text-teal-300">Blueprint Builder</strong> book in a
            Crafting Table (<strong className="text-slate-200">4 Diamonds + 2 Netherite Ingots + 2 Eyes of Ender + 1 Book</strong>).
            Placing a hologram automatically gives you a soulbound, true 0-damage{' '}
            <strong className="text-amber-300">Holo Control Stick</strong>.
          </p>
          <p>
            3. Use the <strong className="text-amber-300">Holo Control Stick</strong> (Right-Click
            for full Architect controls, or <strong className="text-slate-200">Sneak + Right-Click</strong>{' '}
            to instant-move where you look) to guide to the next block, move/rotate placed blocks
            with Undo, snap to ground, auto-advance layers, or run Creative Fix &amp; Instant Build.
          </p>
        </section>
      </div>
    </aside>
  );
};
