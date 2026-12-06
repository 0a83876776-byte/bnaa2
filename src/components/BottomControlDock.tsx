import React from 'react';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import { LayerMode } from '../utils/nbtParser';
import { CameraPreset, RenderStyle } from './HoloViewport';

interface BottomControlDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  layerMode: LayerMode;
  onChangeLayerMode: (mode: LayerMode) => void;
  activeLayer: number;
  maxLayer: number;
  visibleBlocksCount: number;
  onChangeLayer: (y: number) => void;
  renderStyle: RenderStyle;
  onChangeRenderStyle: (style: RenderStyle) => void;
  opacity: number;
  onChangeOpacity: (val: number) => void;
  onCameraPreset: (preset: CameraPreset) => void;
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'hero', label: 'Iso' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'back', label: 'Back' },
  { id: 'top', label: 'Top' },
];

export const BottomControlDock: React.FC<BottomControlDockProps> = ({
  collapsed,
  onToggleCollapse,
  layerMode,
  onChangeLayerMode,
  activeLayer,
  maxLayer,
  visibleBlocksCount,
  onChangeLayer,
  renderStyle,
  onChangeRenderStyle,
  opacity,
  onChangeOpacity,
  onCameraPreset,
}) => {
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(940px,94vw)] pointer-events-none flex flex-col items-center">
      {/* Collapse Toggle Handle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Show Controls' : 'Hide Controls'}
        className="pointer-events-auto mb-1.5 flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#0e151d]/95 border border-white/12 rounded-full transition-colors whitespace-nowrap shrink-0"
      >
        {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        <span>{collapsed ? 'Show Controls' : 'Hide Controls'}</span>
      </button>

      {/* Main Dock Container */}
      <div
        className={`pointer-events-auto w-full rounded-2xl bg-[#0e151d]/95 border border-white/12 shadow-2xl transition-all duration-200 ${
          collapsed ? 'opacity-0 translate-y-6 pointer-events-none h-0 overflow-hidden border-0' : 'opacity-100 translate-y-0 p-3.5'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          {/* Section 1: Layer Slicing */}
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
            <div
              role="group"
              aria-label="Layer view mode"
              className="flex items-center p-0.5 bg-[#090f15] rounded-lg border border-white/10"
            >
              {(
                [
                  { id: 'full', label: 'Full' },
                  { id: 'cumulative', label: 'Up to Y' },
                  { id: 'single', label: 'Single' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeLayerMode(m.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    layerMode === m.id
                      ? 'bg-teal-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {layerMode !== 'full' && (
              <div className="flex items-center gap-2 flex-1 min-w-[170px]">
                <button
                  type="button"
                  onClick={() => onChangeLayer(Math.max(0, activeLayer - 1))}
                  disabled={activeLayer <= 0}
                  aria-label="Decrease Y layer"
                  className="p-1.5 text-slate-300 hover:text-slate-100 bg-white/[0.06] hover:bg-white/10 rounded-md disabled:opacity-35"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <div className="flex-1 flex flex-col gap-0.5">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
                    <span>
                      Y {activeLayer + 1}/{maxLayer + 1}
                    </span>
                    <span className="text-slate-400">
                      {visibleBlocksCount.toLocaleString()} blk
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Active Y layer"
                    min={0}
                    max={maxLayer}
                    value={activeLayer}
                    onChange={(e) => onChangeLayer(Number(e.target.value))}
                    className="holo-slider w-full"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onChangeLayer(Math.min(maxLayer, activeLayer + 1))}
                  disabled={activeLayer >= maxLayer}
                  aria-label="Increase Y layer"
                  className="p-1.5 text-slate-300 hover:text-slate-100 bg-white/[0.06] hover:bg-white/10 rounded-md disabled:opacity-35"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Hairline Divider */}
          <div className="hidden lg:block w-px h-7 bg-white/10" aria-hidden="true" />

          {/* Section 2: Render Style & Opacity */}
          <div className="flex items-center gap-3">
            <div
              role="group"
              aria-label="Hologram render style"
              className="flex items-center p-0.5 bg-[#090f15] rounded-lg border border-white/10"
            >
              {(
                [
                  { id: 'solid', label: 'Solid' },
                  { id: 'hologram', label: 'Hologram' },
                  { id: 'blueprint', label: 'Wire' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onChangeRenderStyle(s.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    renderStyle === s.id
                      ? 'bg-white/15 text-slate-100'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 w-28">
              <label htmlFor="opacity-slider" className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                {Math.round(opacity * 100)}%
              </label>
              <input
                id="opacity-slider"
                type="range"
                aria-label="Hologram opacity"
                min={0.25}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => onChangeOpacity(Number(e.target.value))}
                className="holo-slider w-full"
              />
            </div>
          </div>

          {/* Hairline Divider */}
          <div className="hidden lg:block w-px h-7 bg-white/10" aria-hidden="true" />

          {/* Section 3: Camera Presets */}
          <div role="group" aria-label="Camera presets" className="flex items-center gap-1">
            {CAMERA_PRESETS.map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => onCameraPreset(cam.id)}
                className="px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {cam.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
