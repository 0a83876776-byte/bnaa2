import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { ParsedStructure, VoxelBlock } from '../utils/nbtParser';
import { formatBlockName, getBlockVisualSpec } from '../utils/blockCatalog';
import { SelectedVoxelInfo } from './HoloViewport';

interface Slice2DDrawerProps {
  buildName: string;
  structure: ParsedStructure;
  activeLayer: number;
  selectedMaterialId: string | null;
  selectedVoxel: SelectedVoxelInfo | null;
  onChangeLayer: (y: number) => void;
  onSelectVoxel: (voxel: SelectedVoxelInfo | null) => void;
  onClose: () => void;
}

export const Slice2DDrawer: React.FC<Slice2DDrawerProps> = ({
  buildName,
  structure,
  activeLayer,
  selectedMaterialId,
  selectedVoxel,
  onChangeLayer,
  onSelectVoxel,
  onClose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hovered, setHovered] = useState<VoxelBlock | null>(null);
  const [sx, sy, sz] = structure.size;

  const layerVoxels = useMemo(
    () => structure.voxels.filter((v) => v.y === activeLayer),
    [structure.voxels, activeLayer]
  );

  const cellPx = useMemo(() => {
    const maxW = 390;
    const maxH = 380;
    return Math.max(3, Math.min(18, Math.floor(Math.min(maxW / Math.max(1, sx), maxH / Math.max(1, sz)))));
  }, [sx, sz]);

  const canvasW = sx * cellPx;
  const canvasH = sz * cellPx;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#090f15';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Subtle coordinate grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    if (cellPx >= 6) {
      for (let x = 0; x <= sx; x++) {
        ctx.beginPath();
        ctx.moveTo(x * cellPx + 0.5, 0);
        ctx.lineTo(x * cellPx + 0.5, canvasH);
        ctx.stroke();
      }
      for (let z = 0; z <= sz; z++) {
        ctx.beginPath();
        ctx.moveTo(0, z * cellPx + 0.5);
        ctx.lineTo(canvasW, z * cellPx + 0.5);
        ctx.stroke();
      }
    }

    for (const v of layerVoxels) {
      const spec = getBlockVisualSpec(v.blockId);
      const dimmed = selectedMaterialId && v.blockId !== selectedMaterialId;
      ctx.globalAlpha = dimmed ? 0.18 : 1;
      ctx.fillStyle = spec.baseColor;
      ctx.fillRect(v.x * cellPx + 0.5, v.z * cellPx + 0.5, Math.max(1, cellPx - 1), Math.max(1, cellPx - 1));
    }
    ctx.globalAlpha = 1;

    if (selectedVoxel && selectedVoxel.y === activeLayer) {
      ctx.strokeStyle = '#2dd4bf';
      ctx.lineWidth = 2;
      ctx.strokeRect(
        selectedVoxel.x * cellPx + 1,
        selectedVoxel.z * cellPx + 1,
        Math.max(2, cellPx - 2),
        Math.max(2, cellPx - 2)
      );
    }
  }, [layerVoxels, sx, sz, cellPx, canvasW, canvasH, selectedMaterialId, selectedVoxel, activeLayer]);

  const pickCell = (e: React.MouseEvent<HTMLCanvasElement>): VoxelBlock | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = canvasW / rect.width;
    const scaleY = canvasH / rect.height;
    const x = Math.floor(((e.clientX - rect.left) * scaleX) / cellPx);
    const z = Math.floor(((e.clientY - rect.top) * scaleY) / cellPx);
    const idx = structure.voxelIndexByCoord.get(`${x},${activeLayer},${z}`);
    return idx !== undefined ? structure.voxels[idx] : null;
  };

  return (
    <aside
      aria-label="2D Layer Blueprint Slice"
      className="fixed top-14 right-0 bottom-0 z-30 w-full max-w-[440px] bg-[#0e151d] border-l border-white/10 flex flex-col shadow-2xl"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div>
          <h2 className="text-base font-semibold text-slate-100">2D Layer Blueprint</h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {buildName} · Layer Y={activeLayer + 1}/{sy} · {layerVoxels.length} blocks
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close 2D Layer Blueprint"
          className="p-2 text-slate-400 hover:text-slate-100 hover:bg-white/5 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Layer Stepper */}
      <div className="px-5 py-3 border-b border-white/10 flex items-center gap-3 bg-[#0b1118]">
        <button
          type="button"
          onClick={() => onChangeLayer(Math.max(0, activeLayer - 1))}
          disabled={activeLayer <= 0}
          aria-label="Previous Y layer"
          className="p-1.5 text-slate-200 bg-white/10 hover:bg-white/15 rounded-md disabled:opacity-35"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
        <input
          type="range"
          aria-label="2D blueprint Y layer"
          min={0}
          max={Math.max(0, sy - 1)}
          value={activeLayer}
          onChange={(e) => onChangeLayer(Number(e.target.value))}
          className="holo-slider flex-1"
        />
        <button
          type="button"
          onClick={() => onChangeLayer(Math.min(sy - 1, activeLayer + 1))}
          disabled={activeLayer >= sy - 1}
          aria-label="Next Y layer"
          className="p-1.5 text-slate-200 bg-white/10 hover:bg-white/15 rounded-md disabled:opacity-35"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
      </div>

      {/* 2D Grid Canvas */}
      <div className="flex-1 overflow-auto p-5 flex flex-col items-center justify-start gap-4 holo-scroll">
        <div className="p-3 rounded-xl bg-[#090f15] border border-white/10 max-w-full overflow-auto">
          <canvas
            ref={canvasRef}
            width={canvasW}
            height={canvasH}
            onMouseMove={(e) => setHovered(pickCell(e))}
            onMouseLeave={() => setHovered(null)}
            onClick={(e) => {
              const v = pickCell(e);
              if (v) {
                onSelectVoxel({
                  x: v.x,
                  y: v.y,
                  z: v.z,
                  blockId: v.blockId,
                  displayName: formatBlockName(v.blockId),
                });
              }
            }}
            className="block cursor-crosshair max-w-full h-auto"
          />
        </div>

        <div className="w-full p-3.5 rounded-lg bg-[#101822] border border-white/10 text-xs">
          {hovered ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-4 h-4 rounded border border-white/20 shrink-0"
                  style={{ backgroundColor: getBlockVisualSpec(hovered.blockId).baseColor }}
                />
                <span className="font-medium text-slate-100 truncate">
                  {formatBlockName(hovered.blockId)}
                </span>
              </div>
              <span className="font-mono tabular-nums text-teal-300 shrink-0">
                X:{hovered.x} Y:{hovered.y} Z:{hovered.z}
              </span>
            </div>
          ) : (
            <p className="text-slate-400">
              Hover or click any block in this top-down slice to inspect its exact XYZ coordinate and highlight it in 3D.
            </p>
          )}
        </div>
      </div>
    </aside>
  );
};
