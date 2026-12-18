import React, { useEffect, useRef, useState } from 'react';
import { computeWatermarkFrame } from '@shared/watermark-math';
import type { WatermarkPreset } from '@shared/types';
import { renderWatermarkToPngDataUrl } from '@renderer/lib/canvas-render';

interface WatermarkCanvasProps {
  preset: WatermarkPreset;
  width?: number;
  height?: number;
  onDragPosition?: (xPct: number, yPct: number) => void;
}

export const WatermarkCanvas: React.FC<WatermarkCanvasProps> = ({
  preset,
  width = 270,
  height = 480,
  onDragPosition,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayImgRef = useRef<HTMLImageElement | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    let active = true;
    void renderWatermarkToPngDataUrl(preset)
      .then((url) => {
        if (!active) return;
        const img = new Image();
        img.onload = () => {
          if (active) overlayImgRef.current = img;
        };
        img.onerror = () => {
          if (active) overlayImgRef.current = null;
        };
        img.src = url;
      })
      .catch(() => {
        if (active) overlayImgRef.current = null;
      });
    return () => {
      active = false;
    };
  }, [preset]);

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();

    const draw = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const tSec = (now - start) / 1000;

      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(0.5, '#115e59');
      grad.addColorStop(1, '#1e293b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      const sheenX = ((tSec * 45) % (width + 160)) - 80;
      const sheen = ctx.createRadialGradient(sheenX, height * 0.35, 10, sheenX, height * 0.35, 160);
      sheen.addColorStop(0, 'rgba(45, 212, 191, 0.28)');
      sheen.addColorStop(1, 'rgba(45, 212, 191, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, width, height);

      // Safe-zone guide frame
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(12, 36, width - 24, height - 90);
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(width * 0.22, height * 0.28, width * 0.56, height * 0.42, 22);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.font = '600 12px "IBM Plex Sans Thai", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ลากเพื่อย้ายตำแหน่ง (9:16)', width / 2, height * 0.49);

      const overlayImg = overlayImgRef.current;
      if (overlayImg) {
        const previewScale = (width / 720) * (preset.scale || 1);
        const ow = Math.max(24, overlayImg.width * previewScale);
        const oh = Math.max(16, overlayImg.height * previewScale);
        const frame = computeWatermarkFrame(preset, width, height, ow, oh, tSec);
        if (frame.visible && frame.alpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = frame.alpha;
          ctx.drawImage(overlayImg, frame.x, frame.y, ow, oh);
          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [preset, width, height]);

  const updatePointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onDragPosition || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const xPct = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const yPct = Math.max(0, Math.min(100, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
    onDragPosition(xPct, yPct);
  };

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      onPointerDown={(e) => {
        if (!onDragPosition) return;
        setDragging(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        updatePointer(e);
      }}
      onPointerMove={(e) => {
        if (dragging) updatePointer(e);
      }}
      onPointerUp={() => setDragging(false)}
      className="mx-auto cursor-crosshair rounded-2xl border border-[var(--studio-border)] shadow-lg select-none"
    />
  );
};
